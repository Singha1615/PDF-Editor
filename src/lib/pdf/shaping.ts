/**
 * Complex-script text for exported PDFs (Khmer, Thai, and any text drawn with an embedded TTF).
 *
 * Why this exists: pdf-lib lays text out with its bundled fontkit, which ignores GPOS mark
 * positioning and cannot shape Khmer at all. Here text is shaped with HarfBuzz (the engine
 * browsers use, so the PDF matches the editing canvas) and the font is embedded by hand:
 *
 *  - Each distinct (glyph, text) pair gets its own CID. CIDToGIDMap maps it back to the real
 *    glyph and the ToUnicode CMap maps it to exactly the characters it represents, so copying
 *    and searching return the original text in logical order even though Khmer draws some
 *    vowels before the consonant.
 *  - Glyphs are placed with the exact HarfBuzz advances and offsets (TJ adjustments + text
 *    rise), so stacked subscripts and vowel signs sit where the font designer put them.
 *  - Glyphs that carry no characters are drawn as vector outlines: extra pieces of split vowels
 *    (ោ, ៀ), and marks shifted off the baseline (readers would otherwise break the word into
 *    separate text items). PDF.js turns empty ToUnicode entries into junk characters, so
 *    "glyph with no text" cannot be expressed as text.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
  PDFPage,
  PDFRef,
  PDFString,
  appendBezierCurve,
  beginText,
  closePath,
  concatTransformationMatrix,
  endText,
  fill,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  setFontAndSize,
  setTextMatrix,
  setTextRise,
} from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { FontFamilyId } from "@/types/editor";
import { fontInfo, loadFontBytes, variantKey } from "./fonts";

/* ------------------------------------------------------------------ scripts */

export const KHMER_RE = /[ក-៿᧠-᧿]/;
export function containsKhmer(text: string): boolean {
  return KHMER_RE.test(text);
}

export const KHMER_FONT_FILES = {
  regular: "/fonts/NotoSansKhmer-Regular.ttf",
  bold: "/fonts/NotoSansKhmer-Bold.ttf",
} as const;

/** Browsers synthesise italics for fonts without an italic face by skewing ~14°. */
export const SYNTHETIC_ITALIC_SKEW = 0.25;

type Script = "Khmr" | "Thai" | "Latn";

const isKhmer = (cp: number) => (cp >= 0x1780 && cp <= 0x17ff) || (cp >= 0x19e0 && cp <= 0x19ff);
const isThai = (cp: number) => cp >= 0x0e00 && cp <= 0x0e7f;
/** Joiners and the dotted circle stay with the run they appear in. */
const isInherited = (cp: number) => cp === 0x200b || cp === 0x200c || cp === 0x200d || cp === 0x25cc;

export interface TextStyle {
  /** An embedded (non-standard) family, normally "sarabun". */
  family: FontFamilyId;
  bold: boolean;
  italic: boolean;
}

interface RunSpec {
  text: string;
  url: string;
  script: Script;
  skew: number;
}

function fontUrlFor(khmer: boolean, style: TextStyle): { url: string; skew: number } {
  if (khmer) return { url: style.bold ? KHMER_FONT_FILES.bold : KHMER_FONT_FILES.regular, skew: style.italic ? SYNTHETIC_ITALIC_SKEW : 0 };
  const files = fontInfo(style.family).files ?? fontInfo("sarabun").files!;
  return { url: files[variantKey(style.bold, style.italic)], skew: 0 };
}

/**
 * Split text into runs that share one font and one script, mirroring the browser's
 * per-character font fallback for the CSS stack `"Sarabun PDF", "Noto Sans Khmer UI"`:
 * Khmer letters come from Noto Sans Khmer, everything else from the primary font.
 */
