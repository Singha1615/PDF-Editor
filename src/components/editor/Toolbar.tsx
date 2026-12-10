"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import {
  ArrowUpRight,
  Circle,
  Download,
  FolderOpen,
  Highlighter,
  ImagePlus,
  Maximize,
  MessageSquare,
  Minus,
  MousePointer2,
  PanelLeft,
  PanelRight,
  PenLine,
  Pencil,
  Printer,
  Redo2,
  Save,
  Search,
  Signature,
  Square,
  SquareCheck,
  SquareDashed,
  TextCursorInput,
  TextSelect,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
  EyeOff,
  MoveHorizontal,
} from "lucide-react";
import type { Tool } from "@/types/editor";
import { useEditor } from "@/stores/editor";
import { IconButton } from "@/components/ui/Button";
import { Logo, ThemeToggle } from "@/components/ui/SiteChrome";
import { canRedo, canUndo } from "@/lib/history/history";
import { toast } from "@/stores/toast";
import { errorMessage } from "@/utils/misc";
import { insertImage, readImageFile } from "@/lib/editor/insert";
import { useT } from "@/lib/i18n";
import { LanguageSwitcher } from "@/components/ui/LanguageSwitcher";

const TOOLS: { id: Tool; key?: string; icon: React.ComponentType<{ size?: number }> }[] = [
  { id: "select", key: "V", icon: MousePointer2 },
  { id: "textSelect", key: "S", icon: TextSelect },
  { id: "text", key: "T", icon: Type },
  { id: "editText", key: "E", icon: Pencil },
  { id: "rect", key: "R", icon: Square },
  { id: "ellipse", key: "O", icon: Circle },
  { id: "line", key: "L", icon: Minus },
  { id: "arrow", key: "A", icon: ArrowUpRight },
  { id: "ink", key: "P", icon: PenLine },
  { id: "highlight", key: "H", icon: Highlighter },
  { id: "comment", key: "C", icon: MessageSquare },
  { id: "redact", key: "X", icon: EyeOff },
  { id: "formText", icon: TextCursorInput },
  { id: "formCheckbox", icon: SquareCheck },
];

export const TOOL_KEYS: Record<string, Tool> = Object.fromEntries(TOOLS.filter((t) => t.key).map((t) => [t.key!.toLowerCase(), t.id]));

function Divider() {
  return <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden />;
}

