/** Document-level utilities built on the exporter: merge, split, extract, compress. */
import { PDFDocument, PDFName, PDFNumber, PDFRawStream, EncryptedPDFError } from "pdf-lib";
import type { DocModel, DocPage } from "@/types/editor";
import { exportPdf, ExportError } from "./export";
import { normalizeRotation } from "./coordinates";
import { uid } from "@/utils/misc";
import { createEmptyModel } from "./model";
import { t } from "@/lib/i18n";

export interface InputPdf {
  id?: string;
  name: string;
  bytes: Uint8Array;
}

/** Read page sizes/rotation with pdf-lib (used by the standalone tools). */
export async function readPagesWithPdfLib(file: InputPdf, sourceId: string): Promise<DocPage[]> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(file.bytes, { updateMetadata: false });
  } catch (e) {
    if (e instanceof EncryptedPDFError || (e as Error)?.name === "EncryptedPDFError") {
      throw new ExportError(t("err.encryptedTool", { name: file.name }));
    }
    throw new ExportError(t("err.unreadable", { name: file.name }));
  }
  return doc.getPages().map((p, index) => {
    const box = p.getCropBox();
    return {
      id: uid("pg"),
      source: { sourceId, index },
      width: box.width,
      height: box.height,
      baseRotation: normalizeRotation(p.getRotation().angle),
      rotation: 0,
    };
  });
}

async function modelForFiles(files: InputPdf[]) {
  const model: DocModel = createEmptyModel();
  const sources = new Map<string, Uint8Array>();
  for (const f of files) {
    const id = f.id ?? uid("src");
    sources.set(id, f.bytes);
    model.pages.push(...(await readPagesWithPdfLib(f, id)));
  }
  return { model, sources };
}

export async function mergePdfs(files: InputPdf[], onProgress?: (f: number, label: string) => void): Promise<Uint8Array> {
  if (files.length < 2) throw new ExportError(t("err.mergeTwo"));
  const { model, sources } = await modelForFiles(files);
  const { bytes } = await exportPdf({ model, sources, assets: new Map(), onProgress });
  return bytes;
}

export async function splitPdf(
  file: InputPdf,
  groups: number[][],
  onProgress?: (f: number, label: string) => void,
): Promise<Uint8Array[]> {
  const { model, sources } = await modelForFiles([file]);
  const results: Uint8Array[] = [];
  for (let g = 0; g < groups.length; g++) {
    const pageIds = groups[g].map((i) => {
      const p = model.pages[i];
      if (!p) throw new ExportError(t("err.pageMissing", { n: i + 1 }));
      return p.id;
    });
    const { bytes } = await exportPdf({
      model,
      sources,
      assets: new Map(),
      pageIds,
      onProgress: (f, label) => onProgress?.((g + f) / groups.length, t("prog.part", { n: g + 1, label })),
    });
    results.push(bytes);
  }
  return results;
}

export interface CompressOptions {
  /** Deflate streams that are stored without any compression (lossless). */
  deflateUncompressed: boolean;
  /** Re-encode baseline JPEG images (lossy). null = keep images unchanged. */
  jpeg: null | { quality: number; maxDimension: number };
  /** Supplied by the browser: decodes/re-encodes a JPEG. Returns null when not smaller. */
  reencodeJpeg?: (
    bytes: Uint8Array,
    opts: { quality: number; maxDimension: number; gray: boolean },
  ) => Promise<{ bytes: Uint8Array; width: number; height: number } | null>;
}

export interface CompressReport {
  originalSize: number;
  finalSize: number;
  streamsDeflated: number;
  imagesRecompressed: number;
  imagesSkipped: number;
  notes: string[];
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("deflate");
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(cs);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function compressPdf(
  file: InputPdf,
  options: CompressOptions,
  onProgress?: (f: number, label: string) => void,
): Promise<{ bytes: Uint8Array; report: CompressReport }> {
  const notes: string[] = [];
  // 1) Rebuild the document: only objects reachable from pages are kept.
  onProgress?.(0.05, t("prog.rebuilding"));
  const { model, sources } = await modelForFiles([file]);
  const rebuilt = await exportPdf({ model, sources, assets: new Map() });
  const doc = await PDFDocument.load(rebuilt.bytes, { updateMetadata: false });

  let streamsDeflated = 0;
  let imagesRecompressed = 0;
  let imagesSkipped = 0;
  const objects = doc.context.enumerateIndirectObjects();
  for (let i = 0; i < objects.length; i++) {
    const [ref, obj] = objects[i];
    if (i % 25 === 0) onProgress?.(0.3 + (0.6 * i) / objects.length, t("prog.optimising"));
    if (!(obj instanceof PDFRawStream)) continue;
    const dict = obj.dict;
    const filter = dict.get(PDFName.of("Filter"));
    const subtype = dict.get(PDFName.of("Subtype"))?.toString();

    if (options.jpeg && subtype === "/Image" && filter?.toString() === "/DCTDecode" && options.reencodeJpeg) {
      const cs = dict.get(PDFName.of("ColorSpace"))?.toString();
      const simple = cs === "/DeviceRGB" || cs === "/DeviceGray";
      if (!simple || dict.get(PDFName.of("Decode")) || dict.get(PDFName.of("Mask"))) {
        imagesSkipped++;
        continue;
      }
      try {
        const res = await options.reencodeJpeg(obj.contents, {
          quality: options.jpeg.quality,
          maxDimension: options.jpeg.maxDimension,
          gray: cs === "/DeviceGray",
        });
        if (res && res.bytes.length < obj.contents.length) {
          const nd = dict.clone(doc.context);
          nd.set(PDFName.of("Width"), PDFNumber.of(res.width));
          nd.set(PDFName.of("Height"), PDFNumber.of(res.height));
          nd.set(PDFName.of("ColorSpace"), PDFName.of("DeviceRGB"));
          nd.set(PDFName.of("BitsPerComponent"), PDFNumber.of(8));
          nd.delete(PDFName.of("DecodeParms"));
          nd.set(PDFName.of("Length"), PDFNumber.of(res.bytes.length));
          doc.context.assign(ref, PDFRawStream.of(nd, res.bytes));
          imagesRecompressed++;
        } else {
          imagesSkipped++;
        }
      } catch {
        imagesSkipped++;
      }
      continue;
    }

    if (options.deflateUncompressed && !filter && obj.contents.length > 64) {
      const compressed = await deflate(obj.contents);
      if (compressed.length < obj.contents.length * 0.95) {
        const nd = dict.clone(doc.context);
        nd.set(PDFName.of("Filter"), PDFName.of("FlateDecode"));
        nd.set(PDFName.of("Length"), PDFNumber.of(compressed.length));
        doc.context.assign(ref, PDFRawStream.of(nd, compressed));
        streamsDeflated++;
      }
    }
  }
  if (options.jpeg && !options.reencodeJpeg) notes.push(t("compress.noteNoReencode"));
  if (imagesSkipped) {
    notes.push(
      t("compress.noteSkipped", { n: imagesSkipped }),
    );
  }
  onProgress?.(0.95, t("prog.writingFile"));
  const bytes = await doc.save({ useObjectStreams: true });
  onProgress?.(1, t("prog.done"));
  return {
    bytes,
    report: {
      originalSize: file.bytes.length,
      finalSize: bytes.length,
      streamsDeflated,
      imagesRecompressed,
      imagesSkipped,
      notes,
    },
  };
}