export function itemize(text: string, style: TextStyle): RunSpec[] {
  const runs: RunSpec[] = [];
  let cur: { text: string; khmer: boolean; script: Script | null } | null = null;
  const push = () => {
    if (!cur || !cur.text) return;
    const { url, skew } = fontUrlFor(cur.khmer, style);
    runs.push({ text: cur.text, url, skew, script: cur.script ?? (cur.khmer ? "Khmr" : "Latn") });
  };
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (isInherited(cp) && cur) {
      cur.text += ch;
      continue;
    }
    const khmer = isKhmer(cp);
    const script: Script | null = khmer ? "Khmr" : isThai(cp) ? "Thai" : /\p{L}/u.test(ch) ? "Latn" : null;
    const sameFont = cur && cur.khmer === khmer;
    const sameScript = cur && (script === null || cur.script === null || cur.script === script);
    if (cur && sameFont && sameScript) {
      cur.text += ch;
      if (!cur.script && script) cur.script = script;
    } else {
      push();
      cur = { text: ch, khmer, script };
    }
  }
  push();
  return runs;
}

/* ------------------------------------------------------------------ HarfBuzz */

type HB = typeof import("harfbuzzjs");
let hbPromise: Promise<HB> | null = null;
export function loadHarfBuzz(): Promise<HB> {
  if (!hbPromise) {
    hbPromise = import("harfbuzzjs").catch((e) => {
      hbPromise = null;
      throw e;
    });
  }
  return hbPromise;
}

export interface ShapedGlyph {
  gid: number;
  cluster: number;
  xAdvance: number;
  xOffset: number;
  yOffset: number;
}

const LANG: Record<Script, string> = { Khmr: "km", Thai: "th", Latn: "en" };

/* ------------------------------------------------------------------ embedded font */

interface FontMetrics {
  postscriptName: string;
  ascent: number;
  descent: number;
  capHeight: number;
  italicAngle: number;
  bbox: [number, number, number, number];
}

type PathCmd = { type: string; values: number[] };

/** One TrueType font embedded as a Type0/CIDFontType2 with a custom CID mapping. */
export class ShapedFont {
  readonly ref: PDFRef;
  readonly upem: number;
  private cids = new Map<string, number>();
  private cidToGid: number[] = [0];
  private widths: number[] = [0];
  private unicode: string[] = [""];
  private paths = new Map<number, PathCmd[]>();
  private pageNames = new WeakMap<PDFPage, PDFName>();
  private finalized = false;

  constructor(
    private doc: PDFDocument,
    private bytes: Uint8Array,
    private hb: HB,
    private hbFont: InstanceType<HB["Font"]>,
    private metrics: FontMetrics,
    upem: number,
  ) {
    this.ref = doc.context.nextRef();
    this.upem = upem;
  }

  static async create(doc: PDFDocument, url: string): Promise<ShapedFont> {
    const [hb, bytes] = await Promise.all([loadHarfBuzz(), loadFontBytes(url)]);
    const face = new hb.Face(new hb.Blob(bytes), 0);
    const hbFont = new hb.Font(face);
    const fk = fontkit.create(bytes as unknown as Buffer) as unknown as {
      postscriptName?: string;
      ascent: number;
      descent: number;
      capHeight?: number;
      italicAngle?: number;
      bbox: { minX: number; minY: number; maxX: number; maxY: number };
      unitsPerEm: number;
    };
    const k = 1000 / fk.unitsPerEm;
    return new ShapedFont(
      doc,
      bytes,
      hb,
      hbFont,
      {
        postscriptName: (fk.postscriptName || "EmbeddedFont").replace(/[^A-Za-z0-9-]/g, ""),
        ascent: fk.ascent * k,
        descent: fk.descent * k,
        capHeight: (fk.capHeight || fk.ascent * 0.7) * k,
        italicAngle: fk.italicAngle || 0,
        bbox: [fk.bbox.minX * k, fk.bbox.minY * k, fk.bbox.maxX * k, fk.bbox.maxY * k],
      },
      face.upem,
    );
  }

