"use client";
import { memo, useEffect, useRef, useState } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Copy, FilePlus2, FileDown, Plus, RotateCcw, RotateCw, Trash2, GripVertical } from "lucide-react";
import type { DocPage } from "@/types/editor";
import { useEditor } from "@/stores/editor";
import { totalRotation } from "@/lib/pdf/coordinates";
import { getPdfPage, renderPageInto } from "@/lib/pdf/render";
import { IconButton } from "@/components/ui/Button";
import { confirmAction } from "@/components/ui/Confirm";
import { toast } from "@/stores/toast";
import { errorMessage } from "@/utils/misc";
import { useT } from "@/lib/i18n";

const THUMB_W = 116;

const Thumbnail = memo(function Thumbnail({ page }: { page: DocPage }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const rotation = totalRotation(page);
  const swap = rotation % 180 !== 0;
  const w = swap ? page.height : page.width;
  const h = swap ? page.width : page.height;
  const scale = THUMB_W / w;

  useEffect(() => {
    const el = wrap.current!;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: "300px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let handle: { cancel: () => void } | null = null;
    const canvas = ref.current!;
    getPdfPage(page).then((pp) => {
      if (cancelled) return;
      handle = renderPageInto(pp, page, canvas, scale, rotation, Math.min(2, window.devicePixelRatio || 1));
    });
    return () => {
      cancelled = true;
      handle?.cancel();
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [visible, page, scale, rotation]);

  return (
    <div ref={wrap} className="relative bg-white shadow-sm ring-1 ring-black/10" style={{ width: THUMB_W, height: h * scale }}>
      <canvas ref={ref} className="block" aria-hidden />
    </div>
  );
});

function SortableThumb({
  page,
  index,
  selected,
  current,
  onSelect,
}: {
  page: DocPage;
  index: number;
  selected: boolean;
  current: boolean;
  onSelect: (e: React.MouseEvent | React.KeyboardEvent) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: page.id });
  const t = useT();
  const objectCount = useEditor((s) => s.history.present.objects[page.id]?.length ?? 0);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, zIndex: isDragging ? 10 : undefined }}
      className={`group relative flex flex-col items-center gap-1 rounded-md p-2 ${isDragging ? "opacity-70" : ""} ${
        selected ? "bg-accent-soft" : current ? "bg-surface-3" : "hover:bg-surface-3"
      }`}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-label={t(selected ? "side.pageSelected" : "side.pageLabel", { n: index + 1 })}
        aria-current={current ? "page" : undefined}
        className={`rounded-sm outline-offset-2 ${selected ? "ring-2 ring-accent" : ""}`}
      >
        <Thumbnail page={page} />
      </button>
      <span className="flex items-center gap-1 text-[11px] tabular-nums text-muted">
        {index + 1}
        {objectCount ? <span className="rounded bg-accent px-1 text-[10px] text-accent-fg" title={t("side.edits", { n: objectCount })}>{objectCount}</span> : null}
      </span>
      <span
        {...attributes}
        {...listeners}
        aria-label={t("side.reorder", { n: index + 1 })}
        className="absolute left-0.5 top-2 cursor-grab rounded p-0.5 text-subtle opacity-0 hover:bg-surface hover:text-fg focus-visible:opacity-100 group-hover:opacity-100"
      >
        <GripVertical size={14} />
      </span>
    </li>
  );
}

