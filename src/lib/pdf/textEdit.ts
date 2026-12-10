"use client";
/**
 * Existing-text replacement ("Edit PDF text").
 *
 * PDF.js and pdf-lib cannot edit text inside a PDF content stream. What this module does,
 * and the UI says so, is a reconstruction:
 *  1. find the text run (from PDF.js text content) under the click and its box/baseline;
 *  2. cover that region with a rectangle in the sampled background colour;
 *  3. draw replacement text at the same baseline and size with an embedded font.
 * Optionally the region is also *securely* removed by a redaction box, which rasterises the
 * page on export (otherwise the original text still exists underneath the cover).
 */
import type { DocPage, EditObject, FontFamilyId, TextObject } from "@/types/editor";
import type { PageTextItem } from "./textContent";
import { fontInfo, containsThai } from "./fonts";
import { makeObject } from "./model";
import { applyMatrix, pageToViewMatrix, totalRotation } from "./coordinates";
import { rgbToHex } from "@/utils/misc";
import { TEXT_METRICS } from "./fonts";
import { t } from "@/lib/i18n";

export interface TextEditAnalysis {
  item: PageTextItem;
  guessedFamily: FontFamilyId;
  bold: boolean;
  italic: boolean;
  background: string;
  textColor: string;
  warnings: string[];
  supported: boolean;
}

export function guessFont(item: PageTextItem, realName?: string): { family: FontFamilyId; bold: boolean; italic: boolean } {
  const name = `${realName ?? ""} ${item.fontFamily}`.toLowerCase();
  const bold = /bold|black|heavy|semibold|demi/.test(name);
  const italic = /italic|oblique/.test(name);
  if (containsThai(item.str)) return { family: "sarabun", bold, italic };
  if (/mono|courier|consol/.test(name)) return { family: "courier", bold, italic };
  if (/serif|times|georgia|garamond|cambria|minion|roman/.test(name) && !/sans/.test(name)) return { family: "times", bold, italic };
  return { family: "helvetica", bold, italic };
}

/** Sample background (most common light colour) and text (darkest) colours from the rendered page. */
export function sampleColors(page: DocPage, item: PageTextItem): { background: string; text: string } {
  const fallback = { background: "#ffffff", text: "#000000" };
  if (typeof document === "undefined") return fallback;
  const canvas = document.querySelector<HTMLCanvasElement>(`[data-page-id="${page.id}"] canvas`);
  if (!canvas || !canvas.width) return fallback;
  const cssW = parseFloat(canvas.style.width) || canvas.width;
  const ratio = canvas.width / cssW;
  const rot = totalRotation(page);
  // CSS scale of the on-screen page = css width / view width at scale 1.
  const swap = rot % 180 !== 0;
  const scale = cssW / (swap ? page.height : page.width);
  const m = pageToViewMatrix(page, scale * ratio, rot);
  const b = item.box;
  const p1 = applyMatrix(m, { x: b.x - 2, y: b.y - 2 });
  const p2 = applyMatrix(m, { x: b.x + b.width + 2, y: b.y + b.height + 2 });
  const x = Math.max(0, Math.floor(Math.min(p1.x, p2.x)));
  const y = Math.max(0, Math.floor(Math.min(p1.y, p2.y)));
  const w = Math.min(canvas.width - x, Math.ceil(Math.abs(p2.x - p1.x)));
  const h = Math.min(canvas.height - y, Math.ceil(Math.abs(p2.y - p1.y)));
  if (w <= 0 || h <= 0) return fallback;
  try {
    const data = canvas.getContext("2d", { willReadFrequently: true })!.getImageData(x, y, w, h).data;
    const counts = new Map<number, number>();
    let darkest = { lum: 999, r: 0, g: 0, b: 0 };
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i],
        g = data[i + 1],
        bl = data[i + 2];
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (bl >> 3);
      counts.set(key, (counts.get(key) ?? 0) + 1);
      const lum = 0.299 * r + 0.587 * g + 0.114 * bl;
      if (lum < darkest.lum) darkest = { lum, r, g, b: bl };
    }
    let bestKey = 0,
      best = -1;
    for (const [k, c] of counts) if (c > best) [best, bestKey] = [c, k];
    const bg = rgbToHex(((bestKey >> 10) & 31) * 8 + 4, ((bestKey >> 5) & 31) * 8 + 4, (bestKey & 31) * 8 + 4);
    return { background: bg, text: rgbToHex(darkest.r, darkest.g, darkest.b) };
  } catch {
    return fallback;
  }
}

export function analyzeTextItem(page: DocPage, item: PageTextItem, realFontName?: string): TextEditAnalysis {
  const warnings: string[] = [];
  const g = guessFont(item, realFontName);
  const colors = sampleColors(page, item);
  const supported = !item.rotated;
  if (item.rotated) warnings.push(t("rt.w.rotated"));
  warnings.push(
    t("rt.w.font", { orig: realFontName ? ` (${realFontName.replace(/^[A-Z]{6}\+/, "")})` : "", font: fontInfo(g.family).label.replace(/ \(.*\)/, "") }),
  );
  if (/[ﬀ-ﬆ]/.test(item.str)) warnings.push(t("rt.w.ligature"));
  if (containsThai(item.str)) warnings.push(t("rt.w.thai"));
  if (colors.background.toLowerCase() !== "#ffffff" && colors.background.toLowerCase() !== "#fcfcfc") {
    warnings.push(t("rt.w.background"));
  }
  warnings.push(t("rt.w.single"));
  return { item, guessedFamily: g.family, bold: g.bold, italic: g.italic, background: colors.background, textColor: colors.text, warnings, supported };
}

export function measureTextWidth(text: string, family: FontFamilyId, size: number, bold: boolean, italic: boolean): number {
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d")!;
  ctx.font = `${italic ? "italic " : ""}${bold ? "bold " : ""}${size}px ${fontInfo(family).css}`;
  return ctx.measureText(text).width;
}

export function buildReplacement(
  page: DocPage,
  a: TextEditAnalysis,
  opts: { text: string; family: FontFamilyId; size: number; bold: boolean; italic: boolean; color: string; cover: string; secureRemove: boolean },
): EditObject[] {
  const b = a.item.box;
  const pad = Math.max(0.5, a.item.size * 0.08);
  const coverBox = { x: b.x + b.width / 2, y: b.y + b.height / 2, width: b.width + pad * 2, height: b.height + pad * 2 };
  const objects: EditObject[] = [];
  if (opts.secureRemove) {
    objects.push(makeObject("redact", page.id, coverBox, { fill: opts.cover } as Partial<EditObject>));
  } else {
    objects.push(makeObject("rect", page.id, coverBox, { fill: opts.cover, stroke: null, strokeWidth: 0 } as Partial<EditObject>));
  }
  if (opts.text.trim()) {
    const F = opts.size;
    const baseline = b.y + 0.8 * a.item.size;
    const lineImpl = F * TEXT_METRICS.fontSizeMult;
    const centerY = baseline - (lineImpl * (1 - TEXT_METRICS.fontSizeFraction) - lineImpl / 2);
    const w = measureTextWidth(opts.text, opts.family, F, opts.bold, opts.italic);
    objects.push(
      makeObject("text", page.id, { x: b.x + w / 2, y: centerY, width: w, height: lineImpl }, {
        text: opts.text,
        fontFamily: opts.family,
        fontSize: F,
        bold: opts.bold,
        italic: opts.italic,
        color: opts.color,
      } as Partial<TextObject>),
    );
  }
  return objects;
}
