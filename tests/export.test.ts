import { describe, expect, it } from "vitest";
import { PDFDocument, PDFTextField, PDFCheckBox, PDFDropdown } from "pdf-lib";
import { exportPdf } from "@/lib/pdf/export";
import { createEmptyModel, makeObject, deletePages, duplicatePages, movePage, rotatePages, insertBlankPage } from "@/lib/pdf/model";
import { readPagesWithPdfLib, mergePdfs, splitPdf, compressPdf } from "@/lib/pdf/tools";
import type { DocModel, TextObject } from "@/types/editor";
import { allDecodedStreamText, getNodePdfJs, makePng, makeSamplePdf, openWithPdfJs, pageText, winAnsiHex } from "./helpers";
import { pdfToPage } from "@/lib/pdf/coordinates";

async function modelFor(bytes: Uint8Array, sourceId = "src1") {
  const model: DocModel = createEmptyModel();
  model.pages = await readPagesWithPdfLib({ name: "test.pdf", bytes }, sourceId);
  return { model, sources: new Map([[sourceId, bytes]]) };
}

function textObj(pageId: string, text: string, x: number, y: number, extra: Partial<TextObject> = {}): TextObject {
  return makeObject("text", pageId, { x, y, width: 100, height: 20 }, {
    text,
    fontFamily: "helvetica",
    fontSize: 20,
    ...extra,
  } as Partial<TextObject>) as TextObject;
}

