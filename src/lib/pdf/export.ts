/**
 * PDF export with pdf-lib.
 *
 * Strategy: build a *fresh* output document and copy the referenced source pages into
 * it. pdf-lib's copyPages only copies objects reachable from each page, so content
 * from deleted pages, and the original content of securely-redacted pages, is not
 * carried into the output file. Original page content streams are copied verbatim:
 * vector content, text and images keep their original quality (nothing is rasterised
 * except pages the user explicitly redacts).
 *
 * Editing objects are drawn on top of the page inside a q/cm/Q block whose matrix maps
 * the object's local frame (center origin, y up) into PDF user space.
 */
import {
  BlendMode,
  PDFBool,
  PDFCheckBox,
  PDFDropdown,
  PDFNumber,
  PDFOptionList,
  PDFRadioGroup,
  PDFTextField,
  LineCapStyle,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFFont,
  PDFHexString,
  PDFName,
  PDFObjectCopier,
  PDFPage,
  PDFRef,
  PDFString,
  StandardFonts,
  clip,
  concatTransformationMatrix,
  degrees,
  endPath,
  popGraphicsState,
  pushGraphicsState,
  setFillingRgbColor,
  setGraphicsState,
  rectangle,
  rgb,
  EncryptedPDFError,
} from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import regeneratorRuntime from "regenerator-runtime";
import { containsKhmer, drawShapedLine, KHMER_FONT_FILES, shapeLine, ShapedFontSet, type ShapedLine, type TextStyle } from "./shaping";
import type {
  CommentObject,
  DocModel,
  DocPage,
  EditObject,
  FontFamilyId,
  FormFieldObject,
  ImageObject,
  InkObject,
  LineObject,
  OcrPageResult,
  ShapeObject,
  TextObject,
} from "@/types/editor";
import { objectBounds, objectToPdfMatrix, pageToPdf, totalRotation, type Box } from "./coordinates";
import { fontInfo, isWinAnsiEncodable, loadFontBytes, resolveFontFamily, TEXT_METRICS, variantKey } from "./fonts";
import { arrowPaths, inkPath, linePath, textLayout } from "@/lib/canvas/geometry";
import { formatPageNumber, pageNumberPlacement, watermarkPlacement } from "./decorations";
import { encryptPdfDocument } from "./encrypt";
import { hexToRgb01 } from "@/utils/misc";
import { t } from "@/lib/i18n";

export interface RasterizedPage {
  bytes: Uint8Array;
  mime: "image/png" | "image/jpeg";
}

export interface ExportOptions {
  model: DocModel;
  /** sourceId -> original PDF bytes (never modified). */
  sources: Map<string, Uint8Array>;
  /** Form values in model.formValues belong to this source. Defaults to the first page's source. */
  primarySourceId?: string;
  /** assetId -> image bytes. */
  assets: Map<string, Uint8Array>;
  ocr?: Record<string, OcrPageResult>;
  /** Required when the model contains redaction boxes. Renders the page *with* boxes burnt in. */
  rasterizeForRedaction?: (page: DocPage, boxes: RedactionBox[]) => Promise<RasterizedPage>;
  /** Export only these pages (in model order). */
  pageIds?: string[];
  password?: { user: string; owner?: string };
  onProgress?: (fraction: number, label: string) => void;
}

export interface RedactionBox extends Box {
  fill: string;
}

export interface ExportResult {
  bytes: Uint8Array;
  warnings: string[];
}

export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportError";
  }
}

// pdf-lib's bundled fontkit shapes Indic/Khmer text with generator code that expects this
// global (only used for form-field appearances; drawn text is shaped with HarfBuzz).
const g = globalThis as { regeneratorRuntime?: unknown };
g.regeneratorRuntime ??= regeneratorRuntime;

const color = (hex: string) => {
  const c = hexToRgb01(hex);
  return rgb(c.r, c.g, c.b);
};

class FontCache {
  private cache = new Map<string, Promise<PDFFont>>();
  readonly shaped: ShapedFontSet;
  constructor(private doc: PDFDocument) {
    this.shaped = new ShapedFontSet(doc);
  }

