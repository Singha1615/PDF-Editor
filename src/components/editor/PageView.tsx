"use client";
import { memo, useEffect, useRef, useState } from "react";
import type { DocPage, Rotation } from "@/types/editor";
import { useEditor } from "@/stores/editor";
import { pageToViewMatrix, applyMatrix, viewSize, totalRotation } from "@/lib/pdf/coordinates";
import { getPdfPage, renderPageInto } from "@/lib/pdf/render";
import { FabricLayer } from "./FabricLayer";
import { formatPageNumber, pageNumberPlacement } from "@/lib/pdf/decorations";
import { getPdfJs } from "@/lib/pdf/pdfjs";
import type { TextLayer } from "pdfjs-dist";
import { t, useT } from "@/lib/i18n";

interface Props {
  page: DocPage;
  index: number;
  total: number;
  scale: number;
  /** Render canvases only when near the viewport. */
  active: boolean;
  onEditTextClick: (page: DocPage, pt: { x: number; y: number }) => void;
}

function PdfCanvas({ page, scale, rotation }: { page: DocPage; scale: number; rotation: Rotation }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let handle: { cancel: () => void } | null = null;
    const canvas = ref.current!;
    (async () => {
      try {
        const pdfPage = await getPdfPage(page);
        if (cancelled) return;
        const h = renderPageInto(pdfPage, page, canvas, scale, rotation);
        handle = h;
        await h.promise;
        if (!cancelled) {
          setReady(true);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message || t("editor.pageRenderError"));
      }
    })();
    return () => {
      cancelled = true;
      handle?.cancel();
    };
  }, [page, scale, rotation]);
  useEffect(() => {
    const canvas = ref.current;
    return () => {
      // Free the backing store when the page scrolls out of range.
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, []);
  return (
    <>
      <canvas ref={ref} className="absolute inset-0 block" aria-hidden style={{ zIndex: 1 }} />
      {!ready && !error ? <div className="absolute inset-0 animate-pulse bg-surface-3/50" style={{ zIndex: 0 }} /> : null}
      {error ? (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-danger" style={{ zIndex: 1 }}>
          {error}
        </div>
      ) : null}
    </>
  );
}

function PdfTextLayer({ page, scale, rotation }: { page: DocPage; scale: number; rotation: Rotation }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let layer: TextLayer | null = null;
    let cancelled = false;
    const el = ref.current!;
    el.innerHTML = "";
    (async () => {
      const pdfPage = await getPdfPage(page);
      if (!pdfPage || cancelled) return;
      const { TextLayer } = await getPdfJs();
      const viewport = pdfPage.getViewport({ scale, rotation });
      layer = new TextLayer({ textContentSource: pdfPage.streamTextContent(), container: el, viewport });
      await layer.render().catch(() => undefined);
    })();
    return () => {
      cancelled = true;
      layer?.cancel();
      el.innerHTML = "";
    };
  }, [page, scale, rotation]);
  return <div ref={ref} className="textLayer" />;
}

function Decorations({ page, index, total, scale, rotation }: { page: DocPage; index: number; total: number; scale: number; rotation: Rotation }) {
  const wm = useEditor((s) => s.history.present.watermark);
  const pn = useEditor((s) => s.history.present.pageNumbers);
  const size = viewSize(page, scale, rotation);
  const label = pn.enabled ? formatPageNumber(pn, index, total) : "";
  // Approximate width for preview placement (Helvetica average glyph width ≈ 0.5em).
  const approxWidth = label.length * pn.fontSize * 0.5;
  const pnPos = pn.enabled ? pageNumberPlacement(page, pn, approxWidth).view : null;
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" style={{ zIndex: 2 }} aria-hidden>
      {wm.enabled && wm.text ? (
        <div
          className="absolute left-1/2 top-1/2 whitespace-nowrap font-bold"
          style={{
            transform: `translate(-50%, -50%) rotate(${-wm.rotation}deg)`,
            fontSize: wm.fontSize * scale,
            color: wm.color,
            opacity: wm.opacity,
            fontFamily: "Helvetica, Arial, sans-serif",
          }}
        >
          {wm.text}
        </div>
      ) : null}
      {pnPos ? (
        <div
          className="absolute whitespace-nowrap"
          style={{
            left: (pnPos.x / viewSize(page, 1, rotation).width) * size.width,
            top: (pnPos.y / viewSize(page, 1, rotation).height) * size.height,
            transform: "translate(-50%, -50%)",
            fontSize: pn.fontSize * scale,
            color: pn.color,
            fontFamily: "Helvetica, Arial, sans-serif",
          }}
        >
          {label}
        </div>
      ) : null}
    </div>
  );
}

function SearchHighlights({ page, scale, rotation }: { page: DocPage; scale: number; rotation: Rotation }) {
  const hits = useEditor((s) => s.search.hits);
  const index = useEditor((s) => s.search.index);
  const m = pageToViewMatrix(page, scale, rotation);
  const mine = hits.map((h, i) => ({ h, i })).filter(({ h }) => h.pageId === page.id);
  if (!mine.length) return null;
  return (
    <div className="pointer-events-none absolute inset-0" style={{ zIndex: 4 }} aria-hidden>
      {mine.flatMap(({ h, i }) =>
        h.boxes.map((b, j) => {
          const p1 = applyMatrix(m, { x: b.x, y: b.y });
          const p2 = applyMatrix(m, { x: b.x + b.width, y: b.y + b.height });
          return (
            <div
              key={`${i}-${j}`}
              className={`absolute rounded-[2px] ${i === index ? "bg-orange-400/50 ring-2 ring-orange-500" : "bg-yellow-300/45"}`}
              style={{
                left: Math.min(p1.x, p2.x),
                top: Math.min(p1.y, p2.y),
                width: Math.abs(p2.x - p1.x),
                height: Math.abs(p2.y - p1.y),
                mixBlendMode: "multiply",
              }}
            />
          );
        }),
      )}
    </div>
  );
}

export const PageView = memo(function PageView({ page, index, total, scale, active, onEditTextClick }: Props) {
  const rotation = totalRotation(page);
  const size = viewSize(page, scale, rotation);
  const tool = useEditor((s) => s.tool);
  const isCurrent = useEditor((s) => s.currentPageId === page.id);
  const tr = useT();

  return (
    <div
      data-page-id={page.id}
      role="group"
      aria-label={tr("editor.pageOf", { n: index + 1, total })}
      className={`relative mx-auto bg-white shadow-card ring-1 ${isCurrent ? "ring-accent/40" : "ring-black/5"}`}
      style={{ width: size.width, height: size.height, ["--total-scale-factor" as string]: scale }}
    >
      {active ? (
        <>
          <PdfCanvas page={page} scale={scale} rotation={rotation} />
          <Decorations page={page} index={index} total={total} scale={scale} rotation={rotation} />
          {tool === "textSelect" ? <PdfTextLayer page={page} scale={scale} rotation={rotation} /> : null}
          <FabricLayer page={page} scale={scale} rotation={rotation} onPageClick={(pt) => onEditTextClick(page, pt)} />
          <SearchHighlights page={page} scale={scale} rotation={rotation} />
        </>
      ) : (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-subtle">Page {index + 1}</div>
      )}
    </div>
  );
});