  shape(text: string, script: Script): ShapedGlyph[] {
    const hb = this.hb;
    const buf = new hb.Buffer();
    buf.addText(text);
    buf.setDirection(hb.Direction.LTR);
    buf.setScript(script);
    buf.setLanguage(LANG[script]);
    hb.shape(this.hbFont, buf);
    // A buffer still holding code points means HarfBuzz rejected it; never draw those as glyph ids.
    if (text && buf.getContentType() !== hb.BufferContentType.GLYPHS) throw new Error("Text shaping failed");
    const info = buf.getGlyphInfos();
    const pos = buf.getGlyphPositions();
    return info.map((g, i) => ({
      gid: g.codepoint,
      cluster: g.cluster,
      xAdvance: pos[i].xAdvance,
      xOffset: pos[i].xOffset,
      yOffset: pos[i].yOffset,
    }));
  }

  /** CID for `gid` standing for `text` (allocated on first use). */
  cid(gid: number, text: string): number {
    const key = `${gid}\u0000${text}`;
    let cid = this.cids.get(key);
    if (cid === undefined) {
      if (this.finalized) throw new Error("Font already written");
      cid = this.cidToGid.length;
      this.cids.set(key, cid);
      this.cidToGid.push(gid);
      this.widths.push(Math.round((this.hbFont.glyphHAdvance(gid) * 1000) / this.upem));
      this.unicode.push(text);
    }
    return cid;
  }

  width1000(cid: number): number {
    return this.widths[cid];
  }

  glyphPath(gid: number): PathCmd[] {
    let p = this.paths.get(gid);
    if (!p) {
      p = this.hbFont.glyphToJson(gid) as PathCmd[];
      this.paths.set(gid, p);
    }
    return p;
  }

  /** Font resource name on `page` (registered on first use). */
  nameOn(page: PDFPage): PDFName {
    let n = this.pageNames.get(page);
    if (!n) {
      n = page.node.newFontDictionary("HB", this.ref);
      this.pageNames.set(page, n);
    }
    return n;
  }

  /** Write the font objects. Call once, after all text has been drawn. */
  finalize() {
    if (this.finalized) return;
    this.finalized = true;
    const ctx = this.doc.context;
    const m = this.metrics;
    const name = PDFName.of(m.postscriptName);

    const fontFile = ctx.flateStream(this.bytes, { Length1: this.bytes.length });
    const descriptor = ctx.obj({
      Type: "FontDescriptor",
      FontName: name,
      Flags: 4,
      FontBBox: m.bbox.map((v) => Math.round(v)),
      ItalicAngle: m.italicAngle,
      Ascent: Math.round(m.ascent),
      Descent: Math.round(m.descent),
      CapHeight: Math.round(m.capHeight),
      StemV: 80,
      FontFile2: ctx.register(fontFile),
    });

    const map = new Uint8Array(this.cidToGid.length * 2);
    this.cidToGid.forEach((gid, cid) => {
      map[cid * 2] = (gid >> 8) & 0xff;
      map[cid * 2 + 1] = gid & 0xff;
    });
    const cidToGidMap = ctx.flateStream(map);

    const w = PDFArray.withContext(ctx);
    w.push(PDFNumber.of(0));
    w.push(ctx.obj(this.widths));

    const cidFont = ctx.obj({
      Type: "Font",
      Subtype: "CIDFontType2",
      BaseFont: name,
      CIDSystemInfo: { Registry: PDFString.of("Adobe"), Ordering: PDFString.of("Identity"), Supplement: 0 },
      FontDescriptor: ctx.register(descriptor),
      W: w,
      DW: 0,
      CIDToGIDMap: ctx.register(cidToGidMap),
    });

    const toUnicode = ctx.flateStream(buildToUnicode(this.unicode));
    const type0 = ctx.obj({
      Type: "Font",
      Subtype: "Type0",
      BaseFont: name,
      Encoding: "Identity-H",
      DescendantFonts: [ctx.register(cidFont)],
      ToUnicode: ctx.register(toUnicode),
    }) as PDFDict;
    ctx.assign(this.ref, type0);
  }
}

const hex4 = (n: number) => n.toString(16).padStart(4, "0").toUpperCase();

function utf16Hex(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) out += hex4(s.charCodeAt(i));
  return out;
}

