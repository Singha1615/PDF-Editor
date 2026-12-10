import { describe, expect, it } from "vitest";
import { PDFDict, PDFDocument, PDFName, PDFRef, PDFTextField } from "pdf-lib";
import { exportPdf } from "@/lib/pdf/export";
import { createEmptyModel, makeObject } from "@/lib/pdf/model";
import { readPagesWithPdfLib } from "@/lib/pdf/tools";
import { itemize, loadHarfBuzz, shapeLine, ShapedFontSet, KHMER_FONT_FILES } from "@/lib/pdf/shaping";
import { loadFontBytes } from "@/lib/pdf/fonts";
import type { DocModel, TextObject } from "@/types/editor";
import { makeSamplePdf, pageText } from "./helpers";

const STYLE = { family: "sarabun" as const, bold: false, italic: false };

async function modelFor(bytes: Uint8Array) {
  const model: DocModel = createEmptyModel();
  model.pages = await readPagesWithPdfLib({ name: "k.pdf", bytes }, "s");
  return { model, sources: new Map([["s", bytes]]) };
}

const text = (pageId: string, value: string, y: number, extra: Partial<TextObject> = {}) =>
  makeObject("text", pageId, { x: 300, y, width: 200, height: 20 }, { text: value, fontFamily: "sarabun", fontSize: 18, ...extra } as Partial<TextObject>) as TextObject;

/** Names of fonts whose program is embedded in the file. */
async function embeddedFonts(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes);
  const names: string[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && String(obj.get(PDFName.of("Type"))) === "/FontDescriptor" && obj.get(PDFName.of("FontFile2")) instanceof PDFRef) {
      names.push(String(obj.get(PDFName.of("FontName"))).slice(1));
    }
  }
  return names;
}

/** pdf.js text of a page with all whitespace removed. */
const squash = (s: string) => s.replace(/\s+/g, "");

describe("Khmer text", () => {
  it("splits mixed text into runs per font and script", () => {
    const runs = itemize("Hi ខ្មែរ ไทย!", STYLE);
    expect(runs.map((r) => [r.text, r.script])).toEqual([
      ["Hi ", "Latn"],
      ["ខ្មែរ", "Khmr"],
      // Neutral characters (spaces, punctuation) join the following run when the font changes.
      [" ไทย!", "Thai"],
    ]);
    expect(runs[1].url).toBe(KHMER_FONT_FILES.regular);
    expect(itemize("ខ្មែរ", { ...STYLE, bold: true, italic: true })[0]).toMatchObject({ url: KHMER_FONT_FILES.bold, skew: 0.25 });
  });

  it("reorders the pre-base vowel and stacks the subscript like HarfBuzz", async () => {
    const hb = await loadHarfBuzz();
    const font = new hb.Font(new hb.Face(new hb.Blob(await loadFontBytes(KHMER_FONT_FILES.regular)), 0));
    const doc = await PDFDocument.create();
    const line = await shapeLine("ខ្មែរ", STYLE, new ShapedFontSet(doc));
    const names = line.runs[0].glyphs.map((g) => font.glyphName(g.gid));
    // ែ is typed after ខ្ម but drawn first; ្ម becomes one subscript glyph below ខ.
    expect(names).toEqual(["uni17C2", "uni1781", "uni17D21798", "uni179A"]);
    // Extracted text, glyph by glyph, still reads in typing order.
    expect(line.runs[0].glyphs.map((g) => g.text).join("")).toBe("ខ្មែរ");
    expect(line.missing).toEqual([]);
  });

  it("exports Khmer that PDF readers can extract and search, in typing order", async () => {
    const bytes = await makeSamplePdf({ pages: [{ text: "Khmer page" }] });
    const { model, sources } = await modelFor(bytes);
    const id = model.pages[0].id;
    const samples = ["ព្រះរាជាណាចក្រកម្ពុជា", "សួស្តី ពិភពលោក", "Hello ខ្មែរ and ไทย", "ស្រៀវ កោះ ឿ"];
    model.objects[id] = samples.map((s, i) => text(id, s, 150 + i * 60, { bold: i === 1, italic: i === 2 }));
    const { bytes: out, warnings } = await exportPdf({ model, sources, assets: new Map() });
    expect(warnings).toEqual([]);
    const page = await pageText(out, 0);
    const t = squash(page.text);
    for (const s of samples) expect(t).toContain(squash(s));
    // Each word stays in one text item (no reader-inserted breaks inside a syllable stack),
    // which is what in-app and PDF-reader search rely on.
    for (const word of ["ព្រះរាជាណាចក្រកម្ពុជា", "ពិភពលោក", "ស្រៀវ"]) {
      expect(page.items.some((i) => i.str.includes(word)), word).toBe(true);
    }
    // The font programs are really embedded (FontFile2), not just named.
    const embedded = await embeddedFonts(out);
    expect(embedded).toEqual(expect.arrayContaining(["NotoSansKhmer-Regular", "NotoSansKhmer-Bold", "Sarabun-Regular"]));
  });

  it("draws extra pieces of split vowels as outlines, not as extra characters", async () => {
    const doc = await PDFDocument.create();
    const line = await shapeLine("កៀ", STYLE, new ShapedFontSet(doc));
    const glyphs = line.runs[0].glyphs;
    expect(glyphs.length).toBeGreaterThan(Array.from("កៀ").length);
    expect(glyphs.filter((g) => g.text === null).length).toBe(glyphs.length - 2);
    expect(glyphs.map((g) => g.text ?? "").join("")).toBe("កៀ");

    const bytes = await makeSamplePdf({ pages: [{ text: "Split" }] });
    const { model, sources } = await modelFor(bytes);
    const id = model.pages[0].id;
    model.objects[id] = [text(id, "កៀ", 300)];
    const { bytes: out } = await exportPdf({ model, sources, assets: new Map() });
    expect(squash((await pageText(out, 0)).text)).toContain("កៀ");
  });

  it("fills form fields and draws watermark and page numbers in Khmer", async () => {
    const bytes = await makeSamplePdf({ pages: [{ text: "Form" }, { text: "Two" }], withForm: true });
    const { model, sources } = await modelFor(bytes);
    model.formValues = { name: "សុខ ដារ៉ា" };
    model.watermark = { ...model.watermark, enabled: true, text: "សម្ងាត់" };
    model.pageNumbers = { ...model.pageNumbers, enabled: true, format: "ទំព័រ {n} នៃ {total}" };
    const { bytes: out, warnings } = await exportPdf({ model, sources, assets: new Map() });
    expect(warnings).toEqual([]);
    const doc = await PDFDocument.load(out);
    expect((doc.getForm().getField("name") as PDFTextField).getText()).toBe("សុខ ដារ៉ា");
    const p2 = squash((await pageText(out, 1)).text);
    expect(p2).toContain(squash("ទំព័រ 2 នៃ 2"));
    expect(p2).toContain("សម្ងាត់");
  });

  it("warns about characters no embedded font has", async () => {
    const bytes = await makeSamplePdf({ pages: [{ text: "CJK" }] });
    const { model, sources } = await modelFor(bytes);
    const id = model.pages[0].id;
    model.objects[id] = [text(id, "漢字 ok", 300)];
    const { warnings } = await exportPdf({ model, sources, assets: new Map() });
    expect(warnings.join(" ")).toMatch(/not covered/);
  });
});
