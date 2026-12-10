"use client";
/**
 * Holds binary resources for the open project outside of React/Zustand state:
 * original PDF bytes, PDF.js document proxies and image assets. Keeping them here avoids
 * copying large buffers into reactive state or undo history.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";

const sources = new Map<string, Uint8Array>();
const docs = new Map<string, PDFDocumentProxy>();
const assets = new Map<string, { bytes: Uint8Array; mime: string; url?: string }>();
const passwords = new Map<string, string>();

export const registry = {
  setSource(id: string, bytes: Uint8Array) {
    sources.set(id, bytes);
  },
  getSource(id: string) {
    return sources.get(id);
  },
  sources(): Map<string, Uint8Array> {
    return new Map(sources);
  },
  setDoc(id: string, doc: PDFDocumentProxy) {
    docs.set(id, doc);
  },
  getDoc(id: string) {
    return docs.get(id);
  },
  setPassword(id: string, pw: string) {
    passwords.set(id, pw);
  },
  getPassword(id: string) {
    return passwords.get(id);
  },
  setAsset(id: string, bytes: Uint8Array, mime: string) {
    const prev = assets.get(id);
    if (prev?.url) URL.revokeObjectURL(prev.url);
    assets.set(id, { bytes, mime });
  },
  getAsset(id: string) {
    return assets.get(id);
  },
  assetBytes(): Map<string, Uint8Array> {
    return new Map([...assets].map(([k, v]) => [k, v.bytes]));
  },
  /** Object URL for displaying an asset; revoked when the project is closed. */
  assetUrl(id: string): string | undefined {
    const a = assets.get(id);
    if (!a) return undefined;
    if (!a.url) a.url = URL.createObjectURL(new Blob([a.bytes as BlobPart], { type: a.mime }));
    return a.url;
  },
  /** Release everything (called when another document is opened). */
  async clear() {
    for (const a of assets.values()) if (a.url) URL.revokeObjectURL(a.url);
    assets.clear();
    sources.clear();
    passwords.clear();
    const all = [...docs.values()];
    docs.clear();
    await Promise.all(all.map((d) => d.loadingTask.destroy().catch(() => undefined)));
  },
};