  /** A pdf-lib font from a font file (used for form-field appearances). */
  file(url: string): Promise<PDFFont> {
    let p = this.cache.get(url);
    if (!p) {
      p = loadFontBytes(url).then((bytes) => this.doc.embedFont(bytes, { subset: false }));
      this.cache.set(url, p);
    }
    return p;
  }

  get(family: FontFamilyId, bold: boolean, italic: boolean): Promise<PDFFont> {
    const key = `${family}:${bold}:${italic}`;
    let p = this.cache.get(key);
    if (!p) {
      const info = fontInfo(family);
      const v = variantKey(bold, italic);
      if (info.standard) {
        p = this.doc.embedFont(info.standard[v] as StandardFonts);
      } else {
        const url = info.files![v];
        p = loadFontBytes(url).then((bytes) => this.doc.embedFont(bytes, { subset: false }));
      }
      this.cache.set(key, p);
    }
    return p;
  }

  /** A font able to draw `text`, substituting the Unicode font where needed. */
  async forText(family: FontFamilyId, bold: boolean, italic: boolean, text: string, warnings: Set<string>) {
    const { family: f, substituted } = resolveFontFamily(family, text);
    if (substituted) {
      warnings.add(
        t("warn.fontSubstituted", { font: fontInfo(family).label.replace(/ \(.*\)/, "") }),
      );
    }
    return this.get(f, bold, italic);
  }
}

async function loadSource(bytes: Uint8Array, name: string): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    if (e instanceof EncryptedPDFError || (e as Error)?.name === "EncryptedPDFError") {
      throw new ExportError(
        t("err.encryptedExport", { name }),
      );
    }
    throw new ExportError(t("err.readForExport", { name, error: String((e as Error)?.message ?? e) }));
  }
}

function withObjectMatrix(page: PDFPage, obj: { x: number; y: number; rotation: number }, cropBox: Box, draw: () => void) {
  const m = objectToPdfMatrix(obj, cropBox);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...m));
  try {
    draw();
  } finally {
    page.pushOperators(popGraphicsState());
  }
}

/**
 * Text that a standard 14 font can show is written with pdf-lib as before. Everything else
 * (Thai, Khmer, other Unicode) is shaped with HarfBuzz and drawn with embedded fonts.
 */
interface LinePainter {
  width: (text: string) => number;
  draw: (text: string, x: number, y: number) => void;
}

async function linePainter(
  page: PDFPage,
  texts: string[],
  family: FontFamilyId,
  bold: boolean,
  italic: boolean,
  size: number,
  fill: { color: string; opacity: number },
  fonts: FontCache,
  warnings: Set<string>,
  /** Warn when the requested family had to be replaced (only for fonts the user picked). */
  warnOnSubstitute = true,
): Promise<LinePainter> {
  const all = texts.join("\n");
  const { family: resolved, substituted } = resolveFontFamily(family, all);
  const info = fontInfo(resolved);
  if (info.standard) {
    const font = await fonts.get(resolved, bold, italic);
    return {
      width: (text) => (text ? font.widthOfTextAtSize(text, size) : 0),
      draw: (text, x, y) => text && page.drawText(text, { x, y, size, font, color: color(fill.color), opacity: fill.opacity }),
    };
  }
  if (substituted && warnOnSubstitute) warnings.add(t("warn.fontSubstituted", { font: fontInfo(family).label.replace(/ \(.*\)/, "") }));
  const style: TextStyle = { family: resolved, bold, italic };
  const shaped = new Map<string, ShapedLine>();
  for (const text of new Set(texts)) {
    if (!text) continue;
    const line = await shapeLine(text, style, fonts.shaped);
    shaped.set(text, line);
    if (line.missing.length) warnings.add(t("warn.missingGlyphs", { chars: line.missing.join(" ").slice(0, 40) }));
  }
  return {
    width: (text) => ((shaped.get(text)?.advance ?? 0) * size) / 1000,
    draw: (text, x, y) => {
      const line = shaped.get(text);
      if (!line) return;
      const c = hexToRgb01(fill.color);
      const gs = (page as unknown as { maybeEmbedGraphicsState(o: { opacity?: number }): PDFName | undefined }).maybeEmbedGraphicsState({
        opacity: fill.opacity < 1 ? fill.opacity : undefined,
      });
      page.pushOperators(pushGraphicsState(), setFillingRgbColor(c.r, c.g, c.b), ...(gs ? [setGraphicsState(gs)] : []));
      drawShapedLine(page, line, x, y, size);
      page.pushOperators(popGraphicsState());
    },
  };
}

