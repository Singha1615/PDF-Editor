"use client";
import type { PDFPageProxy } from "pdfjs-dist";
import type { DocPage, Rotation } from "@/types/editor";
import { registry } from "./registry";
import type { Box } from "./coordinates";

/** Hard cap on canvas pixels to protect memory on huge pages / high zoom. */
export const MAX_CANVAS_PIXELS = 16_000_000;

export async function getPdfPage(page: DocPage): Promise<PDFPageProxy | null> {
  if (!page.source) return null;
  const doc = registry.getDoc(page.source.sourceId);
  if (!doc) return null;
  return doc.getPage(page.source.index + 1);
}

export interface RenderHandle {
  promise: Promise<void>;
  cancel: () => void;
}

/**
 * Render a page into a canvas at `scale` (CSS px per point) with the given display rotation.
 * The backing store uses devicePixelRatio for sharp output, capped by MAX_CANVAS_PIXELS.
 */
export function renderPageInto(
  pdfPage: PDFPageProxy | null,
  page: DocPage,
  canvas: HTMLCanvasElement,
  scale: number,
  rotation: Rotation,
  dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
): RenderHandle {
  const swap = rotation % 180 !== 0;
  const cssW = (swap ? page.height : page.width) * scale;
  const cssH = (swap ? page.width : page.height) * scale;
  let ratio = dpr;
  if (cssW * cssH * ratio * ratio > MAX_CANVAS_PIXELS) ratio = Math.sqrt(MAX_CANVAS_PIXELS / (cssW * cssH));
  canvas.width = Math.max(1, Math.floor(cssW * ratio));
  canvas.height = Math.max(1, Math.floor(cssH * ratio));
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;

  if (!pdfPage) {
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return { promise: Promise.resolve(), cancel: () => {} };
  }
  const viewport = pdfPage.getViewport({ scale: scale * ratio, rotation });
  const task = pdfPage.render({ canvas, viewport, background: "#ffffff" });
  return {
    promise: task.promise.catch((e: { name?: string }) => {
      if (e?.name !== "RenderingCancelledException") throw e;
    }),
    cancel: () => task.cancel(),
  };
}

/** Render to an offscreen canvas (thumbnails, OCR, redaction). Caller must release it. */
export async function renderPageToCanvas(page: DocPage, scale: number, rotation: Rotation): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  const pdfPage = await getPdfPage(page);
  await renderPageInto(pdfPage, page, canvas, scale, rotation, 1).promise;
  return canvas;
}

export function releaseCanvas(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  canvas.height = 0;
}

export function canvasToBytes(canvas: HTMLCanvasElement, mime: "image/png" | "image/jpeg", quality = 0.9): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) return reject(new Error("Could not encode the rendered page."));
        blob.arrayBuffer().then((b) => resolve(new Uint8Array(b)), reject);
      },
      mime,
      quality,
    );
  });
}

/**
 * Rasterise a page with redaction boxes burnt in (unrotated, ~200 DPI). The exported
 * page is replaced with this image, so the covered content no longer exists in the file.
 */
export async function rasterizeForRedaction(page: DocPage, boxes: (Box & { fill: string })[]): Promise<{ bytes: Uint8Array; mime: "image/jpeg" }> {
  let scale = 200 / 72;
  const maxDim = 7000;
  scale = Math.min(scale, maxDim / Math.max(page.width, page.height));
  const canvas = await renderPageToCanvas(page, scale, 0);
  try {
    const ctx = canvas.getContext("2d")!;
    const sx = canvas.width / page.width;
    const sy = canvas.height / page.height;
    for (const b of boxes) {
      ctx.fillStyle = b.fill;
      // Grow by one device pixel so anti-aliased glyph edges are covered too.
      ctx.fillRect(Math.floor(b.x * sx) - 1, Math.floor(b.y * sy) - 1, Math.ceil(b.width * sx) + 2, Math.ceil(b.height * sy) + 2);
    }
    return { bytes: await canvasToBytes(canvas, "image/jpeg", 0.92), mime: "image/jpeg" };
  } finally {
    releaseCanvas(canvas);
  }
}

export async function renderThumbnailBlob(page: DocPage, rotation: Rotation, width = 240): Promise<Blob | undefined> {
  const swap = rotation % 180 !== 0;
  const scale = width / (swap ? page.height : page.width);
  const canvas = await renderPageToCanvas(page, scale, rotation);
  try {
    return await new Promise<Blob | undefined>((r) => canvas.toBlob((b) => r(b ?? undefined), "image/jpeg", 0.8));
  } finally {
    releaseCanvas(canvas);
  }
}