describe("PDF export", () => {
  it("keeps original content and adds text at the right position", async () => {
    const bytes = await makeSamplePdf({ pages: [{ text: "Original page" }] });
    const { model, sources } = await modelFor(bytes);
    const page = model.pages[0];
    model.objects[page.id] = [textObj(page.id, "Added text", 300, 200)];
    const { bytes: out } = await exportPdf({ model, sources, assets: new Map() });

    const t = await pageText(out, 0);
    expect(t.text).toContain("Original page");
    const item = t.items.find((i) => i.str === "Added text")!;
    expect(item).toBeTruthy();
    // Baseline position of the first line: center 200, height = 20*1.13, baseline at
    // top + 20*1.13*(1-0.222).
    const lineImpl = 20 * 1.13;
    const expectedBaseline = 200 - lineImpl / 2 + lineImpl * (1 - 0.222);
    const cropBox = { x: t.view[0], y: t.view[1], width: t.view[2] - t.view[0], height: t.view[3] - t.view[1] };
    const pos = pdfToPage({ x: item.transform[4], y: item.transform[5] }, cropBox);
    expect(pos.y).toBeCloseTo(expectedBaseline, 3);
    // Text is horizontally centred on x = 300.
    expect(pos.x + item.width / 2).toBeCloseTo(300, 0);
  });

  it("positions objects correctly on rotated pages and offset crop boxes", async () => {
    const bytes = await makeSamplePdf({
      pages: [{ text: "Rotated", size: [600, 800], rotate: 90, cropBox: [20, 30, 540, 730] }],
    });
    const { model, sources } = await modelFor(bytes);
    const page = model.pages[0];
    expect(page.baseRotation).toBe(90);
    expect(page.width).toBe(540);
    model.objects[page.id] = [textObj(page.id, "Marker", 100, 150, { rotation: 270 })];
    const { bytes: out } = await exportPdf({ model, sources, assets: new Map() });
    const t = await pageText(out, 0);
    expect(t.rotate).toBe(90);
    const item = t.items.find((i) => i.str === "Marker")!;
    const cropBox = { x: t.view[0], y: t.view[1], width: t.view[2] - t.view[0], height: t.view[3] - t.view[1] };
    // Text rotated 270° clockwise in page space runs "up" the page: transform b = +size.
    expect(item.transform[1]).toBeCloseTo(20, 3);
    const pos = pdfToPage({ x: item.transform[4], y: item.transform[5] }, cropBox);
    // Local baseline start (-w/2, +6.28 down) rotated 270° clockwise -> (+6.28, +w/2).
    const lineImpl = 20 * 1.13;
    const below = -lineImpl / 2 + lineImpl * (1 - 0.222);
    expect(pos.x).toBeCloseTo(100 + below, 3);
    expect(pos.y).toBeCloseTo(150 + item.width / 2, 0);
  });

  it("embeds a Thai font and exports Thai text that can be extracted", async () => {
    const bytes = await makeSamplePdf({ pages: [{ text: "Thai test" }] });
    const { model, sources } = await modelFor(bytes);
    const page = model.pages[0];
    const thai = "สวัสดีครับ ภาษาไทย";
    model.objects[page.id] = [
      textObj(page.id, thai, 300, 300, { fontFamily: "sarabun" }),
      // Thai requested in a Latin-only font: must be substituted with a warning.
      textObj(page.id, "ทดสอบ", 300, 400, { fontFamily: "times" }),
    ];
    const { bytes: out, warnings } = await exportPdf({ model, sources, assets: new Map() });
    const t = await pageText(out, 0);
    expect(t.text.replace(/\s/g, "")).toContain(thai.replace(/\s/g, ""));
    expect(t.text).toContain("ทดสอบ");
    expect(warnings.some((w) => w.includes("Sarabun"))).toBe(true);
    // The font program itself is embedded (FontFile2), not just referenced.
    const all = await allDecodedStreamText(out);
    expect(all.length).toBeGreaterThan(50_000);
  });

  it("exports PNG (with transparency) and keeps vector page content", async () => {
    const bytes = await makeSamplePdf({ pages: [{ text: "Image page" }] });
    const { model, sources } = await modelFor(bytes);
    const page = model.pages[0];
    const png = makePng(4, 4, [255, 0, 0, 128]);
    model.objects[page.id] = [
      makeObject("image", page.id, { x: 200, y: 200, width: 80, height: 80 }, {
        assetId: "a1",
        mime: "image/png",
        naturalWidth: 4,
        naturalHeight: 4,
        crop: { left: 0.25, top: 0, right: 0, bottom: 0.25 },
      }),
    ];
    const { bytes: out } = await exportPdf({ model, sources, assets: new Map([["a1", png]]) });
    const doc = await openWithPdfJs(out);
    const p = await doc.getPage(1);
    const ops = await p.getOperatorList();
    const lib = await getNodePdfJs();
    expect(ops.fnArray).toContain(lib.OPS.paintImageXObject);
    expect(ops.fnArray).toContain(lib.OPS.clip);
    const tc = await p.getTextContent();
    expect(tc.items.some((i) => "str" in i && i.str === "Image page")).toBe(true);
    await doc.loadingTask.destroy();
  });

  it("draws shapes, lines, arrows, ink and highlights without errors", async () => {
    const bytes = await makeSamplePdf({ pages: [{ text: "Shapes" }] });
    const { model, sources } = await modelFor(bytes);
    const id = model.pages[0].id;
    model.objects[id] = [
      makeObject("rect", id, { x: 100, y: 100, width: 50, height: 30, rotation: 15 }),
      makeObject("ellipse", id, { x: 200, y: 100, width: 50, height: 30 }),
      makeObject("line", id, { x: 300, y: 100, width: 80, height: 2, rotation: 45 }),
      makeObject("arrow", id, { x: 300, y: 200, width: 80, height: 10 }),
      makeObject("highlight", id, { x: 120, y: 300, width: 100, height: 20 }),
      makeObject("ink", id, { x: 300, y: 400, width: 50, height: 50 }, { points: [[-0.5, -0.5], [0, 0.5], [0.5, -0.5]], stroke: "#000000", strokeWidth: 2 } as never),
      makeObject("comment", id, { x: 400, y: 400, width: 20, height: 20 }, { text: "Please review", author: "Me" } as never),
    ];
    const { bytes: out } = await exportPdf({ model, sources, assets: new Map() });
    const doc = await openWithPdfJs(out);
    const p = await doc.getPage(1);
    const annots = await p.getAnnotations();
    expect(annots.some((a: { subtype: string; contentsObj?: { str: string } }) => a.subtype === "Text" && a.contentsObj?.str === "Please review")).toBe(true);
    await doc.loadingTask.destroy();
  });

  it("applies page operations and does not leak deleted page content", async () => {
    const bytes = await makeSamplePdf({ pages: [{ text: "KEEP-ONE" }, { text: "SECRET-TWO" }, { text: "KEEP-THREE" }] });
    let { model } = await modelFor(bytes);
    const { sources } = await modelFor(bytes);
    const [p1, p2, p3] = model.pages;
    model = deletePages(model, [p2.id]);
    model = duplicatePages(model, [p1.id]).model;
    model = movePage(model, 2, 0); // KEEP-THREE first
    model = rotatePages(model, [p3.id], 90);
    model = insertBlankPage(model, 1, { width: 300, height: 300 });
    const { bytes: out } = await exportPdf({ model, sources, assets: new Map() });
    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(4);
    expect(doc.getPage(0).getRotation().angle).toBe(90);
    expect(doc.getPage(1).getSize()).toEqual({ width: 300, height: 300 });
    expect((await pageText(out, 0)).text).toContain("KEEP-THREE");
    expect((await pageText(out, 2)).text).toContain("KEEP-ONE");
    expect((await pageText(out, 3)).text).toContain("KEEP-ONE");
    const all = await allDecodedStreamText(out);
    expect(all).not.toContain(winAnsiHex("SECRET-TWO"));
    expect(all).toContain(winAnsiHex("KEEP-ONE"));
  });

  it("securely redacts: the original text is removed from the file", async () => {
    const bytes = await makeSamplePdf({ pages: [{ text: "TOP-SECRET-VALUE" }, { text: "Public page" }] });
    const { model, sources } = await modelFor(bytes);
    const page = model.pages[0];
    model.objects[page.id] = [makeObject("redact", page.id, { x: 150, y: 70, width: 260, height: 30 })];
    let rasterized = 0;
    const { bytes: out, warnings } = await exportPdf({
      model,
      sources,
      assets: new Map(),
      rasterizeForRedaction: async () => {
        rasterized++;
        return { bytes: makePng(10, 10, [255, 255, 255, 255]), mime: "image/png" };
      },
    });
    expect(rasterized).toBe(1);
    expect(warnings.join(" ")).toContain("converted to images");
    expect((await pageText(out, 0)).text).not.toContain("TOP-SECRET");
    expect((await pageText(out, 1)).text).toContain("Public page");
    const all = await allDecodedStreamText(out);
    expect(all).not.toContain(winAnsiHex("TOP-SECRET-VALUE"));
  });

  it("fills existing AcroForm fields (including Thai) and keeps them fillable", async () => {
    const bytes = await makeSamplePdf({ pages: [{ text: "Form" }], withForm: true });
    const { model, sources } = await modelFor(bytes);
    model.formValues = { name: "สมชาย Jaidee", agree: true, color: "Green" };
    const id = model.pages[0].id;
    model.objects[id] = [makeObject("formText", id, { x: 400, y: 100, width: 120, height: 20 }, { name: "new field", value: "hello" } as never)];
    const { bytes: out } = await exportPdf({ model, sources, assets: new Map() });
    const doc = await PDFDocument.load(out);
    const form = doc.getForm();
    const name = form.getField("name");
    expect(name).toBeInstanceOf(PDFTextField);
    expect((name as PDFTextField).getText()).toBe("สมชาย Jaidee");
    expect((form.getField("agree") as PDFCheckBox).isChecked()).toBe(true);
    expect((form.getField("color") as PDFDropdown).getSelected()).toEqual(["Green"]);
    expect((form.getField("new_field") as PDFTextField).getText()).toBe("hello");
  });

  it("writes metadata, watermark and page numbers", async () => {
    const bytes = await makeSamplePdf({ pages: [{ text: "A" }, { text: "B" }] });
    const { model, sources } = await modelFor(bytes);
    model.metadata = { title: "Quarterly ไทย", author: "Tester", subject: "S", keywords: "a, b" };
    model.watermark = { ...model.watermark, enabled: true, text: "DRAFT" };
    model.pageNumbers = { ...model.pageNumbers, enabled: true, format: "Page {n} of {total}" };
    const { bytes: out } = await exportPdf({ model, sources, assets: new Map() });
    const doc = await PDFDocument.load(out);
    expect(doc.getTitle()).toBe("Quarterly ไทย");
    expect(doc.getAuthor()).toBe("Tester");
    expect((await pageText(out, 1)).text).toContain("Page 2 of 2");
    expect((await pageText(out, 0)).text).toContain("DRAFT");
  });

  it("refuses encrypted sources with a clear message", async () => {
    const plain = await makeSamplePdf();
    const { model, sources } = await modelFor(plain);
    const { bytes: enc } = await exportPdf({ model, sources, assets: new Map(), password: { user: "pw" } });
    const m2 = createEmptyModel();
    m2.pages = [{ id: "p", source: { sourceId: "e", index: 0 }, width: 600, height: 800, baseRotation: 0, rotation: 0 }];
    await expect(exportPdf({ model: m2, sources: new Map([["e", enc]]), assets: new Map() })).rejects.toThrow(/encrypted/i);
  });
});