async function drawText(page: PDFPage, obj: TextObject, cropBox: Box, fonts: FontCache, warnings: Set<string>) {
  if (!obj.text.trim()) return;
  const painter = await linePainter(
    page,
    obj.text.split(/\r\n|\r|\n/),
    obj.fontFamily,
    obj.bold,
    obj.italic,
    obj.fontSize,
    { color: obj.color, opacity: obj.opacity },
    fonts,
    warnings,
  );
  const layout = textLayout(obj, painter.width);
  const c = color(obj.color);
  withObjectMatrix(page, obj, cropBox, () => {
    const left = -layout.width / 2;
    const top = layout.height / 2;
    for (const line of layout.lines) {
      const x = left + line.x;
      const y = top - line.baseline;
      if (line.text) painter.draw(line.text, x, y);
      if (obj.underline && line.width > 0) {
        const t = Math.max(0.5, obj.fontSize * TEXT_METRICS.underlineThickness);
        page.drawRectangle({
          x,
          y: y - obj.fontSize * TEXT_METRICS.underlineOffset - t / 2,
          width: line.width,
          height: t,
          color: c,
          opacity: obj.opacity,
        });
      }
    }
  });
}

async function drawImage(
  out: PDFDocument,
  page: PDFPage,
  obj: ImageObject,
  cropBox: Box,
  assets: Map<string, Uint8Array>,
  embedded: Map<string, Awaited<ReturnType<PDFDocument["embedPng"]>>>,
) {
  const bytes = assets.get(obj.assetId);
  if (!bytes) throw new ExportError(t("err.imageMissing"));
  let img = embedded.get(obj.assetId);
  if (!img) {
    img = obj.mime === "image/png" ? await out.embedPng(bytes) : await out.embedJpg(bytes);
    embedded.set(obj.assetId, img);
  }
  const { left, top, right, bottom } = obj.crop;
  const visW = Math.max(1e-6, 1 - left - right);
  const visH = Math.max(1e-6, 1 - top - bottom);
  const fullW = obj.width / visW;
  const fullH = obj.height / visH;
  withObjectMatrix(page, obj, cropBox, () => {
    const cropped = left > 0 || top > 0 || right > 0 || bottom > 0;
    if (cropped) {
      page.pushOperators(rectangle(-obj.width / 2, -obj.height / 2, obj.width, obj.height), clip(), endPath());
    }
    page.drawImage(img!, {
      x: -obj.width / 2 - left * fullW,
      y: -obj.height / 2 - bottom * fullH,
      width: fullW,
      height: fullH,
      opacity: obj.opacity,
    });
  });
}

function drawShape(page: PDFPage, obj: ShapeObject, cropBox: Box) {
  withObjectMatrix(page, obj, cropBox, () => {
    const fill = obj.fill ? color(obj.fill) : undefined;
    const stroke = obj.stroke && obj.strokeWidth > 0 ? color(obj.stroke) : undefined;
    const common = {
      color: fill,
      opacity: obj.opacity,
      borderColor: stroke,
      borderWidth: stroke ? obj.strokeWidth : 0,
      borderOpacity: obj.opacity,
      blendMode: obj.type === "highlight" ? BlendMode.Multiply : undefined,
    };
    if (obj.type === "ellipse") {
      page.drawEllipse({ x: 0, y: 0, xScale: obj.width / 2, yScale: obj.height / 2, ...common });
    } else {
      page.drawRectangle({ x: -obj.width / 2, y: -obj.height / 2, width: obj.width, height: obj.height, ...common });
    }
  });
}