function buildToUnicode(unicode: string[]): string {
  const entries: string[] = [];
  unicode.forEach((text, cid) => {
    if (cid > 0 && text) entries.push(`<${hex4(cid)}> <${utf16Hex(text)}>`);
  });
  const chunks: string[] = [];
  for (let i = 0; i < entries.length; i += 100) {
    const part = entries.slice(i, i + 100);
    chunks.push(`${part.length} beginbfchar\n${part.join("\n")}\nendbfchar`);
  }
  return [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<0000> <FFFF>",
    "endcodespacerange",
    ...chunks,
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end",
    "end",
  ].join("\n");
}

/* ------------------------------------------------------------------ layout + drawing */

/** Fonts for one output document, keyed by font file. */
export class ShapedFontSet {
  private fonts = new Map<string, Promise<ShapedFont>>();
  constructor(private doc: PDFDocument) {}

  get(url: string): Promise<ShapedFont> {
    let p = this.fonts.get(url);
    if (!p) {
      p = ShapedFont.create(this.doc, url);
      this.fonts.set(url, p);
    }
    return p;
  }

  async finalize() {
    for (const p of this.fonts.values()) (await p).finalize();
  }
}

interface PlacedGlyph {
  gid: number;
  /** Characters this glyph stands for in extracted text; null = draw as an outline. */
  text: string | null;
  /** Position relative to the run origin, in 1000ths of the font size. */
  x: number;
  y: number;
}

export interface ShapedRun {
  font: ShapedFont;
  glyphs: PlacedGlyph[];
  skew: number;
  /** Advance in 1000ths of the font size. */
  advance: number;
  /** Glyph id 0 (.notdef) was produced: some characters are not in the font. */
  missing: string[];
}

export interface ShapedLine {
  runs: ShapedRun[];
  /** Width of the line in 1000ths of the font size. */
  advance: number;
  missing: string[];
}

/** Assign each glyph of a cluster a slice of the cluster's characters, in drawing order. */
function distribute(clusterText: string, count: number): (string | null)[] {
  const cps = Array.from(clusterText);
  const n = cps.length;
  if (n >= count) {
    return Array.from({ length: count }, (_, k) => cps.slice(Math.floor((k * n) / count), Math.floor(((k + 1) * n) / count)).join(""));
  }
  return Array.from({ length: count }, (_, k) => (k < n ? cps[k] : null));
}

export async function shapeLine(text: string, style: TextStyle, fonts: ShapedFontSet): Promise<ShapedLine> {
  const runs: ShapedRun[] = [];
  const missing = new Set<string>();
  let total = 0;
  for (const spec of itemize(text, style)) {
    const font = await fonts.get(spec.url);
    const shaped = font.shape(spec.text, spec.script);
    const k = 1000 / font.upem;
    // Cluster values are UTF-16 offsets into spec.text and are monotonic for LTR text.
    const starts = [...new Set(shaped.map((g) => g.cluster))].sort((a, b) => a - b);
    const glyphs: PlacedGlyph[] = [];
    const runMissing: string[] = [];
    let pen = 0;
    let i = 0;
    while (i < shaped.length) {
      let j = i;
      while (j < shaped.length && shaped[j].cluster === shaped[i].cluster) j++;
      const c = shaped[i].cluster;
      const next = starts[starts.indexOf(c) + 1] ?? spec.text.length;
      const clusterText = spec.text.slice(c, next);
      // Only glyphs on the baseline carry text. PDF readers start a new text item when a glyph
      // is raised or lowered (e.g. a vowel sign stacked under a Khmer subscript), which would
      // split the word for search and copy; marks like that are drawn as outlines instead.
      const cluster = shaped.slice(i, j);
      let carriers = cluster.map((sg, n) => (sg.yOffset === 0 && sg.gid !== 0 ? n : -1)).filter((n) => n >= 0);
      if (!carriers.length) carriers = cluster.map((_, n) => n);
      const pieces = distribute(clusterText, carriers.length);
      const texts: (string | null)[] = cluster.map(() => null);
      carriers.forEach((n, idx) => (texts[n] = pieces[idx]));
      for (let g = i; g < j; g++) {
        const sg = shaped[g];
        if (sg.gid === 0) runMissing.push(clusterText);
        glyphs.push({ gid: sg.gid, text: texts[g - i], x: (pen + sg.xOffset) * k, y: sg.yOffset * k });
        pen += sg.xAdvance;
      }
      i = j;
    }
    runMissing.forEach((m) => missing.add(m));
    runs.push({ font, glyphs, skew: spec.skew, advance: pen * k, missing: runMissing });
    total += pen * k;
  }
  return { runs, advance: total, missing: [...missing] };
}

