/** Layout for page-level decorations (page numbers, watermark) shared by preview and export. */
import type { DocPage, PageNumberSettings, Rotation } from "@/types/editor";
import { totalRotation, viewSize, viewToPage, uprightObjectRotation } from "./coordinates";

export const PAGE_NUMBER_MARGIN = 24;

export function formatPageNumber(settings: PageNumberSettings, index: number, total: number): string {
  const n = settings.startAt + index;
  const last = settings.startAt + total - 1;
  return settings.format.replace(/\{n\}/g, String(n)).replace(/\{total\}/g, String(last));
}

/**
 * Center point of a page-number label in VIEW space (scale 1, upright as displayed),
 * plus the equivalent page-space center and rotation for export.
 */
export function pageNumberPlacement(
  page: Pick<DocPage, "width" | "height" | "baseRotation" | "rotation">,
  settings: PageNumberSettings,
  textWidth: number,
) {
  const rot: Rotation = totalRotation(page);
  const { width: vw, height: vh } = viewSize(page, 1, rot);
  const m = PAGE_NUMBER_MARGIN;
  const [vert, horiz] = settings.position.split("-") as ["top" | "bottom", "left" | "center" | "right"];
  const cx = horiz === "left" ? m + textWidth / 2 : horiz === "right" ? vw - m - textWidth / 2 : vw / 2;
  const cy = vert === "top" ? m : vh - m;
  const pageCenter = viewToPage({ x: cx, y: cy }, page, 1, rot);
  return { view: { x: cx, y: cy }, page: pageCenter, rotation: uprightObjectRotation(rot) };
}

/** Page-space placement of a diagonal watermark (rotation is counter-clockwise as seen). */
export function watermarkPlacement(page: Pick<DocPage, "width" | "height" | "baseRotation" | "rotation">, ccwDegrees: number) {
  const rot = totalRotation(page);
  return {
    page: { x: page.width / 2, y: page.height / 2 },
    rotation: (uprightObjectRotation(rot) - ccwDegrees + 360) % 360,
  };
}