function drawLine(page: PDFPage, obj: LineObject, cropBox: Box) {
  withObjectMatrix(page, obj, cropBox, () => {
    const c = color(obj.stroke);
    if (obj.type === "arrow") {
      const { shaft, head } = arrowPaths(obj.width, obj.strokeWidth);
      page.drawSvgPath(shaft, {
        x: 0,
        y: 0,
        borderColor: c,
        borderWidth: obj.strokeWidth,
        borderOpacity: obj.opacity,
        borderLineCap: LineCapStyle.Round,
      });
      page.drawSvgPath(head, { x: 0, y: 0, color: c, opacity: obj.opacity });
    } else {
      page.drawSvgPath(linePath(obj.width), {
        x: 0,
        y: 0,
        borderColor: c,
        borderWidth: obj.strokeWidth,
        borderOpacity: obj.opacity,
        borderLineCap: LineCapStyle.Round,
      });
    }
  });
}

function drawInk(page: PDFPage, obj: InkObject, cropBox: Box) {
  const d = inkPath(obj);
  if (!d) return;
  withObjectMatrix(page, obj, cropBox, () => {
    page.drawSvgPath(d, {
      x: 0,
      y: 0,
      borderColor: color(obj.stroke),
      borderWidth: obj.strokeWidth,
      borderOpacity: obj.opacity,
      borderLineCap: LineCapStyle.Round,
    });
  });
}

function addComment(out: PDFDocument, page: PDFPage, obj: CommentObject, cropBox: Box) {
  const b = objectBounds(obj);
  const p1 = pageToPdf({ x: b.x, y: b.y + b.height }, cropBox);
  const p2 = pageToPdf({ x: b.x + b.width, y: b.y }, cropBox);
  const c = hexToRgb01(obj.color);
  const annot = out.context.obj({
    Type: "Annot",
    Subtype: "Text",
    Rect: [p1.x, p1.y, p2.x, p2.y],
    Contents: PDFHexString.fromText(obj.text),
    T: PDFHexString.fromText(obj.author || "Comment"),
    Name: "Comment",
    C: [c.r, c.g, c.b],
    F: 4,
    M: PDFString.fromDate(new Date()),
    Open: false,
  });
  page.node.addAnnot(out.context.register(annot));
}

const DEST_MARK = PDFName.of("LocalEditorDestPage");

function destArrays(ctx: PDFDocument["context"], annot: PDFDict): PDFArray[] {
  const out: PDFArray[] = [];
  const dest = annot.get(PDFName.of("Dest"));
  const destObj = dest instanceof PDFRef ? ctx.lookup(dest) : dest;
  if (destObj instanceof PDFArray) out.push(destObj);
  const a = annot.get(PDFName.of("A"));
  const action = a instanceof PDFRef ? ctx.lookup(a) : a;
  if (action instanceof PDFDict && action.get(PDFName.of("S"))?.toString() === "/GoTo") {
    const d = action.get(PDFName.of("D"));
    const dObj = d instanceof PDFRef ? ctx.lookup(d) : d;
    if (dObj instanceof PDFArray) out.push(dObj);
  }
  return out;
}

/**
 * pdf-lib follows every reference when copying a page. Annotation /P entries and link
 * destinations point at *other* pages, which would silently pull those pages (including
 * deleted ones) into the output. Before copying, drop /P and replace page references in
 * link destinations with page indices; they are re-linked after copying.
 */
function prepareSourceForCopy(src: PDFDocument) {
  const ctx = src.context;
  const indexOf = new Map(src.getPages().map((p, i) => [p.ref.toString(), i]));
  for (const page of src.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      const raw = annots.get(i);
      const annot = raw instanceof PDFRef ? ctx.lookup(raw) : raw;
      if (!(annot instanceof PDFDict)) continue;
      annot.delete(PDFName.of("P"));
      for (const arr of destArrays(ctx, annot)) {
        const first = arr.get(0);
        if (first instanceof PDFRef && indexOf.has(first.toString())) {
          arr.set(0, PDFNumber.of(indexOf.get(first.toString())!));
          annot.set(DEST_MARK, PDFBool.True);
        }
      }
    }
  }
}

