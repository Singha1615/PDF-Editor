import { deflateSync, inflateSync } from "node:zlib";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { PDFDocument, PDFRawStream, PDFName, StandardFonts, degrees } from "pdf-lib";

type PdfJs = typeof import("pdfjs-dist");
let pdfjs: PdfJs | null = null;

/** PDF.js (legacy Node build) for verifying exported files the way a viewer reads them. */
export async function getNodePdfJs(): Promise<PdfJs> {
  if (!pdfjs) {
    pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfJs;
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
      join(process.cwd(), "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"),
    ).href;
  }
  return pdfjs;
}

export async function openWithPdfJs(bytes: Uint8Array, password?: string) {
  const lib = await getNodePdfJs();
  return lib.getDocument({
    data: bytes.slice(),
    password,
    standardFontDataUrl: join(process.cwd(), "node_modules/pdfjs-dist/standard_fonts").replace(/\\/g, "/") + "/",
    verbosity: 0,
  }).promise;
}

export async function pageText(bytes: Uint8Array, pageIndex: number, password?: string) {
  const doc = await openWithPdfJs(bytes, password);
  const page = await doc.getPage(pageIndex + 1);
  const tc = await page.getTextContent();
  const items = tc.items.filter((i): i is typeof i & { str: string; transform: number[]; width: number; height: number } => "str" in i);
  const result = { items, text: items.map((i) => i.str).join(""), view: page.view, rotate: page.rotate };
  await doc.loadingTask.destroy();
  return result;
}

export interface SampleOptions {
  pages?: { text: string; size?: [number, number]; rotate?: number; cropBox?: [number, number, number, number] }[];
  withForm?: boolean;
}

/** Build a small test PDF with known content. */
export async function makeSamplePdf(opts: SampleOptions = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = opts.pages ?? [{ text: "Page one" }, { text: "Page two" }];
  for (const p of pages) {
    const page = doc.addPage(p.size ?? [600, 800]);
    if (p.cropBox) page.setCropBox(...p.cropBox);
    if (p.rotate) page.setRotation(degrees(p.rotate));
    const box = page.getCropBox();
    page.drawText(p.text, { x: box.x + 50, y: box.y + box.height - 80, size: 20, font });
  }
  if (opts.withForm) {
    const form = doc.getForm();
    const tf = form.createTextField("name");
    tf.addToPage(doc.getPage(0), { x: 50, y: 500, width: 200, height: 24 });
    const cb = form.createCheckBox("agree");
    cb.addToPage(doc.getPage(0), { x: 50, y: 450, width: 16, height: 16 });
    const dd = form.createDropdown("color");
    dd.addOptions(["Red", "Green", "Blue"]);
    dd.addToPage(doc.getPage(0), { x: 50, y: 400, width: 120, height: 24 });
  }
  return doc.save();
}

/** Decode every stream in a PDF and return the concatenated text (for leak checks). */
export async function allDecodedStreamText(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes);
  let out = "";
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const filter = obj.dict.get(PDFName.of("Filter"))?.toString();
      try {
        out += filter === "/FlateDecode" ? inflateSync(obj.contents).toString("latin1") : Buffer.from(obj.contents).toString("latin1");
      } catch {
        // ignore
      }
    }
  }
  return out;
}

export function winAnsiHex(text: string): string {
  return Buffer.from(text, "latin1").toString("hex").toUpperCase();
}

/* ---------- Minimal PNG encoder for fixtures ---------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** RGBA PNG filled with one colour. */
export function makePng(width: number, height: number, rgba: [number, number, number, number]): Uint8Array {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) raw.set(rgba, row + 1 + x * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr),
      chunk("IDAT", deflateSync(raw)),
      chunk("IEND", new Uint8Array(0)),
    ]),
  );
}
