/**
 * Shape geometry shared by the on-screen renderer (Fabric.js) and the PDF exporter,
 * so both draw exactly the same outlines. All paths are in an object's local frame:
 * origin at the center, y DOWN (SVG convention), unrotated.
 */
import type { InkObject, TextObject } from "@/types/editor";
import { TEXT_METRICS } from "@/lib/pdf/fonts";

export function arrowHeadSize(strokeWidth: number): { length: number; halfWidth: number } {
  const length = Math.max(8, strokeWidth * 4);
  return { length, halfWidth: length * 0.5 };
}

/** Shaft path and filled head path for an arrow pointing to +x. */
export function arrowPaths(width: number, strokeWidth: number): { shaft: string; head: string } {
  const { length, halfWidth } = arrowHeadSize(strokeWidth);
  const half = width / 2;
  const headLen = Math.min(length, width * 0.6);
  const hw = Math.min(halfWidth, Math.max(headLen * 0.5, strokeWidth));
  const tipX = half;
  const baseX = half - headLen;
  return {
    shaft: `M ${-half} 0 L ${baseX + 0.01} 0`,
    head: `M ${tipX} 0 L ${baseX} ${-hw} L ${baseX} ${hw} Z`,
  };
}

export function linePath(width: number): string {
  return `M ${-width / 2} 0 L ${width / 2} 0`;
}

export function inkPath(obj: Pick<InkObject, "points" | "width" | "height">): string {
  const pts = obj.points;
  if (!pts.length) return "";
  const parts = pts.map(([px, py], i) => `${i === 0 ? "M" : "L"} ${round(px * obj.width)} ${round(py * obj.height)}`);
  if (pts.length === 1) parts.push(`L ${round(pts[0][0] * obj.width + 0.01)} ${round(pts[0][1] * obj.height)}`);
  return parts.join(" ");
}

function round(v: number) {
  return Math.round(v * 100) / 100;
}

/** Normalise absolute page-space points into an ink object's box. */
export function normalizeInk(points: { x: number; y: number }[], strokeWidth: number) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const width = Math.max(maxX - minX, 1);
  const height = Math.max(maxY - minY, 1);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const norm = points.map((p) => [(p.x - cx) / width, (p.y - cy) / height] as [number, number]);
  return { x: cx, y: cy, width, height, points: norm, pad: strokeWidth };
}

/** Simplify a polyline (Ramer–Douglas–Peucker) to keep stored ink small. */
export function simplifyPoints(points: { x: number; y: number }[], tolerance = 0.6) {
  if (points.length < 3) return points;
  const sq = tolerance * tolerance;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let maxD = 0,
      idx = -1;
    const a = points[s],
      b = points[e];
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const len = dx * dx + dy * dy;
    for (let i = s + 1; i < e; i++) {
      const p = points[i];
      let t = len ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len : 0;
      t = Math.max(0, Math.min(1, t));
      const ex = a.x + t * dx - p.x,
        ey = a.y + t * dy - p.y;
      const d = ex * ex + ey * ey;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > sq && idx > 0) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/**
 * Text layout identical to Fabric.js (v7) `Text` rendering for unstyled text, used by the
 * exporter. Returns baselines in the local frame with y DOWN from the box top.
 */
export function textLayout(
  obj: Pick<TextObject, "text" | "fontSize" | "lineHeight" | "align">,
  measure: (line: string) => number,
) {
  const lines = obj.text.split(/\r\n|\r|\n/);
  const F = obj.fontSize;
  const lineImpl = F * TEXT_METRICS.fontSizeMult;
  const lineFull = lineImpl * obj.lineHeight;
  const height = (lines.length - 1) * lineFull + lineImpl;
  const widths = lines.map((l) => measure(l));
  const boxWidth = Math.max(...widths, 1);
  return {
    height,
    width: boxWidth,
    lines: lines.map((text, i) => {
      const w = widths[i];
      const offset = obj.align === "center" ? (boxWidth - w) / 2 : obj.align === "right" ? boxWidth - w : 0;
      return {
        text,
        width: w,
        x: offset,
        baseline: i * lineFull + lineImpl * (1 - TEXT_METRICS.fontSizeFraction),
      };
    }),
  };
}
