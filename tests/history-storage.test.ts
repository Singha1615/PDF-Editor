import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { createHistory, pushHistory, undo, redo, canUndo, canRedo, HISTORY_LIMIT } from "@/lib/history/history";
import { createEmptyModel, makeObject, addObjects, updateObjects, removeObjects, reorderObject, duplicateObjects, rotatePages } from "@/lib/pdf/model";
import { EditorDB, setDb } from "@/lib/storage/db";
import {
  createProject,
  loadProject,
  saveState,
  listProjects,
  renameProject,
  deleteProject,
  saveAsset,
  exportProjectFile,
  importProjectFile,
  saveSignature,
  listSignatures,
} from "@/lib/storage/projects";
import type { DocModel } from "@/types/editor";
import { makeSamplePdf } from "./helpers";
import { validatePdfFile, validatePdfBytes, detectImageType, hasPdfHeader } from "@/lib/pdf/validate";
import { parsePageRanges } from "@/utils/misc";

function baseModel(): DocModel {
  const m = createEmptyModel();
  m.pages = [{ id: "p1", source: { sourceId: "s1", index: 0 }, width: 600, height: 800, baseRotation: 0, rotation: 0 }];
  return m;
}

describe("undo / redo", () => {
  it("undoes and redoes object creation, movement and deletion", () => {
    let h = createHistory(baseModel());
    const obj = makeObject("rect", "p1", { x: 10, y: 10, width: 20, height: 20 });
    h = pushHistory(h, addObjects(h.present, [obj]), "Add");
    h = pushHistory(h, updateObjects(h.present, [{ id: obj.id, patch: { x: 50 } }]), "Move");
    h = pushHistory(h, removeObjects(h.present, [obj.id]), "Delete");
    expect(h.present.objects.p1).toHaveLength(0);
    h = undo(h);
    expect(h.present.objects.p1[0].x).toBe(50);
    h = undo(h);
    expect(h.present.objects.p1[0].x).toBe(10);
    h = undo(h);
    expect(h.present.objects.p1 ?? []).toHaveLength(0);
    expect(canUndo(h)).toBe(false);
    h = redo(h);
    h = redo(h);
    expect(h.present.objects.p1[0].x).toBe(50);
    expect(canRedo(h)).toBe(true);
    // A new edit clears the redo stack.
    h = pushHistory(h, rotatePages(h.present, ["p1"], 90), "Rotate");
    expect(canRedo(h)).toBe(false);
    expect(h.present.pages[0].rotation).toBe(90);
    h = undo(h);
    expect(h.present.pages[0].rotation).toBe(0);
  });

  it("coalesces rapid edits with the same key", () => {
    let h = createHistory(baseModel());
    const obj = makeObject("text", "p1", { x: 10, y: 10, width: 20, height: 20 });
    h = pushHistory(h, addObjects(h.present, [obj]), "Add");
    h = pushHistory(h, updateObjects(h.present, [{ id: obj.id, patch: { opacity: 0.9 } }]), "Opacity", { coalesceKey: "op", now: 1000 });
    h = pushHistory(h, updateObjects(h.present, [{ id: obj.id, patch: { opacity: 0.5 } }]), "Opacity", { coalesceKey: "op", now: 1200 });
    expect(h.past).toHaveLength(2);
    h = undo(h);
    expect(h.present.objects.p1[0].opacity).toBe(1);
  });

  it("caps history length and shares unchanged structure", () => {
    let h = createHistory(baseModel());
    const obj = makeObject("rect", "p1", { x: 0, y: 0, width: 1, height: 1 });
    h = pushHistory(h, addObjects(h.present, [obj]), "Add");
    const pagesRef = h.present.pages;
    for (let i = 0; i < HISTORY_LIMIT + 20; i++) {
      h = pushHistory(h, updateObjects(h.present, [{ id: obj.id, patch: { x: i + 1 } }]), "Move");
    }
    expect(h.past.length).toBe(HISTORY_LIMIT);
    expect(h.present.pages).toBe(pagesRef);
  });

  it("reorders and duplicates objects", () => {
    let m = baseModel();
    const a = makeObject("rect", "p1", { x: 0, y: 0, width: 1, height: 1 });
    const b = makeObject("ellipse", "p1", { x: 0, y: 0, width: 1, height: 1 });
    m = addObjects(m, [a, b]);
    m = reorderObject(m, b.id, "back");
    expect(m.objects.p1.map((o) => o.id)).toEqual([b.id, a.id]);
    const d = duplicateObjects(m, [a.id]);
    expect(d.model.objects.p1).toHaveLength(3);
    expect(d.model.objects.p1[2].x).toBe(12);
  });
});

