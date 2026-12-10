import { describe, expect, it } from "vitest";
import {
  applyMatrix,
  invertMatrix,
  objectToPdfMatrix,
  pageToPdf,
  pageToView,
  pageToViewMatrix,
  pdfToPage,
  viewSize,
  viewToPage,
  normalizeRotation,
  totalRotation,
  uprightObjectRotation,
  objectBounds,
} from "@/lib/pdf/coordinates";
import type { Rotation } from "@/types/editor";
import { makeSamplePdf, openWithPdfJs } from "./helpers";

const ROTATIONS: Rotation[] = [0, 90, 180, 270];
const SCALES = [0.5, 1, 1.75, 3];

describe("coordinate conversions", () => {
  it("normalises rotations", () => {
    expect(normalizeRotation(-90)).toBe(270);
    expect(normalizeRotation(450)).toBe(90);
    expect(totalRotation({ baseRotation: 270, rotation: 180 })).toBe(90);
  });

  it("round-trips page <-> view at every zoom and rotation", () => {
    const page = { width: 612, height: 792 };
    for (const r of ROTATIONS) {
      for (const s of SCALES) {
        for (const p of [{ x: 0, y: 0 }, { x: 100, y: 250 }, { x: 612, y: 792 }]) {
          const v = pageToView(p, page, s, r);
          const back = viewToPage(v, page, s, r);
          expect(back.x).toBeCloseTo(p.x, 9);
          expect(back.y).toBeCloseTo(p.y, 9);
        }
      }
    }
  });

  it("keeps page corners inside the rotated view", () => {
    const page = { width: 400, height: 300 };
    for (const r of ROTATIONS) {
      const size = viewSize(page, 2, r);
      const corners = [
        { x: 0, y: 0 },
        { x: 400, y: 0 },
        { x: 0, y: 300 },
        { x: 400, y: 300 },
      ].map((c) => pageToView(c, page, 2, r));
      for (const c of corners) {
        expect(c.x).toBeGreaterThanOrEqual(-1e-9);
        expect(c.y).toBeGreaterThanOrEqual(-1e-9);
        expect(c.x).toBeLessThanOrEqual(size.width + 1e-9);
        expect(c.y).toBeLessThanOrEqual(size.height + 1e-9);
      }
    }
  });

  it("matches PDF.js viewports exactly (including an offset crop box)", async () => {
    const bytes = await makeSamplePdf({ pages: [{ text: "x", size: [600, 800], cropBox: [50, 40, 500, 700] }] });
    const doc = await openWithPdfJs(bytes);
    const pdfPage = await doc.getPage(1);
    const [x1, y1, x2, y2] = pdfPage.view;
    const cropBox = { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
    const page = { width: cropBox.width, height: cropBox.height };
    for (const r of ROTATIONS) {
      for (const s of SCALES) {
        const vp = pdfPage.getViewport({ scale: s, rotation: r });
        const size = viewSize(page, s, r);
        expect(vp.width).toBeCloseTo(size.width, 6);
        expect(vp.height).toBeCloseTo(size.height, 6);
        for (const pdfPt of [
          { x: 60, y: 50 },
          { x: 300, y: 400 },
          { x: 499, y: 699 },
        ]) {
          const [ex, ey] = vp.convertToViewportPoint(pdfPt.x, pdfPt.y);
          const ours = pageToView(pdfToPage(pdfPt, cropBox), page, s, r);
          expect(ours.x).toBeCloseTo(ex, 6);
          expect(ours.y).toBeCloseTo(ey, 6);
        }
      }
    }
    await doc.loadingTask.destroy();
  });

  it("converts page space to PDF user space and back", () => {
    const box = { x: 10, y: 20, width: 300, height: 400 };
    const p = { x: 25, y: 30 };
    const pdf = pageToPdf(p, box);
    expect(pdf).toEqual({ x: 35, y: 390 });
    expect(pdfToPage(pdf, box)).toEqual(p);
  });

  it("places object local frames correctly in PDF space", () => {
    const box = { x: 0, y: 0, width: 600, height: 800 };
    const m = objectToPdfMatrix({ x: 100, y: 200, rotation: 90 }, box);
    // Local origin -> object center in PDF space.
    expect(applyMatrix(m, { x: 0, y: 0 })).toEqual({ x: 100, y: 600 });
    // Local +x (right) rotated 90° clockwise on screen points down the page = -y in PDF space.
    const px = applyMatrix(m, { x: 10, y: 0 });
    expect(px.x).toBeCloseTo(100, 9);
    expect(px.y).toBeCloseTo(590, 9);
  });

  it("inverts matrices", () => {
    const m = pageToViewMatrix({ width: 300, height: 500 }, 1.5, 90);
    const inv = invertMatrix(m);
    const p = applyMatrix(inv, applyMatrix(m, { x: 12, y: 34 }));
    expect(p.x).toBeCloseTo(12, 9);
    expect(p.y).toBeCloseTo(34, 9);
  });

  it("creates upright objects on rotated pages", () => {
    expect(uprightObjectRotation(0)).toBe(0);
    expect(uprightObjectRotation(90)).toBe(270);
    expect(uprightObjectRotation(270)).toBe(90);
  });

  it("computes rotated bounds", () => {
    const b = objectBounds({ x: 50, y: 50, width: 40, height: 20, rotation: 90 });
    expect(b.width).toBeCloseTo(20, 9);
    expect(b.height).toBeCloseTo(40, 9);
  });
});
