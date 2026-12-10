"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DocPage } from "@/types/editor";
import { useEditor } from "@/stores/editor";
import { viewSize, totalRotation } from "@/lib/pdf/coordinates";
import { PageView } from "./PageView";
import { useT } from "@/lib/i18n";

const GAP = 16;
const PADDING = 24;

export function Viewer({ onEditTextClick }: { onEditTextClick: (page: DocPage, pt: { x: number; y: number }) => void }) {
  const pages = useEditor((s) => s.history.present.pages);
  const zoom = useEditor((s) => s.zoom);
  const fitMode = useEditor((s) => s.fitMode);
  const setZoom = useEditor((s) => s.setZoom);
  const t = useT();
  const setCurrentPage = useEditor((s) => s.setCurrentPage);
  const scrollRequest = useEditor((s) => s.scrollRequest);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [activeIds, setActiveIds] = useState<Set<string>>(new Set());
  const ratios = useRef(new Map<string, number>());

  /* Fit width / fit page */
  const applyFit = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !fitMode || !pages.length) return;
    const maxW = Math.max(...pages.map((p) => viewSize(p, 1, totalRotation(p)).width));
    const cur = pages.find((p) => p.id === useEditor.getState().currentPageId) ?? pages[0];
    const curSize = viewSize(cur, 1, totalRotation(cur));
    const availW = el.clientWidth - PADDING * 2;
    const availH = el.clientHeight - PADDING * 2;
    const z = fitMode === "width" ? availW / maxW : Math.min(availW / curSize.width, availH / curSize.height);
    if (Number.isFinite(z) && z > 0 && Math.abs(z - useEditor.getState().zoom) > 0.002) setZoom(z, fitMode);
  }, [fitMode, pages, setZoom]);

  useLayoutEffect(() => {
    applyFit();
  }, [applyFit]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => applyFit());
    ro.observe(el);
    return () => ro.disconnect();
  }, [applyFit]);

  /* Visibility: which pages render canvases, and which page is "current". */
  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const near = new IntersectionObserver(
      (entries) => {
        setActiveIds((prev) => {
          const next = new Set(prev);
          for (const e of entries) {
            const id = (e.target as HTMLElement).dataset.pageId!;
            if (e.isIntersecting) next.add(id);
            else next.delete(id);
          }
          return next;
        });
      },
      { root, rootMargin: "100% 0px 100% 0px" },
    );
    const current = new IntersectionObserver(
      (entries) => {
        for (const e of entries) ratios.current.set((e.target as HTMLElement).dataset.pageId!, e.intersectionRatio);
        let best: string | null = null;
        let bestR = 0;
        for (const [id, r] of ratios.current) {
          if (r > bestR) {
            bestR = r;
            best = id;
          }
        }
        if (best) setCurrentPage(best);
      },
      { root, threshold: [0, 0.1, 0.25, 0.5, 0.75, 1] },
    );
    const els = root.querySelectorAll<HTMLElement>("[data-page-slot]");
    els.forEach((el) => {
      near.observe(el);
      current.observe(el);
    });
    const r = ratios.current;
    return () => {
      near.disconnect();
      current.disconnect();
      r.clear();
    };
  }, [pages, setCurrentPage]);

  /* Scroll requests from thumbnails / search / navigation */
  useEffect(() => {
    if (!scrollRequest) return;
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-page-slot="${scrollRequest.pageId}"]`);
    el?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [scrollRequest]);

  /* Keep the same document position when zooming. */
  const prevZoom = useRef(zoom);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ratio = zoom / prevZoom.current;
    if (ratio !== 1) {
      el.scrollTop = el.scrollTop * ratio;
      el.scrollLeft = el.scrollLeft * ratio;
    }
    prevZoom.current = zoom;
  }, [zoom]);

  /* Ctrl/Cmd + wheel zoom */
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const z = useEditor.getState().zoom;
      setZoom(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [setZoom]);

  return (
    <div
      ref={scrollRef}
      id="main"
      tabIndex={-1}
      className="relative h-full overflow-auto bg-workspace outline-none"
      aria-label={t("editor.documentPages")}
    >
      <div className="flex min-w-fit flex-col items-center" style={{ padding: PADDING, gap: GAP }}>
        {pages.map((p, i) => (
          <div key={p.id} data-page-slot={p.id} data-page-id={p.id}>
            <PageView page={p} index={i} total={pages.length} scale={zoom} active={activeIds.has(p.id)} onEditTextClick={onEditTextClick} />
          </div>
        ))}
      </div>
    </div>
  );
}
