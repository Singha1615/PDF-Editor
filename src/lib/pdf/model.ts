/** Pure functions that create and transform the document model. */
import type {
  DocModel,
  DocPage,
  EditObject,
  ObjectType,
  Rotation,
  TextObject,
  ShapeObject,
  LineObject,
  CommentObject,
  FormFieldObject,
} from "@/types/editor";
import { normalizeRotation } from "./coordinates";
import { uid } from "@/utils/misc";
import { t } from "@/lib/i18n";

export function createEmptyModel(): DocModel {
  return {
    pages: [],
    objects: {},
    watermark: { enabled: false, text: "CONFIDENTIAL", fontSize: 60, color: "#d32f2f", opacity: 0.2, rotation: 45 },
    pageNumbers: { enabled: false, format: "{n} / {total}", position: "bottom-center", fontSize: 10, color: "#333333", startAt: 1 },
    metadata: { title: "", author: "", subject: "", keywords: "" },
    formValues: {},
    ocrLayerPages: [],
  };
}

export const DEFAULT_TEXT: Omit<TextObject, "id" | "pageId" | "x" | "y" | "width" | "height" | "rotation"> = {
  type: "text",
  text: "Text",
  fontFamily: "sarabun",
  fontSize: 14,
  color: "#111111",
  bold: false,
  italic: false,
  underline: false,
  align: "left",
  lineHeight: 1.16,
  opacity: 1,
};

/** Build a new object of the given type with sensible defaults. */
export function makeObject(
  type: ObjectType,
  pageId: string,
  box: { x: number; y: number; width: number; height: number; rotation?: number },
  extra: Partial<EditObject> = {},
): EditObject {
  const base = {
    id: uid("obj"),
    pageId,
    x: box.x,
    y: box.y,
    width: Math.max(1, box.width),
    height: Math.max(1, box.height),
    rotation: box.rotation ?? 0,
    opacity: 1,
  };
  switch (type) {
    case "text":
      return { ...base, ...DEFAULT_TEXT, ...extra, type } as TextObject;
    case "rect":
    case "ellipse":
      return { ...base, type, stroke: "#1f6feb", strokeWidth: 2, fill: null, ...extra } as ShapeObject;
    case "highlight":
      return { ...base, type, stroke: null, strokeWidth: 0, fill: "#ffeb3b", opacity: 0.45, ...extra } as ShapeObject;
    case "redact":
      return { ...base, type, stroke: null, strokeWidth: 0, fill: "#000000", ...extra } as ShapeObject;
    case "line":
    case "arrow":
      return { ...base, type, stroke: "#d32f2f", strokeWidth: 2, ...extra } as LineObject;
    case "comment":
      return { ...base, type, width: 20, height: 20, text: "", author: "", color: "#f9a825", ...extra } as CommentObject;
    case "formText":
      return { ...base, type, name: "text_field", value: "", ...extra } as FormFieldObject;
    case "formCheckbox":
      return { ...base, type, name: "checkbox", value: false, ...extra } as FormFieldObject;
    default:
      return { ...base, type, ...extra } as EditObject;
  }
}

export function findObject(model: DocModel, id: string): EditObject | undefined {
  for (const list of Object.values(model.objects)) {
    const o = list.find((x) => x.id === id);
    if (o) return o;
  }
  return undefined;
}

export function addObjects(model: DocModel, objs: EditObject[]): DocModel {
  const objects = { ...model.objects };
  for (const o of objs) objects[o.pageId] = [...(objects[o.pageId] ?? []), o];
  return { ...model, objects };
}

export function updateObjects(model: DocModel, patches: { id: string; patch: Partial<EditObject> }[]): DocModel {
  const byId = new Map(patches.map((p) => [p.id, p.patch]));
  const objects: DocModel["objects"] = {};
  let changed = false;
  for (const [pageId, list] of Object.entries(model.objects)) {
    let listChanged = false;
    const next = list.map((o) => {
      const patch = byId.get(o.id);
      if (!patch) return o;
      listChanged = true;
      return { ...o, ...patch, id: o.id, type: o.type, pageId: o.pageId } as EditObject;
    });
    objects[pageId] = listChanged ? next : list;
    changed ||= listChanged;
  }
  return changed ? { ...model, objects } : model;
}