/** Re-link internal destinations to the copied pages; drop links to pages not exported. */
function relinkDestinations(out: PDFDocument, entries: { page: PDFPage; docPage: DocPage }[]) {
  const ctx = out.context;
  const target = new Map<string, PDFRef>();
  for (const { page, docPage } of entries) {
    if (!docPage.source) continue;
    const key = `${docPage.source.sourceId}:${docPage.source.index}`;
    if (!target.has(key)) target.set(key, page.ref);
  }
  for (const { page, docPage } of entries) {
    const annots = page.node.Annots();
    if (!annots || !docPage.source) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const raw = annots.get(i);
      const annot = raw instanceof PDFRef ? ctx.lookup(raw) : raw;
      if (!(annot instanceof PDFDict) || !annot.get(DEST_MARK)) continue;
      annot.delete(DEST_MARK);
      let ok = true;
      for (const arr of destArrays(ctx, annot)) {
        const first = arr.get(0);
        if (first instanceof PDFNumber) {
          const ref = target.get(`${docPage.source.sourceId}:${first.asNumber()}`);
          if (ref) arr.set(0, ref);
          else ok = false;
        }
      }
      if (!ok) annots.remove(i);
    }
  }
}

function uniqueFieldName(existing: Set<string>, name: string): string {
  const base = (name || "field").replace(/[.\s]+/g, "_");
  let n = base;
  let i = 2;
  while (existing.has(n)) n = `${base}_${i++}`;
  existing.add(n);
  return n;
}

/**
 * pdf-lib's copyPages copies widget annotations (and their parent fields) but not the
 * document-level /AcroForm dictionary. Rebuild it so copied form fields stay fillable.
 */
function rebuildAcroForm(out: PDFDocument, primary: PDFDocument | undefined) {
  const ctx = out.context;
  const seen = new Set<string>();
  const fields: PDFRef[] = [];
  for (const page of out.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      const ref = annots.get(i);
      if (!(ref instanceof PDFRef)) continue;
      const annot = ctx.lookup(ref);
      if (!(annot instanceof PDFDict)) continue;
      const subtype = annot.get(PDFName.of("Subtype"));
      if (!subtype || subtype.toString() !== "/Widget") continue;
      let rootRef: PDFRef = ref;
      let dict: PDFDict = annot;
      for (let guard = 0; guard < 32; guard++) {
        const parent = dict.get(PDFName.of("Parent"));
        if (!(parent instanceof PDFRef)) break;
        const pd = ctx.lookup(parent);
        if (!(pd instanceof PDFDict)) break;
        rootRef = parent;
        dict = pd;
      }
      const key = rootRef.toString();
      if (!seen.has(key)) {
        seen.add(key);
        fields.push(rootRef);
      }
    }
  }
  if (!fields.length) return;
  const acro = ctx.obj({}) as PDFDict;
  acro.set(PDFName.of("Fields"), ctx.obj(fields) as PDFArray);
  const srcAcro = primary?.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
  if (primary && srcAcro) {
    const copier = PDFObjectCopier.for(primary.context, ctx);
    for (const key of ["DA", "DR", "Q", "NeedAppearances"]) {
      const v = srcAcro.get(PDFName.of(key));
      if (v) acro.set(PDFName.of(key), copier.copy(v));
    }
  }
  out.catalog.set(PDFName.of("AcroForm"), ctx.register(acro));
}

