"use client";
/**
 * PDF.js loader. PDF.js is imported lazily (it touches browser globals at import time)
 * and its worker, CMaps, standard fonts and wasm decoders are served from /public/pdfjs
 * (copied there by scripts/copy-assets.mjs), so no CDN is involved.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";
import { t } from "@/lib/i18n";

type PdfJs = typeof import("pdfjs-dist");

let pdfjsPromise: Promise<PdfJs> | null = null;

export function getPdfJs(): Promise<PdfJs> {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
      return mod;
    });
  }
  return pdfjsPromise;
}

export class PdfPasswordError extends Error {
  constructor(public readonly incorrect: boolean) {
    super(incorrect ? "The password is incorrect." : "This PDF is password protected.");
    this.name = "PdfPasswordError";
  }
}

export class PdfLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PdfLoadError";
  }
}

/**
 * Open a PDF with PDF.js. The bytes are copied before they are handed to the worker
 * (PDF.js transfers and detaches the buffer it receives), so the caller's original
 * bytes are never modified.
 */
export async function openPdf(
  bytes: Uint8Array,
  opts: { password?: string; onProgress?: (loaded: number, total: number) => void } = {},
): Promise<PDFDocumentProxy> {
  const pdfjs = await getPdfJs();
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    password: opts.password,
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
    iccUrl: "/pdfjs/iccs/",
    enableXfa: false,
  });
  if (opts.onProgress) {
    task.onProgress = (p: { loaded: number; total: number }) => opts.onProgress?.(p.loaded, p.total);
  }
  try {
    return await task.promise;
  } catch (err) {
    const e = err as { name?: string; code?: number; message?: string };
    if (e?.name === "PasswordException") {
      // code 1 = NEED_PASSWORD, 2 = INCORRECT_PASSWORD
      throw new PdfPasswordError(e.code === 2);
    }
    if (e?.name === "InvalidPDFException") {
      throw new PdfLoadError(t("err.invalidPdf"));
    }
    throw new PdfLoadError(e?.message ? t("err.openPdf", { error: e.message }) : t("err.openPdfGeneric"));
  }
}

/** True when the document uses PDF encryption (even with an empty user password). */
export async function isPdfEncrypted(doc: PDFDocumentProxy, bytes: Uint8Array): Promise<boolean> {
  try {
    const perms = await doc.getPermissions();
    if (perms !== null) return true;
  } catch {
    // ignore
  }
  return hasEncryptDictionary(bytes);
}

/** Heuristic byte scan for an /Encrypt entry in the trailer (last 64 KB). */
export function hasEncryptDictionary(bytes: Uint8Array): boolean {
  const start = Math.max(0, bytes.length - 65536);
  const tail = new TextDecoder("latin1").decode(bytes.subarray(start));
  return /\/Encrypt\s*(\d+\s+\d+\s+R|<<)/.test(tail);
}
