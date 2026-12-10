import type { DocModel, OcrPageResult } from "@/types/editor";
import { getDb, type ProjectRecord, type SignatureRecord, type SourceRecord } from "./db";
import { uid } from "@/utils/misc";
import { t, type MessageKey } from "@/lib/i18n";

export class StorageError extends Error {
  constructor(message: string, public readonly quota = false) {
    super(message);
    this.name = "StorageError";
  }
}

const ACTION_KEYS: Record<string, MessageKey> = {
  saved: "storage.saved",
  created: "storage.created",
  loaded: "storage.loaded",
  renamed: "storage.renamed",
  deleted: "storage.deleted",
  exported: "storage.exported",
  imported: "storage.imported",
};

function actionLabel(action: string): string {
  const key = ACTION_KEYS[action];
  return key ? t(key) : action;
}

function wrap(err: unknown, action: string): StorageError {
  const e = err as { name?: string; inner?: { name?: string }; message?: string };
  const name = e?.name ?? "";
  const inner = e?.inner?.name ?? "";
  if (name === "QuotaExceededError" || inner === "QuotaExceededError") {
    return new StorageError(
      t("err.storageFull", { action: actionLabel(action) }),
      true,
    );
  }
  if (typeof indexedDB === "undefined") {
    return new StorageError(t("err.noIndexedDb"));
  }
  return new StorageError(t("err.storage", { action: actionLabel(action), error: e?.message ?? t("common.unknownError") }));
}

async function blobToBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

function bytesToBlob(bytes: Uint8Array, type: string): Blob {
  return new Blob([bytes as BlobPart], { type });
}

export interface CreateProjectInput {
  name: string;
  bytes: Uint8Array;
  model: DocModel;
  primarySourceId: string;
  thumbnail?: Blob;
}

export async function createProject(input: CreateProjectInput): Promise<string> {
  const db = getDb();
  const id = uid("prj");
  const now = Date.now();
  try {
    await db.transaction("rw", db.projects, db.sources, db.states, async () => {
      await db.sources.add({
        id: input.primarySourceId,
        projectId: id,
        name: input.name,
        size: input.bytes.length,
        blob: bytesToBlob(input.bytes, "application/pdf"),
        createdAt: now,
      });
      await db.projects.add({
        id,
        name: input.name,
        createdAt: now,
        updatedAt: now,
        pageCount: input.model.pages.length,
        size: input.bytes.length,
        thumbnail: input.thumbnail,
        primarySourceId: input.primarySourceId,
      });
      await db.states.put({ projectId: id, model: input.model, ocr: {}, updatedAt: now });
    });
  } catch (e) {
    throw wrap(e, "saved");
  }
  return id;
}

export async function addSource(projectId: string, sourceId: string, name: string, bytes: Uint8Array) {
  try {
    await getDb().sources.put({
      id: sourceId,
      projectId,
      name,
      size: bytes.length,
      blob: bytesToBlob(bytes, "application/pdf"),
      createdAt: Date.now(),
    });
  } catch (e) {
    throw wrap(e, "saved");
  }
}

export async function saveAsset(projectId: string, assetId: string, bytes: Uint8Array, mime: string) {
  try {
    await getDb().assets.put({ id: assetId, projectId, mime, blob: bytesToBlob(bytes, mime), createdAt: Date.now() });
  } catch (e) {
    throw wrap(e, "saved");
  }
}

export async function saveState(projectId: string, model: DocModel, ocr: Record<string, OcrPageResult>) {
  const db = getDb();
  const now = Date.now();
  try {
    await db.transaction("rw", db.states, db.projects, async () => {
      await db.states.put({ projectId, model, ocr, updatedAt: now });
      await db.projects.update(projectId, { updatedAt: now, pageCount: model.pages.length });
    });
  } catch (e) {
    throw wrap(e, "saved");
  }
}

export interface LoadedProject {
  project: ProjectRecord;
  sources: Map<string, Uint8Array>;
  sourceInfo: SourceRecord[];
  assets: Map<string, Uint8Array>;
  model: DocModel;
  ocr: Record<string, OcrPageResult>;
}

export async function loadProject(id: string): Promise<LoadedProject | null> {
  const db = getDb();
  try {
    const project = await db.projects.get(id);
    if (!project) return null;
    const [sourceInfo, state, assets] = await Promise.all([
      db.sources.where("projectId").equals(id).toArray(),
      db.states.get(id),
      db.assets.where("projectId").equals(id).toArray(),
    ]);
    if (!state) throw new StorageError(t("err.stateMissing"));
    const sources = new Map<string, Uint8Array>();
    for (const s of sourceInfo) sources.set(s.id, await blobToBytes(s.blob));
    const assetMap = new Map<string, Uint8Array>();
    for (const a of assets) assetMap.set(a.id, await blobToBytes(a.blob));
    return { project, sources, sourceInfo, assets: assetMap, model: state.model, ocr: state.ocr ?? {} };
  } catch (e) {
    if (e instanceof StorageError) throw e;
    throw wrap(e, "loaded");
  }
}

export async function listProjects(): Promise<ProjectRecord[]> {
  try {
    return await getDb().projects.orderBy("updatedAt").reverse().toArray();
  } catch (e) {
    throw wrap(e, "listed");
  }
}