/** Draw a shaped line with its baseline starting at (x, y), in the current coordinate system. */
export function drawShapedLine(page: PDFPage, line: ShapedLine, x: number, y: number, size: number) {
  const ctx = page.doc.context;
  const s = size / 1000;
  let origin = x;
  for (const run of line.runs) {
    const textGlyphs = run.glyphs.filter((g) => g.text !== null && g.gid !== 0);
    if (textGlyphs.length) {
      const ops: PDFOperator[] = [beginText(), setFontAndSize(run.font.nameOn(page), size), setTextMatrix(1, 0, run.skew, 1, origin, y)];
      let pen = 0; // current PDF pen position, 1000ths of the font size
      let rise = 0;
      let parts: (PDFHexString | PDFNumber)[] = [];
      let hex = "";
      const flushHex = () => {
        if (hex) parts.push(PDFHexString.of(hex));
        hex = "";
      };
      const flush = () => {
        flushHex();
        if (parts.length) ops.push(PDFOperator.of(PDFOperatorNames.ShowTextAdjusted, [ctx.obj(parts)]));
        parts = [];
      };
      for (const g of textGlyphs) {
        if (g.y !== rise) {
          flush();
          ops.push(setTextRise(g.y * s));
          rise = g.y;
        }
        const adj = Math.round((pen - g.x) * 1000) / 1000;
        if (adj !== 0) {
          flushHex();
          parts.push(PDFNumber.of(adj));
        }
        const cid = run.font.cid(g.gid, g.text!);
        hex += hex4(cid);
        pen = g.x + run.font.width1000(cid);
      }
      flush();
      if (rise !== 0) ops.push(setTextRise(0));
      ops.push(endText());
      page.pushOperators(...ops);
    }
    // Pieces of split vowels: same shapes, drawn as outlines so they add no text.
    for (const g of run.glyphs) {
      if (g.text !== null || g.gid === 0) continue;
      const path = run.font.glyphPath(g.gid);
      if (!path.length) continue;
      const k = size / run.font.upem;
      const ops: PDFOperator[] = [
        pushGraphicsState(),
        concatTransformationMatrix(1, 0, run.skew, 1, origin, y),
        concatTransformationMatrix(k, 0, 0, k, g.x * s, g.y * s),
      ];
      let cx = 0;
      let cy = 0;
      for (const cmd of path) {
        const v = cmd.values;
        switch (cmd.type) {
          case "M":
            ops.push(moveTo(v[0], v[1]));
            [cx, cy] = [v[0], v[1]];
            break;
          case "L":
            ops.push(lineTo(v[0], v[1]));
            [cx, cy] = [v[0], v[1]];
            break;
          case "Q": {
            // Quadratic -> cubic Bézier.
            const [qx, qy, ex, ey] = v;
            ops.push(appendBezierCurve(cx + (2 / 3) * (qx - cx), cy + (2 / 3) * (qy - cy), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey));
            [cx, cy] = [ex, ey];
            break;
          }
          case "C":
            ops.push(appendBezierCurve(v[0], v[1], v[2], v[3], v[4], v[5]));
            [cx, cy] = [v[4], v[5]];
            break;
          case "Z":
            ops.push(closePath());
            break;
        }
      }
      ops.push(fill(), popGraphicsState());
      page.pushOperators(...ops);
    }
    origin += run.advance * s;
  }
}
