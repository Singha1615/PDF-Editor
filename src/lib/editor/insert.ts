"use client";
import { useEditor } from "@/stores/editor";
import { makeObject } from "@/lib/pdf/model";
import { totalRotation, uprightObjectRotation } from "@/lib/pdf/coordinates";
import { detectImageType, validateImageFile } from "@/lib/pdf/validate";
import type { ImageObject } from "@/types/editor";
import { t } from "@/lib/i18n";

export async function imageSize(bytes: Uint8Array, mime: string): Promise<{ width: number; height: number }> {
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
  const size = { width: bmp.width, height: bmp.height };
  bmp.close();
  return size;
}

/** Convert any browser-decodable image (WebP, GIF, …) to PNG so pdf-lib can embed it. */
export async function toPng(blob: Blob): Promise<Uint8Array> {
  const bmp = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  canvas.getContext("2d")!.drawImage(bmp, 0, 0);
  bmp.close();
  const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
  canvas.width = canvas.height = 0;
  if (!out) throw new Error(t("err.imageConvert"));
  return new Uint8Array(await out.arrayBuffer());
}

export async function readImageFile(file: File): Promise<{ bytes: Uint8Array; mime: "image/png" | "image/jpeg" }> {
  const v = validateImageFile(file);
  if (!v.ok) throw new Error(v.error);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = detectImageType(bytes);
  if (mime) return { bytes, mime };
  try {
    return { bytes: await toPng(file), mime: "image/png" };
  } catch {
    throw new Error(t("err.imageUnsupported", { name: file.name }));
  }
}

/** Add an image (or signature) to the centre of the current page, upright as displayed. */
export async function insertImage(
  bytes: Uint8Array,
  mime: "image/png" | "image/jpeg",
  opts: { isSignature?: boolean; maxWidthPt?: number } = {},
) {
  const s = useEditor.getState();
  const model = s.history.present;
  const page = model.pages.find((p) => p.id === s.currentPageId) ?? model.pages[0];
  if (!page) throw new Error(t("err.openFirst"));
  const natural = await imageSize(bytes, mime);
  const assetId = await s.addImageAsset(bytes, mime);
  const rot = totalRotation(page);
  const swap = rot % 180 !== 0;
  const viewW = swap ? page.height : page.width;
  const viewH = swap ? page.width : page.height;
  // Images are placed at 72 dpi by default, capped to fit the page.
  const maxW = opts.maxWidthPt ?? viewW * 0.6;
  const maxH = viewH * 0.6;
  const k = Math.min(1, maxW / natural.width, maxH / natural.height);
  const width = natural.width * k;
  const height = natural.height * k;
  const obj = makeObject("image", page.id, { x: page.width / 2, y: page.height / 2, width, height, rotation: uprightObjectRotation(rot) }, {
    assetId,
    mime,
    naturalWidth: natural.width,
    naturalHeight: natural.height,
    crop: { left: 0, top: 0, right: 0, bottom: 0 },
    isSignature: !!opts.isSignature,
  } as Partial<ImageObject>);
  s.addObjects([obj], opts.isSignature ? t("hist.addSignature") : t("hist.addImage"));
  s.setTool("select");
}

/** Crop transparent (or near-white) margins of a canvas and return PNG bytes. */
export async function trimCanvasToPng(canvas: HTMLCanvasElement, pad = 6): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const ctx = canvas.getContext("2d")!;
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  let minX = width,
    minY = height,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) throw new Error(t("sig.empty"));
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(width - 1, maxX + pad);
  maxY = Math.min(height - 1, maxY + pad);
  const out = document.createElement("canvas");
  out.width = maxX - minX + 1;
  out.height = maxY - minY + 1;
  out.getContext("2d")!.drawImage(canvas, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
  const blob = await new Promise<Blob | null>((r) => out.toBlob(r, "image/png"));
  const result = { bytes: new Uint8Array(await blob!.arrayBuffer()), width: out.width, height: out.height };
  out.width = out.height = 0;
  return result;
}

/** Make near-white pixels transparent (for photographed/scanned signatures). */
export async function removeWhiteBackground(bytes: Uint8Array, mime: string, threshold = 235): Promise<Uint8Array> {
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
  const canvas = document.createElement("canvas");
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (lum >= threshold) d[i + 3] = 0;
    else if (lum > threshold - 40) d[i + 3] = Math.min(d[i + 3], Math.round(((threshold - lum) / 40) * 255));
  }
  ctx.putImageData(img, 0, 0);
  const { bytes: out } = await trimCanvasToPng(canvas, 2);
  canvas.width = canvas.height = 0;
  return out;
}