describe("IndexedDB persistence", () => {
  beforeEach(async () => {
    const db = new EditorDB(`test-${Math.random()}`);
    setDb(db);
  });

  it("creates, autosaves, reloads, renames and deletes a project", async () => {
    const bytes = await makeSamplePdf();
    const model = baseModel();
    const id = await createProject({ name: "Doc.pdf", bytes, model, primarySourceId: "s1" });
    const obj = makeObject("text", "p1", { x: 1, y: 2, width: 3, height: 4 });
    await saveState(id, addObjects(model, [obj]), {});
    await saveAsset(id, "asset1", new Uint8Array([1, 2, 3]), "image/png");

    const loaded = await loadProject(id);
    expect(loaded).not.toBeNull();
    expect(loaded!.sources.get("s1")).toEqual(bytes);
    expect(loaded!.model.objects.p1[0].id).toBe(obj.id);
    expect(loaded!.assets.get("asset1")).toEqual(new Uint8Array([1, 2, 3]));

    await renameProject(id, "  Renamed  ");
    expect((await listProjects())[0].name).toBe("Renamed");
    await expect(renameProject(id, "  ")).rejects.toThrow(/empty/);

    await deleteProject(id);
    expect(await loadProject(id)).toBeNull();
    expect(await listProjects()).toHaveLength(0);
  });

  it("exports and re-imports a project file without id collisions", async () => {
    const bytes = await makeSamplePdf();
    const model = baseModel();
    const img = makeObject("image", "p1", { x: 1, y: 1, width: 1, height: 1 }, { assetId: "asset1", mime: "image/png" } as never);
    const id = await createProject({ name: "A", bytes, model: addObjects(model, [img]), primarySourceId: "s1" });
    await saveAsset(id, "asset1", new Uint8Array([9, 9]), "image/png");
    const file = await exportProjectFile(id);
    const text = await file.text();
    const a = await importProjectFile(text);
    const b = await importProjectFile(text);
    expect(a).not.toBe(b);
    const pa = await loadProject(a);
    const pb = await loadProject(b);
    const sa = pa!.model.pages[0].source!.sourceId;
    expect(sa).not.toBe(pb!.model.pages[0].source!.sourceId);
    expect(pa!.sources.get(sa)).toEqual(bytes);
    const imgA = pa!.model.objects.p1[0] as { assetId: string };
    expect(pa!.assets.get(imgA.assetId)).toEqual(new Uint8Array([9, 9]));
    await expect(importProjectFile("{}")).rejects.toThrow(/not a project/);
    await expect(importProjectFile("nope")).rejects.toThrow(/not a valid/);
  });

  it("stores signatures only when asked", async () => {
    expect(await listSignatures()).toHaveLength(0);
    await saveSignature({ name: "Mine", mime: "image/png", blob: new Blob([new Uint8Array([1])]), width: 10, height: 5 });
    expect(await listSignatures()).toHaveLength(1);
  });
});

describe("upload validation", () => {
  it("validates PDF files and headers", () => {
    expect(validatePdfFile({ name: "a.pdf", size: 100, type: "application/pdf" }).ok).toBe(true);
    expect(validatePdfFile({ name: "a.txt", size: 100, type: "text/plain" }).ok).toBe(false);
    expect(validatePdfFile({ name: "a.pdf", size: 0 }).ok).toBe(false);
    expect(validatePdfFile({ name: "a.pdf", size: 400 * 1024 * 1024 }).ok).toBe(false);
    expect(hasPdfHeader(new TextEncoder().encode("junk%PDF-1.7"))).toBe(true);
    expect(validatePdfBytes("x.pdf", new TextEncoder().encode("<html>")).ok).toBe(false);
  });

  it("detects image types from bytes", () => {
    expect(detectImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0]))).toBe("image/png");
    expect(detectImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(detectImageType(new Uint8Array([1, 2, 3, 4]))).toBeNull();
  });

  it("parses page ranges", () => {
    expect(parsePageRanges("1-3, 5", 6)).toEqual([[0, 1, 2], [4]]);
    expect(parsePageRanges("4-", 5)).toEqual([[3, 4]]);
    expect(() => parsePageRanges("7", 5)).toThrow(/outside/);
    expect(() => parsePageRanges("3-1", 5)).toThrow(/ends before/);
    expect(() => parsePageRanges("abc", 5)).toThrow(/not a valid/);
  });
});
