"use client";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { FileText, GripVertical, X } from "lucide-react";
import { formatBytes } from "@/utils/misc";
import { useT } from "@/lib/i18n";

export interface ToolFile {
  id: string;
  name: string;
  bytes: Uint8Array;
  pages: number;
}

function Row({ f, index, onRemove }: { f: ToolFile; index: number; onRemove: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: f.id });
  const t = useT();
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center gap-3 rounded-md border border-border bg-surface px-3 py-2 ${isDragging ? "shadow-pop" : ""}`}
    >
      <span {...attributes} {...listeners} aria-label={t("merge.reorder", { name: f.name })} className="cursor-grab rounded p-0.5 text-subtle hover:text-fg">
        <GripVertical size={16} />
      </span>
      <span className="w-5 text-right text-xs tabular-nums text-subtle">{index + 1}</span>
      <FileText size={18} className="text-accent" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{f.name}</span>
        <span className="text-[11px] text-subtle">
          {t.n("common.pages", f.pages)} · {formatBytes(f.bytes.length)}
        </span>
      </span>
      <button type="button" aria-label={t("merge.remove", { name: f.name })} onClick={onRemove} className="rounded p-1 text-muted hover:bg-surface-3 hover:text-danger">
        <X size={16} />
      </button>
    </li>
  );
}

export function SortableFileList({ files, onChange }: { files: ToolFile[]; onChange: (f: ToolFile[]) => void }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = files.findIndex((f) => f.id === e.active.id);
    const to = files.findIndex((f) => f.id === e.over!.id);
    onChange(arrayMove(files, from, to));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={files.map((f) => f.id)} strategy={verticalListSortingStrategy}>
        <ul className="flex flex-col gap-2">
          {files.map((f, i) => (
            <Row key={f.id} f={f} index={i} onRemove={() => onChange(files.filter((x) => x.id !== f.id))} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}
