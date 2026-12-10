"use client";
/**
 * Mapping between model objects (page space, points) and Fabric.js objects.
 *
 * The Fabric canvas for a page uses a viewportTransform equal to the page->view matrix
 * (zoom + display rotation), so Fabric "scene" coordinates ARE page-space points. Every
 * object uses a centre origin at (x, y) with angle = rotation. After the user transforms
 * an object we read its full transform matrix back (which also works inside multi-select
 * groups) and convert the scale into new model dimensions; the object is then re-synced
 * to scale 1, so the model stays the single source of truth.
 */
import { FabricImage, FabricObject, FabricText, Group, IText, Path, Rect, Ellipse, util, type TMat2D } from "fabric";
import type { EditObject, ImageObject, TextObject, ShapeObject, LineObject, InkObject, CommentObject, FormFieldObject } from "@/types/editor";
import { fontInfo } from "@/lib/pdf/fonts";
import { arrowPaths, inkPath, linePath } from "./geometry";
import { registry } from "@/lib/pdf/registry";

let defaultsApplied = false;
export function applyFabricDefaults(accent = "#2459d6") {
  if (defaultsApplied) return;
  defaultsApplied = true;
  Object.assign(FabricObject.ownDefaults, {
    transparentCorners: false,
    cornerColor: "#ffffff",
    cornerStrokeColor: accent,
    borderColor: accent,
    cornerSize: 9,
    cornerStyle: "rect",
    borderScaleFactor: 1.5,
    lockScalingFlip: true,
    strokeUniform: true,
  });
}

interface Meta {
  id: string;
  key: string;
  baseScaleX: number;
  baseScaleY: number;
}

const meta = new WeakMap<FabricObject, Meta>();

export function getMeta(o: FabricObject): Meta | undefined {
  return meta.get(o);
}

export function objectIdOf(o: FabricObject): string | undefined {
  return meta.get(o)?.id;
}

/** Properties whose change requires rebuilding the Fabric object instead of updating it. */
function structuralKey(o: EditObject): string {
  switch (o.type) {
    case "line":
    case "arrow":
      return `${o.type}|${o.width.toFixed(2)}|${o.strokeWidth}|${o.stroke}`;
    case "ink":
      return `ink|${o.width.toFixed(2)}|${o.height.toFixed(2)}|${o.points.length}|${o.stroke}|${o.strokeWidth}`;
    case "image":
      return `image|${o.assetId}|${o.crop.left}|${o.crop.top}|${o.crop.right}|${o.crop.bottom}`;
    case "comment":
      return `comment|${o.color}`;
    case "formText":
    case "formCheckbox":
      return `${o.type}|${o.width.toFixed(2)}|${o.height.toFixed(2)}|${o.name}`;
    default:
      return o.type;
  }
}

const imageCache = new Map<string, Promise<HTMLImageElement>>();

export function loadAssetImage(assetId: string): Promise<HTMLImageElement> {
  let p = imageCache.get(assetId);
  if (!p) {
    const url = registry.assetUrl(assetId);
    if (!url) return Promise.reject(new Error("Image asset missing"));
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Could not decode image"));
      img.src = url;
    });
    imageCache.set(assetId, p);
  }
  return p;
}

export function clearImageCache() {
  imageCache.clear();
}

function textProps(o: TextObject) {
  return {
    text: o.text,
    fontFamily: fontInfo(o.fontFamily).css,
    fontSize: o.fontSize,
    fill: o.color,
    fontWeight: o.bold ? "bold" : "normal",
    fontStyle: o.italic ? ("italic" as const) : ("normal" as const),
    underline: o.underline,
    textAlign: o.align,
    lineHeight: o.lineHeight,
  };
}

function shapeProps(o: ShapeObject) {
  if (o.type === "redact") {
    return {
      width: o.width,
      height: o.height,
      fill: o.fill && o.fill !== "#000000" ? o.fill : "rgba(0,0,0,0.82)",
      stroke: "#e53935",
      strokeWidth: 1.5,
      strokeDashArray: [5, 3],
    };
  }
  return {
    width: o.width,
    height: o.height,
    fill: o.fill ?? "",
    stroke: o.stroke ?? undefined,
    strokeWidth: o.stroke ? o.strokeWidth : 0,
    globalCompositeOperation: (o.type === "highlight" ? "multiply" : "source-over") as GlobalCompositeOperation,
  };
}

