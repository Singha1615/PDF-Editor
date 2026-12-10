/**
 * Local persistence with Dexie (IndexedDB). PDF bytes are stored as Blobs in IndexedDB,
 * never in localStorage. Browser storage can be cleared by the user or evicted by the
 * browser under storage pressure, so it is not a permanent backup.
 */
import Dexie, { type EntityTable } from "dexie";
import type { DocModel, OcrPageResult } from "@/types/editor";

export interface ProjectRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  pageCount: number;
  /** Size of the original primary PDF. */
  size: number;
  thumbnail?: Blob;
  /** Id of the source the project was created from. */
  primarySourceId: string;
}

export interface SourceRecord {
  id: string;
  projectId: string;
  name: string;
  size: number;
  blob: Blob;
  createdAt: number;
}

export interface StateRecord {
  projectId: string;
  model: DocModel;
  ocr: Record<string, OcrPageResult>;
  updatedAt: number;
}

export interface AssetRecord {
  id: string;
  projectId: string;
  mime: string;
  blob: Blob;
  createdAt: number;
}

export interface SignatureRecord {
  id: string;
  name: string;
  mime: "image/png";
  blob: Blob;
  width: number;
  height: number;
  createdAt: number;
}

export class EditorDB extends Dexie {
  projects!: EntityTable<ProjectRecord, "id">;
  sources!: EntityTable<SourceRecord, "id">;
  states!: EntityTable<StateRecord, "projectId">;
  assets!: EntityTable<AssetRecord, "id">;
  signatures!: EntityTable<SignatureRecord, "id">;

  constructor(name = "local-pdf-editor") {
    super(name);
    this.version(1).stores({
      projects: "id, updatedAt, name",
      sources: "id, projectId",
      states: "projectId",
      assets: "id, projectId",
      signatures: "id, createdAt",
    });
  }
}

let instance: EditorDB | null = null;

export function getDb(): EditorDB {
  if (!instance) instance = new EditorDB();
  return instance;
}

/** For tests. */
export function setDb(db: EditorDB | null) {
  instance = db;
}