async function applyFormValues(doc: PDFDocument, values: DocModel["formValues"], fonts: FontCache, warnings: Set<string>) {
  const entries = Object.entries(values);
  if (!entries.length) return;
  const form = doc.getForm();
  let needsUnicode = false;
  let needsKhmer = false;
  for (const [name, value] of entries) {
    const field = form.getFieldMaybe(name);
    if (!field) {
      warnings.add(t("warn.fieldMissing", { name }));
      continue;
    }
    try {
      if (field instanceof PDFTextField) {
        const v = String(value ?? "");
        field.setText(v);
        if (!isWinAnsiEncodable(v)) needsUnicode = true;
        if (containsKhmer(v)) needsKhmer = true;
      } else if (field instanceof PDFCheckBox) {
        if (value === true) field.check();
        else field.uncheck();
      } else if (field instanceof PDFRadioGroup) {
        if (typeof value === "string" && value) field.select(value);
      } else if (field instanceof PDFDropdown) {
        if (Array.isArray(value)) field.select(value);
        else if (typeof value === "string" && value) field.select(value);
      } else if (field instanceof PDFOptionList) {
        const ol = field;
        const v = Array.isArray(value) ? value : typeof value === "string" && value ? [value] : [];
        if (v.length) ol.select(v);
      } else {
        warnings.add(t("warn.fieldUnsupported", { name }));
      }
    } catch (e) {
      warnings.add(t("warn.fieldError", { name, error: (e as Error).message }));
    }
  }
  try {
    // A field appearance uses one font: Noto Sans Khmer covers Khmer and Latin, Sarabun Thai and Latin.
    if (needsKhmer) form.updateFieldAppearances(await fonts.file(KHMER_FONT_FILES.regular));
    else if (needsUnicode) form.updateFieldAppearances(await fonts.get("sarabun", false, false));
    else form.updateFieldAppearances();
  } catch (e) {
    warnings.add(t("warn.appearances", { error: (e as Error).message }));
  }
}

async function addNewFormField(out: PDFDocument, page: PDFPage, obj: FormFieldObject, cropBox: Box, names: Set<string>, fonts: FontCache) {
  const form = out.getForm();
  const b = objectBounds(obj);
  const bl = pageToPdf({ x: b.x, y: b.y + b.height }, cropBox);
  const rot = page.getRotation().angle;
  const name = uniqueFieldName(names, obj.name);
  const appearance = {
    x: bl.x,
    y: bl.y,
    width: b.width,
    height: b.height,
    borderColor: rgb(0.45, 0.5, 0.6),
    borderWidth: 1,
    backgroundColor: rgb(1, 1, 1),
    rotate: degrees(rot),
  };
  if (obj.type === "formText") {
    const tf = form.createTextField(name);
    tf.addToPage(page, appearance);
    const v = typeof obj.value === "string" ? obj.value : "";
    if (v) {
      tf.setText(v);
      tf.updateAppearances(
        isWinAnsiEncodable(v)
          ? form.getDefaultFont()
          : containsKhmer(v)
            ? await fonts.file(KHMER_FONT_FILES.regular)
            : await fonts.get("sarabun", false, false),
      );
    }
  } else {
    const cb = form.createCheckBox(name);
    cb.addToPage(page, appearance);
    if (obj.value === true) cb.check();
  }
}

async function drawWatermark(page: PDFPage, model: DocModel, docPage: DocPage, cropBox: Box, fonts: FontCache, warnings: Set<string>) {
  const wm = model.watermark;
  if (!wm.enabled || !wm.text.trim()) return;
  const painter = await linePainter(page, [wm.text], "helvetica", true, false, wm.fontSize, { color: wm.color, opacity: wm.opacity }, fonts, warnings, false);
  const width = painter.width(wm.text);
  const place = watermarkPlacement(docPage, wm.rotation);
  withObjectMatrix(page, { ...place.page, rotation: place.rotation }, cropBox, () => {
    painter.draw(wm.text, -width / 2, -wm.fontSize * 0.35);
  });
}

async function drawPageNumber(
  page: PDFPage,
  model: DocModel,
  docPage: DocPage,
  index: number,
  total: number,
  cropBox: Box,
  fonts: FontCache,
  warnings: Set<string>,
) {
  const s = model.pageNumbers;
  if (!s.enabled) return;
  const label = formatPageNumber(s, index, total);
  const painter = await linePainter(page, [label], "helvetica", false, false, s.fontSize, { color: s.color, opacity: 1 }, fonts, warnings, false);
  const width = painter.width(label);
  const place = pageNumberPlacement(docPage, s, width);
  withObjectMatrix(page, { ...place.page, rotation: place.rotation }, cropBox, () => {
    painter.draw(label, -width / 2, -s.fontSize * 0.35);
  });
}