export function removeObjects(model: DocModel, ids: string[]): DocModel {
  const set = new Set(ids);
  const objects: DocModel["objects"] = {};
  for (const [pageId, list] of Object.entries(model.objects)) {
    objects[pageId] = list.some((o) => set.has(o.id)) ? list.filter((o) => !set.has(o.id)) : list;
  }
  return { ...model, objects };
}

export type LayerMove = "front" | "back" | "forward" | "backward";

export function reorderObject(model: DocModel, id: string, move: LayerMove): DocModel {
  const obj = findObject(model, id);
  if (!obj) return model;
  const list = [...(model.objects[obj.pageId] ?? [])];
  const i = list.findIndex((o) => o.id === id);
  list.splice(i, 1);
  const target =
    move === "front" ? list.length : move === "back" ? 0 : move === "forward" ? Math.min(list.length, i + 1) : Math.max(0, i - 1);
  list.splice(target, 0, obj);
  return { ...model, objects: { ...model.objects, [obj.pageId]: list } };
}

export function duplicateObjects(model: DocModel, ids: string[], offset = 12): { model: DocModel; newIds: string[] } {
  const copies: EditObject[] = [];
  for (const id of ids) {
    const o = findObject(model, id);
    if (!o) continue;
    copies.push({ ...structuredClone(o), id: uid("obj"), x: o.x + offset, y: o.y + offset });
  }
  return { model: addObjects(model, copies), newIds: copies.map((c) => c.id) };
}

/* ---------- Page operations ---------- */

export function insertBlankPage(model: DocModel, index: number, size: { width: number; height: number }): DocModel {
  const page: DocPage = { id: uid("pg"), source: null, width: size.width, height: size.height, baseRotation: 0, rotation: 0 };
  const pages = [...model.pages];
  pages.splice(Math.max(0, Math.min(index, pages.length)), 0, page);
  return { ...model, pages };
}

export function insertPages(model: DocModel, index: number, newPages: DocPage[]): DocModel {
  const pages = [...model.pages];
  pages.splice(Math.max(0, Math.min(index, pages.length)), 0, ...newPages);
  return { ...model, pages };
}

export function deletePages(model: DocModel, pageIds: string[]): DocModel {
  const set = new Set(pageIds);
  const pages = model.pages.filter((p) => !set.has(p.id));
  if (!pages.length) throw new Error(t("err.keepOnePage"));
  const objects = { ...model.objects };
  for (const id of pageIds) delete objects[id];
  return {
    ...model,
    pages,
    objects,
    ocrLayerPages: model.ocrLayerPages.filter((id) => !set.has(id)),
  };
}

export function duplicatePages(model: DocModel, pageIds: string[]): { model: DocModel; newIds: string[] } {
  const pages = [...model.pages];
  const objects = { ...model.objects };
  const newIds: string[] = [];
  // Insert each copy right after its original, processing from the end to keep indices valid.
  const targets = pageIds
    .map((id) => pages.findIndex((p) => p.id === id))
    .filter((i) => i >= 0)
    .sort((a, b) => b - a);
  for (const i of targets) {
    const orig = pages[i];
    const copy: DocPage = { ...orig, id: uid("pg") };
    pages.splice(i + 1, 0, copy);
    objects[copy.id] = (model.objects[orig.id] ?? []).map((o) => ({ ...structuredClone(o), id: uid("obj"), pageId: copy.id }));
    newIds.push(copy.id);
  }
  return { model: { ...model, pages, objects }, newIds };
}

export function rotatePages(model: DocModel, pageIds: string[], delta: number): DocModel {
  const set = new Set(pageIds);
  return {
    ...model,
    pages: model.pages.map((p) =>
      set.has(p.id) ? { ...p, rotation: normalizeRotation(p.rotation + delta) as Rotation } : p,
    ),
  };
}

export function movePage(model: DocModel, from: number, to: number): DocModel {
  if (from === to || from < 0 || to < 0 || from >= model.pages.length || to >= model.pages.length) return model;
  const pages = [...model.pages];
  const [p] = pages.splice(from, 1);
  pages.splice(to, 0, p);
  return { ...model, pages };
}

export function objectCount(model: DocModel): number {
  return Object.values(model.objects).reduce((s, l) => s + l.length, 0);
}
