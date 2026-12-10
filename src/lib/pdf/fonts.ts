import type { FontFamilyId } from "@/types/editor";

export interface FontFamilyInfo {
  id: FontFamilyId;
  label: string;
  /** CSS font-family used to display the text on the editing canvas. */
  css: string;
  /** True when the font contains Thai glyphs. */
  unicode: boolean;
  /** Embedded TTF files (served from /public/fonts) or a PDF standard 14 font. */
  files?: { regular: string; bold: string; italic: string; boldItalic: string };
  standard?: { regular: string; bold: string; italic: string; boldItalic: string };
  note: string;
}

/**
 * Sarabun is licensed under the SIL Open Font License 1.1 (public/fonts/OFL-Sarabun.txt).
 * Helvetica/Times/Courier are the PDF "standard 14" fonts: they are not embedded and only
 * cover the WinAnsi (Western European) character set. On screen they are previewed with
 * metric-compatible system fonts.
 */
export const FONT_FAMILIES: FontFamilyInfo[] = [
  {
    id: "sarabun",
    label: "Sarabun (Thai + Latin + Khmer)",
    css: '"Sarabun PDF", "Noto Sans Khmer UI", "Sarabun", sans-serif',
    unicode: true,
    files: {
      regular: "/fonts/Sarabun-Regular.ttf",
      bold: "/fonts/Sarabun-Bold.ttf",
      italic: "/fonts/Sarabun-Italic.ttf",
      boldItalic: "/fonts/Sarabun-BoldItalic.ttf",
    },
    note: "Embedded. Supports Thai and English; Khmer uses Noto Sans Khmer.",
  },
  {
    id: "helvetica",
    label: "Helvetica (Latin only)",
    css: 'Helvetica, Arial, "Liberation Sans", "Noto Sans Khmer UI", sans-serif',
    unicode: false,
    standard: {
      regular: "Helvetica",
      bold: "Helvetica-Bold",
      italic: "Helvetica-Oblique",
      boldItalic: "Helvetica-BoldOblique",
    },
    note: "PDF standard font. Western European characters only.",
  },
  {
    id: "times",
    label: "Times (Latin only)",
    css: '"Times New Roman", Times, "Liberation Serif", "Noto Sans Khmer UI", serif',
    unicode: false,
    standard: {
      regular: "Times-Roman",
      bold: "Times-Bold",
      italic: "Times-Italic",
      boldItalic: "Times-BoldItalic",
    },
    note: "PDF standard font. Western European characters only.",
  },
  {
    id: "courier",
    label: "Courier (Latin only)",
    css: '"Courier New", Courier, "Liberation Mono", "Noto Sans Khmer UI", monospace',
    unicode: false,
    standard: {
      regular: "Courier",
      bold: "Courier-Bold",
      italic: "Courier-Oblique",
      boldItalic: "Courier-BoldOblique",
    },
    note: "PDF standard font. Western European characters only.",
  },
];

export function fontInfo(id: FontFamilyId): FontFamilyInfo {
  return FONT_FAMILIES.find((f) => f.id === id) ?? FONT_FAMILIES[0];
}

export function variantKey(bold: boolean, italic: boolean): "regular" | "bold" | "italic" | "boldItalic" {
  if (bold && italic) return "boldItalic";
  if (bold) return "bold";
  if (italic) return "italic";
  return "regular";
}

export const THAI_RE = /[฀-๿]/;

export function containsThai(text: string): boolean {
  return THAI_RE.test(text);
}

/**
 * Characters outside Windows-1252 cannot be drawn with the standard 14 fonts.
 * (Windows-1252 = Latin-1 plus a few typographic characters in 0x80–0x9F.)
 */
const WIN_ANSI_EXTRA = new Set(
  "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ".split("").map((c) => c.codePointAt(0)!),
);

export function isWinAnsiEncodable(text: string): boolean {
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp === 10 || cp === 13 || cp === 9) continue;
    if ((cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) || WIN_ANSI_EXTRA.has(cp)) continue;
    return false;
  }
  return true;
}

/** Pick a family that can encode the text; falls back to the Unicode font. */
export function resolveFontFamily(id: FontFamilyId, text: string): { family: FontFamilyId; substituted: boolean } {
  const info = fontInfo(id);
  if (info.unicode || isWinAnsiEncodable(text)) return { family: id, substituted: false };
  return { family: "sarabun", substituted: true };
}

const fontCache = new Map<string, Promise<Uint8Array>>();

/** Fetch font bytes. In tests a custom loader can be injected. */
let fontLoader: (url: string) => Promise<Uint8Array> = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load font ${url} (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
};

export function setFontLoader(loader: (url: string) => Promise<Uint8Array>) {
  fontLoader = loader;
  fontCache.clear();
}

export function loadFontBytes(url: string): Promise<Uint8Array> {
  let p = fontCache.get(url);
  if (!p) {
    p = fontLoader(url).catch((e) => {
      fontCache.delete(url);
      throw e;
    });
    fontCache.set(url, p);
  }
  return p;
}

let cssFontsPromise: Promise<void> | null = null;

/** Make sure the embedded fonts are loaded in the browser so canvas text uses them. */
export function ensureBrowserFonts(): Promise<void> {
  if (typeof document === "undefined" || !("fonts" in document)) return Promise.resolve();
  if (!cssFontsPromise) {
    cssFontsPromise = Promise.all([
      document.fonts.load('16px "Sarabun PDF"'),
      document.fonts.load('bold 16px "Sarabun PDF"'),
      document.fonts.load('italic 16px "Sarabun PDF"'),
      document.fonts.load('italic bold 16px "Sarabun PDF"'),
      document.fonts.load('16px "Signature Script"'),
      document.fonts.load('16px "Noto Sans Khmer UI"', "ក"),
      document.fonts.load('bold 16px "Noto Sans Khmer UI"', "ក"),
    ])
      .then(() => undefined)
      .catch(() => undefined);
  }
  return cssFontsPromise;
}

/** Fabric.js text metrics (v7 defaults) that the PDF exporter reproduces. */
export const TEXT_METRICS = {
  fontSizeMult: 1.13,
  fontSizeFraction: 0.222,
  underlineOffset: 0.1,
  underlineThickness: 1 / 15,
};