async function drawOcrLayer(page: PDFPage, result: OcrPageResult, cropBox: Box, fonts: FontCache) {
  const font = await fonts.get("sarabun", false, false);
  for (const w of result.words) {
    const text = w.text.trim();
    if (!text) continue;
    const vertical = w.rotation % 180 !== 0;
    const readW = vertical ? w.height : w.width;
    const readH = vertical ? w.width : w.height;
    let size = Math.max(1, readH * 0.85);
    let tw: number;
    try {
      tw = font.widthOfTextAtSize(text, size);
    } catch {
      continue;
    }
    if (tw > readW && tw > 0) {
      size = Math.max(1, (size * readW) / tw);
      tw = font.widthOfTextAtSize(text, size);
    }
    withObjectMatrix(page, { x: w.x + w.width / 2, y: w.y + w.height / 2, rotation: w.rotation }, cropBox, () => {
      // Invisible (opacity 0) but selectable and searchable text.
      page.drawText(text, { x: -tw / 2, y: -size * 0.3, size, font, opacity: 0 });
    });
  }
}

export async function exportPdf(opts: ExportOptions): Promise<ExportResult> {
  const { model } = opts;
  const warnings = new Set<string>();
  const progress = opts.onProgress ?? (() => {});
  const pages = opts.pageIds ? model.pages.filter((p) => opts.pageIds!.includes(p.id)) : model.pages;
  if (!pages.length) throw new ExportError(t("err.noPages"));

  progress(0.02, t("prog.reading"));
  const out = await PDFDocument.create();
  out.registerFontkit(fontkit);
  const fonts = new FontCache(out);

  const primaryId = opts.primarySourceId ?? model.pages.find((p) => p.source)?.source?.sourceId;
  const loaded = new Map<string, PDFDocument>();
  for (const p of pages) {
    if (!p.source || loaded.has(p.source.sourceId)) continue;
    const bytes = opts.sources.get(p.source.sourceId);
    if (!bytes) throw new ExportError(t("err.sourceMissing"));
    loaded.set(p.source.sourceId, await loadSource(bytes, p.source.sourceId === primaryId ? "the document" : "an inserted document"));
  }

  // Fill existing form fields in the primary document before its pages are copied.
  const primary = primaryId ? loaded.get(primaryId) : undefined;
  if (primary) {
    primary.registerFontkit(fontkit);
    const srcFonts = new FontCache(primary);
    await applyFormValues(primary, model.formValues, srcFonts, warnings);
  }
  for (const src of loaded.values()) prepareSourceForCopy(src);

  // Which pages need secure redaction (rasterisation)?
  const redactions = new Map<string, RedactionBox[]>();
  for (const p of pages) {
    const boxes = (model.objects[p.id] ?? [])
      .filter((o): o is ShapeObject => o.type === "redact")
      .map((o) => ({ ...objectBounds(o), fill: o.fill ?? "#000000" }));
    if (boxes.length) redactions.set(p.id, boxes);
  }
  if (redactions.size && !opts.rasterizeForRedaction) {
    throw new ExportError(t("err.redactUnavailable"));
  }

  // Copy pages: one copyPages call per source for first occurrences (shares resources),
  // and separate calls for duplicates so each duplicate is an independent page object.
  progress(0.1, t("prog.copying"));
  const copied = new Map<string, PDFPage>();
  const bySource = new Map<string, { pageId: string; index: number }[]>();
  for (const p of pages) {
    if (!p.source || redactions.has(p.id)) continue;
    const list = bySource.get(p.source.sourceId) ?? [];
    list.push({ pageId: p.id, index: p.source.index });
    bySource.set(p.source.sourceId, list);
  }
  for (const [sourceId, list] of bySource) {
    const src = loaded.get(sourceId)!;
    const count = src.getPageCount();
    for (const item of list) {
      if (item.index < 0 || item.index >= count) throw new ExportError(t("err.badPageRef"));
    }
    let remaining = list;
    while (remaining.length) {
      const used = new Set<number>();
      const batch: typeof list = [];
      const rest: typeof list = [];
      for (const item of remaining) {
        if (used.has(item.index)) rest.push(item);
        else {
          used.add(item.index);
          batch.push(item);
        }
      }
      const result = await out.copyPages(src, batch.map((b) => b.index));
      batch.forEach((b, i) => copied.set(b.pageId, result[i]));
      remaining = rest;
    }
  }

  const embeddedImages = new Map<string, Awaited<ReturnType<PDFDocument["embedPng"]>>>();
  const pdfPages: { page: PDFPage; docPage: DocPage }[] = [];
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    progress(0.15 + (0.25 * i) / pages.length, t("prog.preparingPage", { i: i + 1, n: pages.length }));
    let page: PDFPage;
    const boxes = redactions.get(p.id);
    if (boxes) {
      const raster = await opts.rasterizeForRedaction!(p, boxes);
      page = out.addPage([p.width, p.height]);
      const img = raster.mime === "image/png" ? await out.embedPng(raster.bytes) : await out.embedJpg(raster.bytes);
      page.drawImage(img, { x: 0, y: 0, width: p.width, height: p.height });
      warnings.add(t("warn.redacted"));
    } else if (p.source) {
      page = out.addPage(copied.get(p.id)!);
    } else {
      page = out.addPage([p.width, p.height]);
    }
    page.setRotation(degrees(totalRotation(p)));
    pdfPages.push({ page, docPage: p });
  }

  relinkDestinations(out, pdfPages);
  rebuildAcroForm(out, primary);

  const existingNames = new Set<string>();
  try {
    for (const f of out.getForm().getFields()) existingNames.add(f.getName());
  } catch {
    // ignore malformed forms
  }

  for (let i = 0; i < pdfPages.length; i++) {
    const { page, docPage } = pdfPages[i];
    progress(0.4 + (0.45 * i) / pdfPages.length, t("prog.drawing", { i: i + 1 }));
    const cb = page.getCropBox();
    const cropBox: Box = { x: cb.x, y: cb.y, width: cb.width, height: cb.height };
    const objects: EditObject[] = model.objects[docPage.id] ?? [];
    for (const obj of objects) {
      switch (obj.type) {
        case "text":
          await drawText(page, obj, cropBox, fonts, warnings);
          break;
        case "image":
          await drawImage(out, page, obj, cropBox, opts.assets, embeddedImages);
          break;
        case "rect":
        case "ellipse":
        case "highlight":
          drawShape(page, obj, cropBox);
          break;
        case "redact":
          // Already burnt into the rasterised page; draw an exact black box on top as well.
          drawShape(page, { ...obj, fill: obj.fill ?? "#000000", stroke: null, opacity: 1 }, cropBox);
          break;
        case "line":
        case "arrow":
          drawLine(page, obj, cropBox);
          break;
        case "ink":
          drawInk(page, obj, cropBox);
          break;
        case "comment":
          addComment(out, page, obj, cropBox);
          break;
        case "formText":
        case "formCheckbox":
          await addNewFormField(out, page, obj, cropBox, existingNames, fonts);
          break;
      }
    }
    const ocr = opts.ocr?.[docPage.id];
    if (ocr && model.ocrLayerPages.includes(docPage.id) && !redactions.has(docPage.id)) {
      await drawOcrLayer(page, ocr, cropBox, fonts);
    }
    await drawWatermark(page, model, docPage, cropBox, fonts, warnings);
    await drawPageNumber(page, model, docPage, i, pdfPages.length, cropBox, fonts, warnings);
  }

  progress(0.88, t("prog.writing"));
  // Embedded HarfBuzz fonts are written once every glyph they need is known.
  await fonts.shaped.finalize();
  const md = model.metadata;
  if (md.title) out.setTitle(md.title);
  if (md.author) out.setAuthor(md.author);
  if (md.subject) out.setSubject(md.subject);
  if (md.keywords.trim()) out.setKeywords(md.keywords.split(",").map((k) => k.trim()).filter(Boolean));
  out.setCreator("Local PDF Editor");
  out.setProducer("Local PDF Editor (pdf-lib)");
  out.setModificationDate(new Date());

  if (opts.password) {
    if (!opts.password.user && !opts.password.owner) throw new ExportError(t("err.passwordEmpty"));
    await encryptPdfDocument(out, opts.password.user, opts.password.owner || opts.password.user);
  }

  const bytes = await out.save({
    useObjectStreams: !opts.password,
    updateFieldAppearances: false,
  });
  progress(1, t("prog.done"));
  return { bytes, warnings: [...warnings] };
}