/** Create the Fabric object for a model object (async because images must load). */
export async function createFabricObject(o: EditObject): Promise<FabricObject | null> {
  let fo: FabricObject;
  let baseScaleX = 1;
  let baseScaleY = 1;
  switch (o.type) {
    case "text": {
      fo = new IText(o.text, { ...textProps(o), objectCaching: false, editingBorderColor: "#2459d6", cursorColor: o.color });
      fo.setControlsVisibility({ ml: false, mr: false, mt: false, mb: false });
      break;
    }
    case "rect":
    case "highlight":
    case "redact":
      fo = new Rect(shapeProps(o));
      break;
    case "ellipse":
      fo = new Ellipse({
        rx: o.width / 2,
        ry: o.height / 2,
        fill: o.fill ?? "",
        stroke: o.stroke ?? undefined,
        strokeWidth: o.stroke ? o.strokeWidth : 0,
      });
      break;
    case "line":
    case "arrow": {
      const d = o.type === "arrow" ? (() => { const a = arrowPaths(o.width, o.strokeWidth); return `${a.shaft} ${a.head}`; })() : linePath(o.width);
      fo = new Path(d, {
        stroke: o.stroke,
        strokeWidth: o.strokeWidth,
        fill: o.type === "arrow" ? o.stroke : "",
        strokeLineCap: "round",
        lockScalingY: true,
        padding: 6,
      });
      fo.setControlsVisibility({ tl: false, tr: false, bl: false, br: false, mt: false, mb: false });
      break;
    }
    case "ink": {
      const d = inkPath(o);
      if (!d) return null;
      fo = new Path(d, { stroke: o.stroke, strokeWidth: o.strokeWidth, fill: "", strokeLineCap: "round", strokeLineJoin: "round" });
      break;
    }
    case "image": {
      const img = await loadAssetImage(o.assetId).catch(() => null);
      if (!img) {
        fo = new Rect({ width: o.width, height: o.height, fill: "#fde8e8", stroke: "#c62828", strokeWidth: 1 });
        break;
      }
      const cropX = o.crop.left * img.naturalWidth;
      const cropY = o.crop.top * img.naturalHeight;
      const w = Math.max(1, img.naturalWidth * (1 - o.crop.left - o.crop.right));
      const h = Math.max(1, img.naturalHeight * (1 - o.crop.top - o.crop.bottom));
      baseScaleX = o.width / w;
      baseScaleY = o.height / h;
      fo = new FabricImage(img, { cropX, cropY, width: w, height: h, scaleX: baseScaleX, scaleY: baseScaleY });
      break;
    }
    case "comment": {
      const rect = new Rect({ width: 20, height: 20, rx: 3, ry: 3, fill: o.color, stroke: "#00000033", strokeWidth: 1 });
      const glyph = new Path("M -5 -4 L 5 -4 M -5 0 L 5 0 M -5 4 L 1 4", { stroke: "#ffffff", strokeWidth: 1.6, fill: "" });
      fo = new Group([rect, glyph], { lockScalingX: true, lockScalingY: true, lockRotation: true, hasControls: false, subTargetCheck: false });
      break;
    }
    case "formText":
    case "formCheckbox": {
      const box = new Rect({
        width: o.width,
        height: o.height,
        fill: "rgba(36,89,214,0.08)",
        stroke: "#2459d6",
        strokeWidth: 1,
        strokeDashArray: [4, 2],
      });
      const label = new FabricText(o.type === "formCheckbox" ? "☐" : o.name, {
        fontSize: Math.min(10, o.height * 0.6),
        fill: "#2459d6",
        fontFamily: fontInfo("sarabun").css,
      });
      fo = new Group([box, label], { subTargetCheck: false });
      break;
    }
    default:
      return null;
  }
  meta.set(fo, { id: o.id, key: structuralKey(o), baseScaleX, baseScaleY });
  applyCommon(fo, o, baseScaleX, baseScaleY);
  return fo;
}

