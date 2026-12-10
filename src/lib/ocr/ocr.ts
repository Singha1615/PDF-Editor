"use client";
/**
 * OCR with Tesseract.js. Recognition runs inside Tesseract's own Web Worker, so the UI
 * thread stays responsive. The worker script and WASM core are served from /public/tesseract.
 * Trained language data (eng/tha) is downloaded once from the Tesseract.js data CDN and
 * cached by the browser: only the language model is fetched; the page image never leaves
 * the device.
 */
import type { DocPage, OcrPageResult, OcrWord } from "@/types/editor";
import { renderPageToCanvas, releaseCanvas } from "@/lib/pdf/render";
import { totalRotation, viewToPage, uprightObjectRotation } from "@/lib/pdf/coordinates";
import { t } from "@/lib/i18n";

export type OcrLanguage = "eng" | "tha" | "eng+tha";

type TesseractWorker = Awaited<ReturnType<typeof import("tesseract.js")["createWorker"]>>;

let worker: { lang: OcrLanguage; w: Promise<TesseractWorker> } | null = null;
let progressCb: ((p: number, status: string) => void) | null = null;

async function getWorker(lang: OcrLanguage): Promise<TesseractWorker> {
  if (worker && worker.lang === lang) return worker.w;
  if (worker) {
    const old = await worker.w.catch(() => null);
    await old?.terminate();
  }
  const w = (async () => {
    const { createWorker } = await import("tesseract.js");
    return createWorker(lang, 1, {
      workerPath: "/tesseract/worker.min.js",
      corePath: "/tesseract/core",
      logger: (m: { status: string; progress: number }) => progressCb?.(m.progress ?? 0, m.status),
    });
  })();
  worker = { lang, w };
  w.catch(() => {
    worker = null;
  });
  return w;
}

export async function terminateOcr() {
  if (!worker) return;
  const w = await worker.w.catch(() => null);
  worker = null;
  await w?.terminate();
}

export async function recognizePage(
  page: DocPage,
  lang: OcrLanguage,
  onProgress?: (p: number, status: string) => void,
): Promise<OcrPageResult> {
  progressCb = onProgress ?? null;
  const rot = totalRotation(page);
  // ~300 DPI, capped so very large pages stay within memory limits.
  const longest = Math.max(page.width, page.height);
  const scale = Math.min(300 / 72, 4200 / longest);
  onProgress?.(0, t("ocr.rendering"));
  const canvas = await renderPageToCanvas(page, scale, rot);
  try {
    const w = await getWorker(lang);
    const { data } = await w.recognize(canvas, {}, { blocks: true, text: true });
    const words: OcrWord[] = [];
    const upright = uprightObjectRotation(rot);
    for (const block of data.blocks ?? []) {
      for (const para of block.paragraphs) {
        for (const line of para.lines) {
          for (const word of line.words) {
            const text = word.text.trim();
            if (!text) continue;
            const a = viewToPage({ x: word.bbox.x0 / scale, y: word.bbox.y0 / scale }, page, 1, rot);
            const b = viewToPage({ x: word.bbox.x1 / scale, y: word.bbox.y1 / scale }, page, 1, rot);
            words.push({
              text,
              x: Math.min(a.x, b.x),
              y: Math.min(a.y, b.y),
              width: Math.abs(b.x - a.x),
              height: Math.abs(b.y - a.y),
              rotation: upright,
              confidence: word.confidence,
            });
          }
        }
      }
    }
    return { pageId: page.id, language: lang, text: data.text ?? "", words, createdAt: Date.now() };
  } finally {
    releaseCanvas(canvas);
    progressCb = null;
  }
}