export function Toolbar({
  onDownload,
  onPrint,
  onOpen,
  onSignature,
  onToggleSearch,
  onToggleLeft,
  onToggleRight,
}: {
  onDownload: () => void;
  onPrint: () => void;
  onOpen: (f: File) => void;
  onSignature: () => void;
  onToggleSearch: () => void;
  onToggleLeft: () => void;
  onToggleRight: () => void;
}) {
  const name = useEditor((s) => s.projectName);
  const history = useEditor((s) => s.history);
  const zoom = useEditor((s) => s.zoom);
  const fitMode = useEditor((s) => s.fitMode);
  const tool = useEditor((s) => s.tool);
  const readOnly = useEditor((s) => !!s.readOnlyReason);
  const saveStatus = useEditor((s) => s.saveStatus);
  const { undo, redo, setZoom, setTool, flushSave, renameProject } = useEditor.getState();
  const t = useT();
  const openRef = useRef<HTMLInputElement>(null);
  const imageRef = useRef<HTMLInputElement>(null);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(name);

  return (
    <header className="flex flex-col border-b border-border bg-surface">
      {/* Row 1: file, history, zoom */}
      <div className="flex h-12 items-center gap-1 px-2">
        <Logo compact />
        <IconButton label={t("tb.togglePages")} onClick={onToggleLeft} className="lg:hidden">
          <PanelLeft size={17} />
        </IconButton>
        <div className="ml-1 hidden min-w-0 max-w-[260px] sm:block">
          {editingName ? (
            <input
              autoFocus
              aria-label={t("tb.docName")}
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onBlur={async () => {
                setEditingName(false);
                if (draftName.trim() && draftName !== name) {
                  try {
                    await renameProject(draftName);
                  } catch (e) {
                    toast.error(errorMessage(e));
                  }
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                if (e.key === "Escape") {
                  setDraftName(name);
                  setEditingName(false);
                }
              }}
              className="w-full rounded border border-accent bg-surface px-1.5 py-0.5 text-sm"
            />
          ) : (
            <button
              type="button"
              title={t("tb.rename")}
              onClick={() => {
                setDraftName(name);
                setEditingName(true);
              }}
              className="block max-w-full truncate rounded px-1.5 py-0.5 text-left text-sm font-medium hover:bg-surface-3"
            >
              {name}
            </button>
          )}
        </div>
        <Divider />
        <IconButton label={t("tb.open")} shortcut="Ctrl+O" onClick={() => openRef.current?.click()}>
          <FolderOpen size={17} />
        </IconButton>
        <input
          ref={openRef}
          type="file"
          accept="application/pdf,.pdf"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) onOpen(f);
          }}
        />
        <IconButton
          label={saveStatus === "saved" ? t("tb.saved") : t("tb.save")}
          shortcut="Ctrl+S"
          onClick={async () => {
            await flushSave();
            if (useEditor.getState().saveStatus !== "error") toast.success(t("tb.savedToast"));
          }}
        >
          <Save size={17} />
        </IconButton>
        <IconButton label={t("tb.download")} shortcut="Ctrl+Shift+S" onClick={onDownload} disabled={readOnly}>
          <Download size={17} />
        </IconButton>
        <IconButton label={t("tb.print")} shortcut="Ctrl+P" onClick={onPrint} disabled={readOnly}>
          <Printer size={17} />
        </IconButton>
        <Divider />
        <IconButton label={t("tb.undo")} shortcut="Ctrl+Z" onClick={undo} disabled={!canUndo(history) || readOnly}>
          <Undo2 size={17} />
        </IconButton>
        <IconButton label={t("tb.redo")} shortcut="Ctrl+Y" onClick={redo} disabled={!canRedo(history) || readOnly}>
          <Redo2 size={17} />
        </IconButton>
        <Divider />
        <IconButton label={t("tb.zoomOut")} shortcut="Ctrl+-" onClick={() => setZoom(zoom / 1.2)}>
          <ZoomOut size={17} />
        </IconButton>
        <label className="sr-only" htmlFor="zoom-select">
          {t("tb.zoomLevel")}
        </label>
        <select
          id="zoom-select"
          value={fitMode ?? String(Math.round(zoom * 100))}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "width" || v === "page") setZoom(zoom, v);
            else setZoom(parseInt(v, 10) / 100);
          }}
          className="h-8 w-[92px] rounded-md border border-border bg-surface px-1 text-[13px] tabular-nums"
        >
          {fitMode ? null : <option value={String(Math.round(zoom * 100))}>{Math.round(zoom * 100)}%</option>}
          <option value="width">{t("tb.fitWidth")}</option>
          <option value="page">{t("tb.fitPage")}</option>
          {[50, 75, 100, 125, 150, 200, 300, 400].map((z) => (
            <option key={z} value={z}>
              {z}%
            </option>
          ))}
        </select>
        <IconButton label={t("tb.zoomIn")} shortcut="Ctrl+=" onClick={() => setZoom(zoom * 1.2)}>
          <ZoomIn size={17} />
        </IconButton>
        <IconButton label={t("tb.fitWidth")} active={fitMode === "width"} onClick={() => setZoom(zoom, "width")} className="hidden md:inline-flex">
          <MoveHorizontal size={17} />
        </IconButton>
        <IconButton label={t("tb.fitPage")} active={fitMode === "page"} onClick={() => setZoom(zoom, "page")} className="hidden md:inline-flex">
          <Maximize size={16} />
        </IconButton>
        <Divider />
        <IconButton label={t("tb.search")} shortcut="Ctrl+F" onClick={onToggleSearch}>
          <Search size={17} />
        </IconButton>
        <div className="ml-auto flex items-center gap-1">
          <Link href="/tools" className="hidden rounded-md px-2 py-1 text-[13px] text-muted hover:bg-surface-3 hover:text-fg md:block">
            {t("tb.tools")}
          </Link>
          <LanguageSwitcher />
          <ThemeToggle />
          <IconButton label={t("tb.toggleProps")} onClick={onToggleRight} className="xl:hidden">
            <PanelRight size={17} />
          </IconButton>
        </div>
      </div>

      {/* Row 2: editing tools */}
      <div role="toolbar" aria-label={t("tb.editingTools")} className="flex h-11 items-center gap-0.5 overflow-x-auto border-t border-border px-2">
        {TOOLS.slice(0, 4).map((tl) => (
          <IconButton key={tl.id} label={t(`tool.${tl.id}`)} shortcut={tl.key} active={tool === tl.id} disabled={readOnly && tl.id !== "select" && tl.id !== "textSelect"} onClick={() => setTool(tl.id)}>
            <tl.icon size={17} />
          </IconButton>
        ))}
        <Divider />
        <IconButton label={t("tb.insertImage")} shortcut="I" disabled={readOnly} onClick={() => imageRef.current?.click()}>
          <ImagePlus size={17} />
        </IconButton>
        <input
          ref={imageRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            try {
              const { bytes, mime } = await readImageFile(f);
              await insertImage(bytes, mime);
            } catch (err) {
              toast.error(errorMessage(err));
            }
          }}
        />
        <IconButton label={t("tb.signature")} shortcut="G" disabled={readOnly} onClick={onSignature}>
          <Signature size={17} />
        </IconButton>
        <Divider />
        {TOOLS.slice(4, 12).map((tl) => (
          <IconButton key={tl.id} label={t(`tool.${tl.id}`)} shortcut={tl.key} active={tool === tl.id} disabled={readOnly} onClick={() => setTool(tl.id)}>
            <tl.icon size={17} />
          </IconButton>
        ))}
        <Divider />
        {TOOLS.slice(12).map((tl) => (
          <IconButton key={tl.id} label={t(`tool.${tl.id}`)} active={tool === tl.id} disabled={readOnly} onClick={() => setTool(tl.id)}>
            <tl.icon size={17} />
          </IconButton>
        ))}
        <span className="ml-2 hidden items-center gap-1 text-[11px] text-subtle lg:flex">
          <SquareDashed size={13} aria-hidden /> {t(`tool.${tool}`)}
        </span>
      </div>
    </header>
  );
}