export function Sidebar({ onExtract }: { onExtract: (pageIds: string[]) => void }) {
  const pages = useEditor((s) => s.history.present.pages);
  const selected = useEditor((s) => s.selectedPageIds);
  const currentPageId = useEditor((s) => s.currentPageId);
  const readOnly = useEditor((s) => !!s.readOnlyReason);
  const { setSelectedPages, scrollToPage, movePage, rotatePages, deletePages, duplicatePages, insertBlankPage, insertPdfPages } = useEditor.getState();
  const t = useT();
  const anchor = useRef<string | null>(null);
  const insertRef = useRef<HTMLInputElement>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const targets = selected.length ? selected : currentPageId ? [currentPageId] : [];
  const currentIndex = pages.findIndex((p) => p.id === currentPageId);

  const onSelect = (page: DocPage, e: React.MouseEvent | React.KeyboardEvent) => {
    const multi = e.ctrlKey || e.metaKey;
    if (e.shiftKey && anchor.current) {
      const a = pages.findIndex((p) => p.id === anchor.current);
      const b = pages.findIndex((p) => p.id === page.id);
      const [s, t] = a < b ? [a, b] : [b, a];
      setSelectedPages(pages.slice(s, t + 1).map((p) => p.id));
    } else if (multi) {
      setSelectedPages(selected.includes(page.id) ? selected.filter((i) => i !== page.id) : [...selected, page.id]);
      anchor.current = page.id;
    } else {
      setSelectedPages([page.id]);
      anchor.current = page.id;
    }
    scrollToPage(page.id);
  };

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = pages.findIndex((p) => p.id === e.active.id);
    const to = pages.findIndex((p) => p.id === e.over!.id);
    movePage(from, to);
  };

  const doDelete = async () => {
    if (!targets.length) return;
    if (targets.length >= pages.length) {
      toast.warning(t("side.keepOne"));
      return;
    }
    const ok = await confirmAction({
      title: targets.length > 1 ? t("side.deleteMany", { n: targets.length }) : t("side.deleteOne"),
      message: t("side.deleteMsg"),
      confirmLabel: t("common.delete"),
      danger: true,
    });
    if (ok) deletePages(targets);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-border px-2 py-1.5">
        <h2 className="px-1 text-xs font-semibold uppercase tracking-wide text-muted">{t("side.pages")}</h2>
        <span className="text-[11px] text-subtle">{selected.length > 1 ? t("side.selected", { n: selected.length }) : ""}</span>
      </div>
      <div role="toolbar" aria-label={t("side.actions")} className="flex flex-wrap items-center gap-0.5 border-b border-border px-1.5 py-1">
        <IconButton label={t("side.insertBlank")} disabled={readOnly} onClick={() => insertBlankPage(Math.max(0, currentIndex))}>
          <Plus size={16} />
        </IconButton>
        <IconButton label={t("side.insertPdf")} disabled={readOnly} onClick={() => insertRef.current?.click()}>
          <FilePlus2 size={16} />
        </IconButton>
        <IconButton label={t("side.duplicate")} disabled={readOnly || !targets.length} onClick={() => duplicatePages(targets)}>
          <Copy size={16} />
        </IconButton>
        <IconButton label={t("side.rotateLeft")} disabled={readOnly || !targets.length} onClick={() => rotatePages(targets, -90)}>
          <RotateCcw size={16} />
        </IconButton>
        <IconButton label={t("side.rotateRight")} disabled={readOnly || !targets.length} onClick={() => rotatePages(targets, 90)}>
          <RotateCw size={16} />
        </IconButton>
        <IconButton label={t("side.extract")} disabled={readOnly || !targets.length} onClick={() => onExtract(targets)}>
          <FileDown size={16} />
        </IconButton>
        <IconButton label={t("side.delete")} disabled={readOnly || !targets.length} onClick={doDelete} className="hover:text-danger">
          <Trash2 size={16} />
        </IconButton>
        <input
          ref={insertRef}
          type="file"
          accept="application/pdf,.pdf"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            try {
              await insertPdfPages(f, currentIndex + 1);
              toast.success(t("side.inserted", { name: f.name }));
            } catch (err) {
              toast.error(errorMessage(err));
            }
          }}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1 py-2">
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={pages.map((p) => p.id)} strategy={verticalListSortingStrategy}>
            <ul className="flex flex-col gap-1" aria-label={t("side.thumbnails")}>
              {pages.map((p, i) => (
                <SortableThumb
                  key={p.id}
                  page={p}
                  index={i}
                  selected={selected.includes(p.id)}
                  current={p.id === currentPageId}
                  onSelect={(e) => onSelect(p, e)}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      </div>
      <p className="border-t border-border px-2 py-1.5 text-[10.5px] leading-snug text-subtle">{t("side.help")}</p>
    </div>
  );
}