function applyCommon(fo: FabricObject, o: EditObject, sx: number, sy: number) {
  fo.set({
    originX: "center",
    originY: "center",
    left: o.x,
    top: o.y,
    angle: o.rotation,
    scaleX: sx,
    scaleY: sy,
    opacity: o.type === "redact" ? 1 : o.opacity,
    lockMovementX: !!o.locked,
    lockMovementY: !!o.locked,
    lockRotation: !!o.locked || o.type === "comment",
    lockScalingX: !!o.locked || o.type === "comment",
    lockScalingY: !!o.locked || o.type === "comment" || o.type === "line" || o.type === "arrow",
    hasControls: !o.locked && o.type !== "comment",
  });
  fo.setCoords();
}

/** Update an existing Fabric object in place. Returns false if it must be recreated. */
export function syncFabricObject(fo: FabricObject, o: EditObject): boolean {
  const m = meta.get(fo);
  if (!m || m.id !== o.id || m.key !== structuralKey(o)) return false;
  switch (o.type) {
    case "text": {
      const t = fo as IText;
      if (!t.isEditing) {
        t.set(textProps(o));
        t.set({ cursorColor: o.color });
        t.initDimensions();
      }
      break;
    }
    case "rect":
    case "highlight":
    case "redact":
      fo.set(shapeProps(o));
      break;
    case "ellipse":
      (fo as Ellipse).set({ rx: o.width / 2, ry: o.height / 2, fill: o.fill ?? "", stroke: o.stroke ?? undefined, strokeWidth: o.stroke ? o.strokeWidth : 0 });
      break;
    case "image":
      m.baseScaleX = o.width / (fo.width || 1);
      m.baseScaleY = o.height / (fo.height || 1);
      break;
    case "comment":
    case "formText":
    case "formCheckbox":
    case "line":
    case "arrow":
    case "ink":
      break;
  }
  applyCommon(fo, o, m.baseScaleX, m.baseScaleY);
  return true;
}

/** Normalise an angle to [0, 360). */
function normAngle(a: number): number {
  const r = ((a % 360) + 360) % 360;
  return Math.abs(r - 360) < 1e-6 ? 0 : Math.round(r * 1000) / 1000;
}

/** Read the user's transform of a Fabric object back into a model patch. */
export function patchFromFabric(fo: FabricObject, prev: EditObject): Partial<EditObject> {
  const m = meta.get(fo);
  const d = util.qrDecompose(fo.calcTransformMatrix() as TMat2D);
  const rx = Math.abs(d.scaleX) / (m?.baseScaleX ?? 1);
  const ry = Math.abs(d.scaleY) / (m?.baseScaleY ?? 1);
  const patch: Partial<EditObject> = {
    x: d.translateX,
    y: d.translateY,
    rotation: normAngle(d.angle),
  };
  if (Math.abs(rx - 1) > 1e-4 || Math.abs(ry - 1) > 1e-4) {
    if (prev.type === "text") {
      (patch as Partial<TextObject>).fontSize = Math.max(1, Math.round(prev.fontSize * ry * 100) / 100);
      patch.width = prev.width * rx;
      patch.height = prev.height * ry;
    } else if (prev.type === "line" || prev.type === "arrow") {
      patch.width = Math.max(2, prev.width * rx);
    } else if (prev.type !== "comment") {
      patch.width = Math.max(1, prev.width * rx);
      patch.height = Math.max(1, prev.height * ry);
    }
  }
  if (prev.type === "text") {
    const t = fo as IText;
    (patch as Partial<TextObject>).text = t.text ?? "";
  }
  return patch;
}

/** Measured size of a text object at its current font settings (page units). */
export function measuredTextSize(fo: FabricObject): { width: number; height: number } {
  return { width: fo.width ?? 0, height: fo.height ?? 0 };
}

export type { ImageObject, LineObject, InkObject, CommentObject, FormFieldObject };
