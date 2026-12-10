"use client";
import { create } from "zustand";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type {
  DocModel,
  DocPage,
  EditObject,
  FormFieldValue,
  MetadataSettings,
  OcrPageResult,
  PageNumberSettings,
  Tool,
  WatermarkSettings,
  TextObject,
} from "@/types/editor";
import { createHistory, pushHistory, undo as undoH, redo as redoH, type History } from "@/lib/history/history";
import * as M from "@/lib/pdf/model";
import { normalizeRotation, totalRotation } from "@/lib/pdf/coordinates";
import { registry } from "@/lib/pdf/registry";
import { openPdf, isPdfEncrypted, PdfPasswordError } from "@/lib/pdf/pdfjs";
import { validatePdfBytes, validatePdfFile, readFileBytes } from "@/lib/pdf/validate";
import * as store from "@/lib/storage/projects";
import { debounce, errorMessage, uid, stripPdfExtension } from "@/utils/misc";
import { renderThumbnailBlob } from "@/lib/pdf/render";
import { t, type MessageKey } from "@/lib/i18n";

export type SaveStatus = "saved" | "saving" | "unsaved" | "error";
export type FitMode = "width" | "page" | null;

export interface ToolStyle {
  color: string;
  strokeWidth: number;
  fontFamily: TextObject["fontFamily"];
  fontSize: number;
}

export interface SearchHit {
  pageId: string;
  boxes: { x: number; y: number; width: number; height: number }[];
  snippet: string;
}

interface EditorState {
  projectId: string | null;
  projectName: string;
  primarySourceId: string | null;
  status: "idle" | "loading" | "ready" | "error";
  loadingMessage: MessageKey | "";
  loadError: string | null;
  /** Set when the document cannot be modified (e.g. encrypted). */
  readOnlyReason: string | null;

  history: History<DocModel>;
  ocr: Record<string, OcrPageResult>;

  tool: Tool;
  toolStyle: ToolStyle;
  zoom: number;
  fitMode: FitMode;
  currentPageId: string | null;
  selectedPageIds: string[];
  selectedObjectIds: string[];
  /** Page whose Fabric canvas owns the current object selection. */
  selectionPageId: string | null;
  /** Bumped to ask the viewer to scroll a page into view. */
  scrollRequest: { pageId: string; nonce: number } | null;

  saveStatus: SaveStatus;
  saveError: string | null;
  lastSavedAt: number | null;

  search: { query: string; hits: SearchHit[]; index: number; running: boolean };

  /* lifecycle */
  openNewFile: (file: File, password?: string) => Promise<string>;
  loadProjectById: (id: string, password?: string) => Promise<void>;
  closeProject: () => Promise<void>;
  renameProject: (name: string) => Promise<void>;

  /* history */
  commit: (next: DocModel, label: string, coalesceKey?: string) => void;
  undo: () => void;
  redo: () => void;

  /* objects */
  addObjects: (objs: EditObject[], label?: string, select?: boolean) => void;
  updateObjects: (patches: { id: string; patch: Partial<EditObject> }[], label?: string, coalesceKey?: string) => void;
  deleteObjects: (ids: string[]) => void;
  duplicateSelected: () => void;
  reorderSelected: (move: M.LayerMove) => void;
  setSelection: (pageId: string | null, ids: string[]) => void;
  addImageAsset: (bytes: Uint8Array, mime: "image/png" | "image/jpeg") => Promise<string>;

  /* pages */
  setCurrentPage: (pageId: string) => void;
  scrollToPage: (pageId: string) => void;
  setSelectedPages: (ids: string[]) => void;
  insertBlankPage: (afterIndex: number) => void;
  insertPdfPages: (file: File, atIndex: number) => Promise<void>;
  deletePages: (ids: string[]) => void;
  duplicatePages: (ids: string[]) => void;
  rotatePages: (ids: string[], delta: number) => void;
  movePage: (from: number, to: number) => void;

  /* document settings */
  setWatermark: (w: Partial<WatermarkSettings>) => void;
  setPageNumbers: (p: Partial<PageNumberSettings>) => void;
  setMetadata: (m: Partial<MetadataSettings>) => void;
  setFormValue: (name: string, value: FormFieldValue) => void;
  setOcrResult: (r: OcrPageResult) => void;
  toggleOcrLayer: (pageId: string, on: boolean) => void;

  /* ui */
  setTool: (t: Tool) => void;
  setToolStyle: (s: Partial<ToolStyle>) => void;
  setZoom: (z: number, fit?: FitMode) => void;
  setSearch: (s: Partial<EditorState["search"]>) => void;

