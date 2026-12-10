"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useEditor } from "@/stores/editor";
import { runSearch } from "@/lib/editor/actions";
import { IconButton } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Fields";
import { useT } from "@/lib/i18n";

export function SearchBar({ onClose }: { onClose: () => void }) {
  const search = useEditor((s) => s.search);
  const pages = useEditor((s) => s.history.present.pages);
  const t = useT();
  const [q, setQ] = useState(search.query);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      if (q !== useEditor.getState().search.query) runSearch(q);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const go = (delta: number) => {
    const s = useEditor.getState();
    const n = s.search.hits.length;
    if (!n) return;
    const index = (s.search.index + delta + n) % n;
    s.setSearch({ index });
    s.scrollToPage(s.search.hits[index].pageId);
  };

  const hit = search.hits[search.index];
  const pageNo = hit ? pages.findIndex((p) => p.id === hit.pageId) + 1 : 0;

  return (
    <div role="search" className="absolute right-4 top-3 z-30 flex w-[min(420px,calc(100%-2rem))] flex-col gap-1 rounded-lg border border-border bg-surface p-2 shadow-pop">
      <div className="flex items-center gap-1">
        <label htmlFor="pdf-search" className="sr-only">
          {t("search.label")}
        </label>
        <input
          id="pdf-search"
          ref={input}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") go(e.shiftKey ? -1 : 1);
            if (e.key === "Escape") onClose();
          }}
          placeholder={t("search.placeholder")}
          className="h-8 min-w-0 flex-1 rounded-md border border-border bg-surface px-2 text-[13px] focus:border-accent focus:outline-none"
        />
        <span className="w-16 text-center text-[11px] tabular-nums text-muted" aria-live="polite">
          {search.running ? <Spinner size={12} /> : search.hits.length ? `${search.index + 1}/${search.hits.length}` : q ? "0" : ""}
        </span>
        <IconButton label={t("search.prev")} shortcut="Shift+Enter" onClick={() => go(-1)} disabled={!search.hits.length}>
          <ChevronUp size={16} />
        </IconButton>
        <IconButton label={t("search.next")} shortcut="Enter" onClick={() => go(1)} disabled={!search.hits.length}>
          <ChevronDown size={16} />
        </IconButton>
        <IconButton
          label={t("search.close")}
          onClick={() => {
            runSearch("");
            onClose();
          }}
        >
          <X size={16} />
        </IconButton>
      </div>
      {hit ? (
        <p className="truncate px-1 text-[11px] text-muted">
          {t("search.hit", { n: pageNo, snippet: hit.snippet })}
        </p>
      ) : null}
      <p className="px-1 text-[10.5px] text-subtle">{t("search.note")}</p>
    </div>
  );
}