describe("password protection (AES-256)", () => {
  it("produces a file PDF.js opens only with the password", async () => {
    const bytes = await makeSamplePdf({ pages: [{ text: "Confidential content" }] });
    const { model, sources } = await modelFor(bytes);
    model.metadata.title = "Secret title";
    model.objects[model.pages[0].id] = [textObj(model.pages[0].id, "ข้อความลับ", 300, 300, { fontFamily: "sarabun" })];
    const { bytes: out } = await exportPdf({ model, sources, assets: new Map(), password: { user: "user-pw", owner: "owner-pw" } });

    await expect(openWithPdfJs(out)).rejects.toMatchObject({ name: "PasswordException" });
    await expect(openWithPdfJs(out, "wrong")).rejects.toMatchObject({ name: "PasswordException" });

    const t = await pageText(out, 0, "user-pw");
    expect(t.text).toContain("Confidential content");
    expect(t.text).toContain("ข้อความลับ");
    const owner = await pageText(out, 0, "owner-pw");
    expect(owner.text).toContain("Confidential content");

    const doc = await openWithPdfJs(out, "user-pw");
    const meta = await doc.getMetadata();
    expect((meta.info as { Title?: string }).Title).toBe("Secret title");
    await doc.loadingTask.destroy();

    // Nothing readable in the raw bytes.
    expect(Buffer.from(out).toString("latin1")).not.toContain("Secret title");
  });
});