  flushSave: () => Promise<void>;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 5;

async function pagesFromPdfJs(doc: PDFDocumentProxy, sourceId: string, onProgress?: (i: number, n: number) => void): Promise<DocPage[]> {
  const pages: DocPage[] = [];
  for (let i = 0; i < doc.numPages; i++) {
    const p = await doc.getPage(i + 1);
    const [x1, y1, x2, y2] = p.view;
    pages.push({
      id: uid("pg"),
      source: { sourceId, index: i },
      width: Math.abs(x2 - x1),
      height: Math.abs(y2 - y1),
      baseRotation: normalizeRotation(p.rotate),
      rotation: 0,
    });
    p.cleanup();
    if (i % 20 === 0) onProgress?.(i, doc.numPages);
  }
  return pages;
}

async function readPdfFile(file: File): Promise<Uint8Array> {
  const v = validatePdfFile(file);
  if (!v.ok) throw new Error(v.error);
  const bytes = await readFileBytes(file);
  const vb = validatePdfBytes(file.name, bytes);
  if (!vb.ok) throw new Error(vb.error);
  return bytes;
}

// The banner text is translated at render time; this value is used for thrown errors.
const encryptedReason = () => t("editor.encrypted");

export const useEditor = create<EditorState>((set, get) => {
  const doPersist = async () => {
    const { projectId, history, ocr } = get();
    if (!projectId) return;
    set({ saveStatus: "saving" });
    try {
      await store.saveState(projectId, history.present, ocr);
      // Another edit may have arrived while saving.
      if (get().saveStatus === "saving") set({ saveStatus: "saved", saveError: null, lastSavedAt: Date.now() });
    } catch (e) {
      set({ saveStatus: "error", saveError: errorMessage(e) });
    }
  };
  const persist = debounce(() => void doPersist(), 700);

  const markDirty = () => {
    set({ saveStatus: "unsaved" });
    persist();
  };

  const resetUi = () => ({
    tool: "select" as Tool,
    selectedObjectIds: [],
    selectionPageId: null,
    selectedPageIds: [],
    search: { query: "", hits: [], index: 0, running: false },
  });

  return {
    projectId: null,
    projectName: "",
    primarySourceId: null,
    status: "idle",
    loadingMessage: "",
    loadError: null,
    readOnlyReason: null,
    history: createHistory(M.createEmptyModel()),
    ocr: {},
    tool: "select",
    toolStyle: { color: "#d32f2f", strokeWidth: 2, fontFamily: "sarabun", fontSize: 14 },
    zoom: 1,
    fitMode: "width",
    currentPageId: null,
    selectedPageIds: [],
    selectedObjectIds: [],
    selectionPageId: null,
    scrollRequest: null,
    saveStatus: "saved",
    saveError: null,
    lastSavedAt: null,
    search: { query: "", hits: [], index: 0, running: false },

    async openNewFile(file, password) {
      const bytes = await readPdfFile(file);
      // Validate it opens (and get page geometry) before storing anything.
      const doc = await openPdf(bytes, { password });
      try {
        const sourceId = uid("src");
        const pages = await pagesFromPdfJs(doc, sourceId);
        if (!pages.length) throw new Error(t("editor.noPages"));
        const model = M.createEmptyModel();
        model.pages = pages;
        try {
          const info = await doc.getMetadata();
          const title = (info.info as { Title?: string })?.Title;
          const author = (info.info as { Author?: string })?.Author;
          if (typeof title === "string") model.metadata.title = title;
          if (typeof author === "string") model.metadata.author = author;
        } catch {
          // metadata is optional
        }
        // Release the previously open project (it is already saved) before switching.
        await get().flushSave();
        await registry.clear();
        registry.setSource(sourceId, bytes);
        registry.setDoc(sourceId, doc);
        let thumbnail: Blob | undefined;
        try {
          thumbnail = await renderThumbnailBlob(pages[0], totalRotation(pages[0]));
        } catch {
          thumbnail = undefined;
        }
        const projectId = await store.createProject({
          name: file.name,
          bytes,
          model,
          primarySourceId: sourceId,
          thumbnail,
        });
        const encrypted = await isPdfEncrypted(doc, bytes);
        if (password) registry.setPassword(sourceId, password);
        set({
          projectId,
          projectName: file.name,
          primarySourceId: sourceId,
          history: createHistory(model),
          ocr: {},
          status: "ready",
          loadError: null,
          readOnlyReason: encrypted ? encryptedReason() : null,
          currentPageId: pages[0].id,
          saveStatus: "saved",
          lastSavedAt: Date.now(),
          ...resetUi(),
        });
        return projectId;
      } catch (e) {
        await doc.loadingTask.destroy().catch(() => undefined);
        throw e;
      }
    },

    async loadProjectById(id, password) {
      if (get().projectId === id && get().status === "ready") return;
      await get().flushSave();
      await registry.clear();
      set({ status: "loading", loadingMessage: "editor.loadingProject", loadError: null, projectId: null });
      try {
        const p = await store.loadProject(id);
        if (!p) {
          set({ status: "error", loadError: "NOT_FOUND" });
          return;
        }
        let encrypted = false;
        for (const [sid, bytes] of p.sources) {
          registry.setSource(sid, bytes);
          set({ loadingMessage: "editor.openingPdf" });
          const doc = await openPdf(bytes, { password: sid === p.project.primarySourceId ? password : undefined });
          if (password && sid === p.project.primarySourceId) registry.setPassword(sid, password);
          if (await isPdfEncrypted(doc, bytes)) encrypted = true;
          registry.setDoc(sid, doc);
        }
        for (const [aid, bytes] of p.assets) {
          const mime = p.model && findAssetMime(p.model, aid);
          registry.setAsset(aid, bytes, mime ?? "image/png");
        }
        set({
          projectId: id,
          projectName: p.project.name,
          primarySourceId: p.project.primarySourceId,
          history: createHistory(p.model),
          ocr: p.ocr,
          status: "ready",
          readOnlyReason: encrypted ? encryptedReason() : null,
          currentPageId: p.model.pages[0]?.id ?? null,
          saveStatus: "saved",
          lastSavedAt: p.project.updatedAt,
          ...resetUi(),
        });
      } catch (e) {
        if (e instanceof PdfPasswordError) {
          set({ status: "error", loadError: e.incorrect ? "PASSWORD_INCORRECT" : "PASSWORD_REQUIRED" });
          return;
        }
        set({ status: "error", loadError: errorMessage(e) });
      }
    },

    async closeProject() {
      await get().flushSave();
      await registry.clear();
      set({
        projectId: null,
        projectName: "",
        primarySourceId: null,
        status: "idle",
        history: createHistory(M.createEmptyModel()),
        ocr: {},
        readOnlyReason: null,
        currentPageId: null,
        ...resetUi(),
      });
    },

    async renameProject(name) {
      const { projectId } = get();
      if (!projectId) return;
      await store.renameProject(projectId, name);
      set({ projectName: name.trim() });
    },

    commit(next, label, coalesceKey) {
      const { history, readOnlyReason } = get();
      if (readOnlyReason) return;
      const h = pushHistory(history, next, label, { coalesceKey });
      if (h === history) return;
      set({ history: h });
      markDirty();
    },

    undo() {
      const h = undoH(get().history);
      if (h === get().history) return;
      set({ history: h, selectedObjectIds: [], selectionPageId: null });
      markDirty();
    },

    redo() {
      const h = redoH(get().history);
      if (h === get().history) return;
      set({ history: h, selectedObjectIds: [], selectionPageId: null });
      markDirty();
    },

    addObjects(objs, label = t("hist.addObject"), select = true) {
      if (!objs.length) return;
      get().commit(M.addObjects(get().history.present, objs), label);
      if (select) set({ selectedObjectIds: objs.map((o) => o.id), selectionPageId: objs[0].pageId });
    },

    updateObjects(patches, label = t("hist.editObject"), coalesceKey) {
      if (!patches.length) return;
      get().commit(M.updateObjects(get().history.present, patches), label, coalesceKey);
    },

    deleteObjects(ids) {
      if (!ids.length) return;
      get().commit(M.removeObjects(get().history.present, ids), ids.length > 1 ? t("hist.deleteObjects") : t("hist.deleteObject"));
      set({ selectedObjectIds: get().selectedObjectIds.filter((i) => !ids.includes(i)) });
    },

    duplicateSelected() {
      const ids = get().selectedObjectIds;
      if (!ids.length) return;
      const { model, newIds } = M.duplicateObjects(get().history.present, ids);
      get().commit(model, t("hist.duplicate"));
      set({ selectedObjectIds: newIds });
    },

    reorderSelected(move) {
      let m = get().history.present;
      for (const id of get().selectedObjectIds) m = M.reorderObject(m, id, move);
      get().commit(m, t("hist.layer"));
    },

    setSelection(pageId, ids) {
      const s = get();
      if (s.selectionPageId === pageId && s.selectedObjectIds.length === ids.length && ids.every((id, i) => id === s.selectedObjectIds[i])) return;
      set({ selectionPageId: ids.length ? pageId : null, selectedObjectIds: ids });
    },

    async addImageAsset(bytes, mime) {
      const { projectId } = get();
      const id = uid("asset");
      registry.setAsset(id, bytes, mime);
      if (projectId) await store.saveAsset(projectId, id, bytes, mime);
      return id;
    },

    setCurrentPage(pageId) {
      if (get().currentPageId !== pageId) set({ currentPageId: pageId });
    },

    scrollToPage(pageId) {
      set({ currentPageId: pageId, scrollRequest: { pageId, nonce: Date.now() } });
    },

    setSelectedPages(ids) {
      set({ selectedPageIds: ids });
    },

    insertBlankPage(afterIndex) {
      const m = get().history.present;
      const ref = m.pages[Math.max(0, Math.min(afterIndex, m.pages.length - 1))];
      const size = ref ? { width: ref.width, height: ref.height } : { width: 595.28, height: 841.89 };
      if (ref && totalRotation(ref) % 180 !== 0) [size.width, size.height] = [size.height, size.width];
      const next = M.insertBlankPage(m, afterIndex + 1, size);
      get().commit(next, t("hist.insertBlank"));
      get().scrollToPage(next.pages[afterIndex + 1].id);
    },

    async insertPdfPages(file, atIndex) {
      const { projectId } = get();
      const bytes = await readPdfFile(file);
      const doc = await openPdf(bytes);
      if (await isPdfEncrypted(doc, bytes)) {
        await doc.loadingTask.destroy();
        throw new Error(`"${file.name}" is encrypted and cannot be inserted.`);
      }
      const sourceId = uid("src");
      const pages = await pagesFromPdfJs(doc, sourceId);
      registry.setSource(sourceId, bytes);
      registry.setDoc(sourceId, doc);
      if (projectId) await store.addSource(projectId, sourceId, file.name, bytes);
      get().commit(M.insertPages(get().history.present, atIndex, pages), t("hist.insertPages", { n: pages.length, name: stripPdfExtension(file.name) }));
      get().scrollToPage(pages[0].id);
    },

    deletePages(ids) {
      const next = M.deletePages(get().history.present, ids);
      get().commit(next, ids.length > 1 ? t("hist.deletePages", { n: ids.length }) : t("hist.deletePage"));
      const cur = get().currentPageId;
      set({ selectedPageIds: [], currentPageId: cur && next.pages.some((p) => p.id === cur) ? cur : next.pages[0].id });
    },

    duplicatePages(ids) {
      const { model, newIds } = M.duplicatePages(get().history.present, ids);
      get().commit(model, ids.length > 1 ? t("hist.duplicatePages") : t("hist.duplicatePage"));
      set({ selectedPageIds: newIds });
    },

    rotatePages(ids, delta) {
      get().commit(M.rotatePages(get().history.present, ids, delta), t("hist.rotatePage"));
    },

    movePage(from, to) {
      get().commit(M.movePage(get().history.present, from, to), t("hist.movePage"));
    },

    setWatermark(w) {
      const m = get().history.present;
      get().commit({ ...m, watermark: { ...m.watermark, ...w } }, t("hist.watermark"), "watermark");
    },

    setPageNumbers(p) {
      const m = get().history.present;
      get().commit({ ...m, pageNumbers: { ...m.pageNumbers, ...p } }, t("hist.pageNumbers"), "pagenumbers");
    },

    setMetadata(md) {
      const m = get().history.present;
      get().commit({ ...m, metadata: { ...m.metadata, ...md } }, t("hist.metadata"), "metadata");
    },

    setFormValue(name, value) {
      const m = get().history.present;
      get().commit({ ...m, formValues: { ...m.formValues, [name]: value } }, t("hist.fillForm"), `form:${name}`);
    },

    setOcrResult(r) {
      set({ ocr: { ...get().ocr, [r.pageId]: r } });
      markDirty();
    },

    toggleOcrLayer(pageId, on) {
      const m = get().history.present;
      const pages = new Set(m.ocrLayerPages);
      if (on) pages.add(pageId);
      else pages.delete(pageId);
      get().commit({ ...m, ocrLayerPages: [...pages] }, on ? t("hist.addOcr") : t("hist.removeOcr"));
    },

    setTool(t) {
      set({ tool: t });
    },

    setToolStyle(s) {
      set({ toolStyle: { ...get().toolStyle, ...s } });
    },

    setZoom(z, fit = null) {
      set({ zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 1000) / 1000)), fitMode: fit });
    },

    setSearch(s) {
      set({ search: { ...get().search, ...s } });
    },

    async flushSave() {
      if (get().saveStatus === "unsaved" || get().saveStatus === "error") {
        persist.cancel();
        await doPersist();
      }
    },
  };
});

function findAssetMime(model: DocModel, assetId: string): string | undefined {
  for (const list of Object.values(model.objects)) {
    for (const o of list) if (o.type === "image" && o.assetId === assetId) return o.mime;
  }
  return undefined;
}

export const ZOOM_LIMITS = { min: MIN_ZOOM, max: MAX_ZOOM };

/** Convenience selectors. */
export const useModel = () => useEditor((s) => s.history.present);
export const usePage = (pageId: string) => useEditor((s) => s.history.present.pages.find((p) => p.id === pageId));
