"use client";
import { useEditor } from "@/stores/editor";
import { exportPdf, type ExportResult } from "@/lib/pdf/export";
import { registry } from "@/lib/pdf/registry";
import { rasterizeForRedaction } from "@/lib/pdf/render";
import { getPageText, findInItems } from "@/lib/pdf/textContent";

export async function exportCurrentDocument(opts: {
  pageIds?: string[];
  password?: { user: string; owner?: string };
  onProgress?: (f: number, label: string) => void;
} = {}): Promise<ExportResult> {
  const s = useEditor.getState();
  if (s.readOnlyReason) throw new Error(s.readOnlyReason);
  return exportPdf({
    model: s.history.present,
    sources: registry.sources(),
    primarySourceId: s.primarySourceId ?? undefined,
    assets: registry.assetBytes(),
    ocr: s.ocr,
    rasterizeForRedaction,
    pageIds: opts.pageIds,
    password: opts.password,
    onProgress: opts.onProgress,
  });
}

/** Print the exported document through a hidden iframe (the browser's own PDF printing). */
export async function printDocument(onProgress?: (f: number, label: string) => void) {
  const { bytes } = await exportCurrentDocument({ onProgress });
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "1px";
  iframe.style.height = "1px";
  iframe.style.opacity = "0";
  iframe.setAttribute("aria-hidden", "true");
  iframe.src = url;
  document.body.appendChild(iframe);
  const cleanup = () => {
    setTimeout(() => {
      iframe.remove();
      URL.revokeObjectURL(url);
    }, 60_000);
  };
  await new Promise<void>((resolve) => {
    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        resolve();
      } catch {
        // Some browsers block printing PDFs in frames; open in a new tab instead.
        window.open(url, "_blank", "noopener");
        resolve();
      }
    };
  });
  cleanup();
}

let searchToken = 0;

/** Search the original text of all pages (incrementally, so the UI stays responsive). */
export async function runSearch(query: string) {
  const token = ++searchToken;
  const s = useEditor.getState();
  s.setSearch({ query, hits: [], index: 0, running: !!query.trim() });
  if (!query.trim()) return;
  const hits: ReturnType<typeof useEditor.getState>["search"]["hits"] = [];
  for (const page of s.history.present.pages) {
    if (token !== searchToken) return;
    try {
      const items = await getPageText(page);
      for (const m of findInItems(items, query)) hits.push({ pageId: page.id, boxes: m.boxes, snippet: m.snippet });
    } catch {
      // skip unreadable pages
    }
    if (token !== searchToken) return;
    useEditor.getState().setSearch({ hits: [...hits] });
    await new Promise((r) => setTimeout(r, 0));
  }
  if (token === searchToken) {
    useEditor.getState().setSearch({ running: false, index: 0 });
    if (hits[0]) useEditor.getState().scrollToPage(hits[0].pageId);
  }
}