describe("document tools", () => {
  it("merges PDFs in order", async () => {
    const a = await makeSamplePdf({ pages: [{ text: "A1" }, { text: "A2" }] });
    const b = await makeSamplePdf({ pages: [{ text: "B1" }] });
    const out = await mergePdfs([
      { name: "a.pdf", bytes: a },
      { name: "b.pdf", bytes: b },
    ]);
    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(3);
    expect((await pageText(out, 2)).text).toContain("B1");
  });

  it("splits PDFs by ranges", async () => {
    const a = await makeSamplePdf({ pages: [{ text: "P1" }, { text: "P2" }, { text: "P3" }] });
    const parts = await splitPdf({ name: "a.pdf", bytes: a }, [[0], [1, 2]]);
    expect(parts).toHaveLength(2);
    expect((await PDFDocument.load(parts[1])).getPageCount()).toBe(2);
    expect((await pageText(parts[1], 1)).text).toContain("P3");
  });

  it("compresses losslessly without changing content", async () => {
    const a = await makeSamplePdf({ pages: [{ text: "Compress me" }] });
    const { bytes, report } = await compressPdf({ name: "a.pdf", bytes: a }, { deflateUncompressed: true, jpeg: null });
    expect(report.originalSize).toBe(a.length);
    expect((await pageText(bytes, 0)).text).toContain("Compress me");
  });
});
