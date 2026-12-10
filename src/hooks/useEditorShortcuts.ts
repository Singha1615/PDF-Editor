"use client";
import { useEffect } from "react";
import { useEditor } from "@/stores/editor";
import { TOOL_KEYS } from "@/components/editor/Toolbar";
import { findObject } from "@/lib/pdf/model";
import type { EditObject } from "@/types/editor";
import { uid } from "@/utils/misc";
import { t } from "@/lib/i18n";

let clipboard: EditObject[] = [];

function isTyping(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

export function useEditorShortcuts(handlers: { onDownload: () => void; onPrint: () => void; onSearch: () => void; onOpen: () => void; onSignature: () => void; onImage: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useEditor.getState();
      const mod = e.ctrlKey || e.metaKey;
      const typing = isTyping(e.target);
      const k = e.key.toLowerCase();

      if (mod && k === "s") {
        e.preventDefault();
        if (e.shiftKey) handlers.onDownload();
        else void s.flushSave();
        return;
      }
      if (mod && k === "p") {
        e.preventDefault();
        handlers.onPrint();
        return;
      }
      if (mod && k === "f") {
        e.preventDefault();
        handlers.onSearch();
        return;
      }
      if (mod && k === "o") {
        e.preventDefault();
        handlers.onOpen();
        return;
      }
      if (mod && (k === "=" || k === "+")) {
        e.preventDefault();
        s.setZoom(s.zoom * 1.2);
        return;
      }
      if (mod && k === "-") {
        e.preventDefault();
        s.setZoom(s.zoom / 1.2);
        return;
      }
      if (mod && k === "0") {
        e.preventDefault();
        s.setZoom(1);
        return;
      }
      if (typing) return;

      if (mod && k === "z") {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
        return;
      }
      if (mod && k === "y") {
        e.preventDefault();
        s.redo();
        return;
      }
      if (mod && k === "d") {
        e.preventDefault();
        s.duplicateSelected();
        return;
      }
      if (mod && k === "c") {
        const model = s.history.present;
        clipboard = s.selectedObjectIds.map((id) => findObject(model, id)).filter((o): o is EditObject => !!o).map((o) => structuredClone(o));
        return;
      }
      if (mod && k === "v" && clipboard.length) {
        e.preventDefault();
        const pageId = s.currentPageId ?? s.history.present.pages[0]?.id;
        if (!pageId) return;
        const pasted = clipboard.map((o) => ({ ...structuredClone(o), id: uid("obj"), pageId, x: o.x + 12, y: o.y + 12 }));
        clipboard = pasted.map((o) => structuredClone(o));
        s.addObjects(pasted, t("hist.paste"));
        return;
      }
      if (mod && k === "a" && s.selectionPageId === null && s.currentPageId) {
        e.preventDefault();
        const ids = (s.history.present.objects[s.currentPageId] ?? []).map((o) => o.id);
        s.setSelection(ids.length ? s.currentPageId : null, ids);
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && s.selectedObjectIds.length) {
        e.preventDefault();
        s.deleteObjects(s.selectedObjectIds);
        return;
      }
      if (e.key === "Escape") {
        s.setSelection(null, []);
        s.setTool("select");
        return;
      }
      if (e.key.startsWith("Arrow") && s.selectedObjectIds.length) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        const model = s.history.present;
        s.updateObjects(
          s.selectedObjectIds
            .map((id) => findObject(model, id))
            .filter((o): o is EditObject => !!o && !o.locked)
            .map((o) => ({ id: o.id, patch: { x: o.x + dx, y: o.y + dy } })),
          t("hist.nudge"),
          `nudge:${s.selectedObjectIds.join()}`,
        );
        return;
      }
      if (!mod && !e.altKey) {
        if (k === "i") return handlers.onImage();
        if (k === "g") return handlers.onSignature();
        const tool = TOOL_KEYS[k];
        if (tool && !s.readOnlyReason) s.setTool(tool);
        if (e.key === "PageDown" || e.key === "PageUp") {
          const pages = s.history.present.pages;
          const i = pages.findIndex((p) => p.id === s.currentPageId);
          const next = pages[Math.min(pages.length - 1, Math.max(0, i + (e.key === "PageDown" ? 1 : -1)))];
          if (next) {
            e.preventDefault();
            s.scrollToPage(next.id);
          }
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handlers]);
}
