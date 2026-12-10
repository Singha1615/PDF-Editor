"use client";
import { AlertCircle, CheckCircle2, Loader2, CircleDot } from "lucide-react";
import { useEditor } from "@/stores/editor";
import { formatDate } from "@/utils/misc";
import { useT } from "@/lib/i18n";

export function StatusBar() {
  const pages = useEditor((s) => s.history.present.pages);
  const currentPageId = useEditor((s) => s.currentPageId);
  const zoom = useEditor((s) => s.zoom);
  const saveStatus = useEditor((s) => s.saveStatus);
  const saveError = useEditor((s) => s.saveError);
  const lastSavedAt = useEditor((s) => s.lastSavedAt);
  const label = useEditor((s) => s.history.presentLabel);
  const selected = useEditor((s) => s.selectedObjectIds.length);
  const scrollToPage = useEditor((s) => s.scrollToPage);
  const t = useT();
  const idx = Math.max(0, pages.findIndex((p) => p.id === currentPageId));

  const status = {
    saved: { icon: <CheckCircle2 size={13} className="text-success" />, text: lastSavedAt ? t("status.savedAt", { time: formatDate(lastSavedAt) }) : t("status.saved") },
    saving: { icon: <Loader2 size={13} className="animate-spin" />, text: t("status.saving") },
    unsaved: { icon: <CircleDot size={13} className="text-warning" />, text: t("status.unsaved") },
    error: { icon: <AlertCircle size={13} className="text-danger" />, text: t("status.error", { error: saveError ?? t("status.storageError") }) },
  }[saveStatus];

  return (
    <footer className="flex h-7 items-center gap-3 border-t border-border bg-surface px-3 text-[11.5px] text-muted" aria-label={t("status.label")}>
      <form
        className="flex items-center gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          const v = parseInt(new FormData(e.currentTarget).get("page") as string, 10);
          if (v >= 1 && v <= pages.length) scrollToPage(pages[v - 1].id);
        }}
      >
        <label htmlFor="page-input">{t("status.page")}</label>
        <input
          id="page-input"
          name="page"
          key={idx}
          defaultValue={idx + 1}
          inputMode="numeric"
          className="h-5 w-10 rounded border border-border bg-surface px-1 text-center tabular-nums"
        />
        <span>{t("status.of", { n: pages.length })}</span>
      </form>
      <span className="tabular-nums">{Math.round(zoom * 100)}%</span>
      {selected ? <span>{t("status.selected", { n: selected })}</span> : null}
      <span className="hidden truncate md:inline" title={t("status.lastAction")}>
        {label}
      </span>
      <span className="ml-auto flex items-center gap-1.5" role="status" aria-live="polite">
        {status.icon}
        <span className="max-w-[40vw] truncate">{status.text}</span>
      </span>
    </footer>
  );
}
