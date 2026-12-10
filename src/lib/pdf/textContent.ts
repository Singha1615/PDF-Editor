"use client";
import type { DocPage } from "@/types/editor";
import { getPdfPage } from "./render";
import { textItemToPageBox, type Box } from "./coordinates";

export interface PageTextItem {
  str: string;
  box: Box;
  /** PDF.js font name (internal id) and family style hint. */
  fontName: string;
  fontFamily: string;
  /** Font size in points (from the text matrix). */
  size: number;
  /** True if the run is not horizontal (rotated/vertical text). */
  rotated: boolean;
  hasEOL: boolean;
}

const cache = new Map<string, Promise<PageTextItem[]>>();

function keyFor(page: DocPage) {
  return page.source ? `${page.source.sourceId}:${page.source.index}` : `blank:${page.id}`;
}

/** Text runs of the ORIGINAL PDF page with page-space boxes (cached per source page). */
export function getPageText(page: DocPage): Promise<PageTextItem[]> {
  const key = keyFor(page);
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      const pdfPage = await getPdfPage(page);
      if (!pdfPage) return [];
      const tc = await pdfPage.getTextContent();
      const styles = tc.styles as Record<string, { fontFamily?: string }>;
      const items: PageTextItem[] = [];
      for (const it of tc.items) {
        if (!("str" in it)) continue;
        const [a, b] = it.transform;
        items.push({
          str: it.str,
          box: textItemToPageBox(it, pdfPage.view),
          fontName: it.fontName,
          fontFamily: styles[it.fontName]?.fontFamily ?? "sans-serif",
          size: Math.hypot(a, b),
          rotated: Math.abs(b) > 1e-3 || a < 0,
          hasEOL: it.hasEOL,
        });
      }
      return items;
    })().catch((e) => {
      cache.delete(key);
      throw e;
    });
    cache.set(key, p);
  }
  return p;
}

export function clearTextCache() {
  cache.clear();
}

export interface Match {
  boxes: Box[];
  snippet: string;
}

/** Find case-insensitive matches of `query` on a page and return page-space boxes. */
export function findInItems(items: PageTextItem[], query: string): Match[] {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return [];
  // Build a joined string with a map from character offset -> item index.
  let joined = "";
  const owners: number[] = [];
  const offsets: number[] = [];
  items.forEach((it, idx) => {
    for (let i = 0; i < it.str.length; i++) {
      owners.push(idx);
      offsets.push(i);
    }
    joined += it.str;
    if (it.hasEOL || !it.str.endsWith(" ")) {
      joined += " ";
      owners.push(-1);
      offsets.push(0);
    }
  });
  const hay = joined.toLocaleLowerCase();
  const out: Match[] = [];
  let from = 0;
  while (out.length < 500) {
    const at = hay.indexOf(q, from);
    if (at < 0) break;
    from = at + Math.max(1, q.length);
    const boxes: Box[] = [];
    const perItem = new Map<number, { start: number; end: number }>();
    for (let i = at; i < at + q.length; i++) {
      const o = owners[i];
      if (o < 0) continue;
      const r = perItem.get(o) ?? { start: offsets[i], end: offsets[i] + 1 };
      r.start = Math.min(r.start, offsets[i]);
      r.end = Math.max(r.end, offsets[i] + 1);
      perItem.set(o, r);
    }
    for (const [idx, r] of perItem) {
      const it = items[idx];
      const len = Math.max(1, it.str.length);
      // Proportional approximation of glyph positions within the run.
      boxes.push({
        x: it.box.x + (it.box.width * r.start) / len,
        y: it.box.y,
        width: (it.box.width * (r.end - r.start)) / len,
        height: it.box.height,
      });
    }
    const s = Math.max(0, at - 30);
    out.push({ boxes, snippet: (s > 0 ? "…" : "") + joined.slice(s, at + q.length + 30).trim() });
  }
  return out;
}

export function itemAt(items: PageTextItem[], pt: { x: number; y: number }): PageTextItem | null {
  let best: PageTextItem | null = null;
  for (const it of items) {
    if (!it.str.trim()) continue;
    const b = it.box;
    if (pt.x >= b.x - 1 && pt.x <= b.x + b.width + 1 && pt.y >= b.y - 1 && pt.y <= b.y + b.height + 1) {
      if (!best || b.width * b.height < best.box.width * best.box.height) best = it;
    }
  }
  return best;
}