export async function renameProject(id: string, name: string) {
  const clean = name.trim().slice(0, 200);
  if (!clean) throw new StorageError(t("err.nameEmpty"));
  await getDb().projects.update(id, { name: clean, updatedAt: Date.now() });
}

export async function updateThumbnail(id: string, thumbnail: Blob) {
  await getDb().projects.update(id, { thumbnail });
}

export async function deleteProject(id: string) {
  const db = getDb();
  await db.transaction("rw", [db.projects, db.sources, db.states, db.assets], async () => {
    await db.sources.where("projectId").equals(id).delete();
    await db.assets.where("projectId").equals(id).delete();
    await db.states.delete(id);
    await db.projects.delete(id);
  });
}

/* ---------- Signatures (stored only when the user asks) ---------- */

export async function listSignatures(): Promise<SignatureRecord[]> {
  return getDb().signatures.orderBy("createdAt").reverse().toArray();
}

export async function saveSignature(sig: Omit<SignatureRecord, "id" | "createdAt">): Promise<string> {
  const id = uid("sig");
  try {
    await getDb().signatures.add({ ...sig, id, createdAt: Date.now() });
  } catch (e) {
    throw wrap(e, "saved");
  }
  return id;
}

export async function deleteSignature(id: string) {
  await getDb().signatures.delete(id);
}

/* ---------- Quota ---------- */

export interface StorageInfo {
  usage: number;
  quota: number;
  persisted: boolean;
  supported: boolean;
}

export async function storageInfo(): Promise<StorageInfo> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) {
    return { usage: 0, quota: 0, persisted: false, supported: false };
  }
  const [est, persisted] = await Promise.all([
    navigator.storage.estimate(),
    navigator.storage.persisted ? navigator.storage.persisted() : Promise.resolve(false),
  ]);
  return { usage: est.usage ?? 0, quota: est.quota ?? 0, persisted, supported: true };
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) return false;
  return navigator.storage.persist();
}

/* ---------- Project file export / import ---------- */

const PROJECT_FORMAT = "local-pdf-editor-project";

function toBase64(bytes: Uint8Array): string {
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
}

function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export async function exportProjectFile(id: string): Promise<Blob> {
  const p = await loadProject(id);
  if (!p) throw new StorageError(t("err.projectNotFound"));
  const assetsMeta = await getDb().assets.where("projectId").equals(id).toArray();
  const payload = {
    format: PROJECT_FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    name: p.project.name,
    primarySourceId: p.project.primarySourceId,
    model: p.model,
    ocr: p.ocr,
    sources: p.sourceInfo.map((s) => ({ id: s.id, name: s.name, data: toBase64(p.sources.get(s.id)!) })),
    assets: assetsMeta.map((a) => ({ id: a.id, mime: a.mime, data: toBase64(p.assets.get(a.id)!) })),
  };
  return new Blob([JSON.stringify(payload)], { type: "application/json" });
}

export async function importProjectFile(text: string): Promise<string> {
  let data: {
    format?: string;
    name?: string;
    primarySourceId?: string;
    model?: DocModel;
    ocr?: Record<string, OcrPageResult>;
    sources?: { id: string; name: string; data: string }[];
    assets?: { id: string; mime: string; data: string }[];
  };
  try {
    data = JSON.parse(text);
  } catch {
    throw new StorageError(t("err.badProjectFile"));
  }
  if (data.format !== PROJECT_FORMAT || !data.model || !Array.isArray(data.sources) || !data.primarySourceId) {
    throw new StorageError(t("err.foreignProject"));
  }
  if (!Array.isArray(data.model.pages) || typeof data.model.objects !== "object") {
    throw new StorageError(t("err.damagedProject"));
  }
  const primary = data.sources.find((s) => s.id === data.primarySourceId);
  if (!primary) throw new StorageError(t("err.projectNoPdf"));

  // Give sources and assets fresh ids so importing the same file twice cannot collide.
  const sourceIds = new Map(data.sources.map((s) => [s.id, uid("src")]));
  const assetIds = new Map((data.assets ?? []).map((a) => [a.id, uid("asset")]));
  const model: DocModel = {
    ...data.model,
    pages: data.model.pages.map((p) =>
      p.source ? { ...p, source: { ...p.source, sourceId: sourceIds.get(p.source.sourceId) ?? p.source.sourceId } } : p,
    ),
    objects: Object.fromEntries(
      Object.entries(data.model.objects).map(([pageId, list]) => [
        pageId,
        list.map((o) => (o.type === "image" ? { ...o, assetId: assetIds.get(o.assetId) ?? o.assetId } : o)),
      ]),
    ),
  };

  const pid = await createProject({
    name: data.name || "Imported project",
    bytes: fromBase64(primary.data),
    model,
    primarySourceId: sourceIds.get(primary.id)!,
  });
  for (const s of data.sources) {
    if (s.id !== primary.id) await addSource(pid, sourceIds.get(s.id)!, s.name, fromBase64(s.data));
  }
  for (const a of data.assets ?? []) {
    if (a.mime === "image/png" || a.mime === "image/jpeg") await saveAsset(pid, assetIds.get(a.id)!, fromBase64(a.data), a.mime);
  }
  await saveState(pid, model, data.ocr ?? {});
  return pid;
}
