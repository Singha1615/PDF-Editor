/**
 * Coordinate conversions between the three spaces the editor uses:
 *
 *  - Page space: unrotated crop box, points, origin top-left, y down (the model).
 *  - View space: CSS pixels of the rendered page at a zoom `scale` and display
 *    rotation (what the user sees; also the Fabric.js viewport).
 *  - PDF user space: points, origin bottom-left of the media box, y up (export).
 *
 * The view mapping matches PDF.js `page.getViewport({ scale, rotation })`, which is
 * verified in tests/coordinates.test.ts against a real PDF.js viewport.
 */
import type { DocPage, Rotation } from "@/types/editor";

export interface Point {
  x: number;
  y: number;
}

/** Affine matrix [a, b, c, d, e, f]: x' = a*x + c*y + e, y' = b*x + d*y + f. */
export type Matrix = [number, number, number, number, number, number];

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function normalizeRotation(deg: number): Rotation {
  const r = ((Math.round(deg / 90) * 90) % 360 + 360) % 360;
  return r as Rotation;
}

export function totalRotation(page: Pick<DocPage, "baseRotation" | "rotation">): Rotation {
  return normalizeRotation(page.baseRotation + page.rotation);
}

/** Size of the page on screen in CSS pixels. */
export function viewSize(
  page: Pick<DocPage, "width" | "height">,
  scale: number,
  rotation: Rotation,
): { width: number; height: number } {
  const swap = rotation === 90 || rotation === 270;
  return {
    width: (swap ? page.height : page.width) * scale,
    height: (swap ? page.width : page.height) * scale,
  };
}

/** Matrix that maps page space to view space. Used as the Fabric viewportTransform. */
export function pageToViewMatrix(
  page: Pick<DocPage, "width" | "height">,
  scale: number,
  rotation: Rotation,
): Matrix {
  const s = scale;
  const { width: W, height: H } = page;
  switch (rotation) {
    case 0:
      return [s, 0, 0, s, 0, 0];
    case 90:
      // (x, y) -> (H - y, x)
      return [0, s, -s, 0, H * s, 0];
    case 180:
      // (x, y) -> (W - x, H - y)
      return [-s, 0, 0, -s, W * s, H * s];
    case 270:
      // (x, y) -> (y, W - x)
      return [0, -s, s, 0, 0, W * s];
  }
}

export function applyMatrix(m: Matrix, p: Point): Point {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

export function invertMatrix(m: Matrix): Matrix {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) throw new Error("Matrix is not invertible");
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export function multiplyMatrix(m1: Matrix, m2: Matrix): Matrix {
  // Returns m1 * m2 (apply m2 first, then m1).
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

export function pageToView(p: Point, page: Pick<DocPage, "width" | "height">, scale: number, rotation: Rotation): Point {
  return applyMatrix(pageToViewMatrix(page, scale, rotation), p);
}

export function viewToPage(p: Point, page: Pick<DocPage, "width" | "height">, scale: number, rotation: Rotation): Point {
  return applyMatrix(invertMatrix(pageToViewMatrix(page, scale, rotation)), p);
}

/** Page space -> PDF user space, given the page's crop box in user space. */
export function pageToPdf(p: Point, cropBox: Box): Point {
  return { x: cropBox.x + p.x, y: cropBox.y + cropBox.height - p.y };
}

export function pdfToPage(p: Point, cropBox: Box): Point {
  return { x: p.x - cropBox.x, y: cropBox.y + cropBox.height - p.y };
}

/**
 * Matrix for drawing an object in PDF user space. The object's local frame has
 * its origin at the object's center, x to the right and y UP (PDF convention),
 * unrotated. `rotation` is the clockwise page-space rotation in degrees.
 */
export function objectToPdfMatrix(
  obj: { x: number; y: number; rotation: number },
  cropBox: Box,
): Matrix {
  const c = pageToPdf({ x: obj.x, y: obj.y }, cropBox);
  // Clockwise in a y-down space is counter-clockwise negative in y-up space.
  const phi = (-obj.rotation * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  return [cos, sin, -sin, cos, c.x, c.y];
}

/** Axis-aligned page-space bounds of a (possibly rotated) object. */
export function objectBounds(obj: { x: number; y: number; width: number; height: number; rotation: number }): Box {
  const rad = (obj.rotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const w = obj.width * cos + obj.height * sin;
  const h = obj.width * sin + obj.height * cos;
  return { x: obj.x - w / 2, y: obj.y - h / 2, width: w, height: h };
}

/**
 * Convert a PDF.js text item (transform in PDF user space) to a page-space box.
 * `view` is PDF.js `page.view` ([x1, y1, x2, y2] crop box in user space).
 */
export function textItemToPageBox(
  item: { transform: number[]; width: number; height: number },
  view: number[],
): Box {
  const cropBox: Box = { x: view[0], y: view[1], width: view[2] - view[0], height: view[3] - view[1] };
  const [a, b, , , e, f] = item.transform;
  const fontHeight = Math.hypot(a, b) || item.height || 1;
  const baseline = pdfToPage({ x: e, y: f }, cropBox);
  // Boxes are approximated for horizontal text; ascent ~ 0.8 em and descent ~ 0.2 em.
  return {
    x: baseline.x,
    y: baseline.y - fontHeight * 0.8,
    width: item.width,
    height: fontHeight,
  };
}

/** Upright rotation for an object created in view space on a rotated page. */
export function uprightObjectRotation(displayRotation: Rotation): number {
  return (360 - displayRotation) % 360;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}
