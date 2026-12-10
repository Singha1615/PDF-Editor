"use client";
import { useState } from "react";
import { Download, Scissors } from "lucide-react";
import { DropZone } from "@/components/home/DropZone";
import type { ToolFile } from "./FileList";
import { readToolFile } from "./readToolFile";
import { Button } from "@/components/ui/Button";
import { Notice, NumberInput, ProgressBar, TextInput } from "@/components/ui/Fields";
import { splitPdf } from "@/lib/pdf/tools";
import { downloadBytes, errorMessage, formatBytes, parsePageRanges, sanitizeFilename, stripPdfExtension } from "@/utils/misc";
import { toast } from "@/stores/toast";
import { useT } from "@/lib/i18n";

type Mode = "ranges" | "every";

export function SplitTool() {
  const t = useT();
  const [file, setFile] = useState<ToolFile | null>(null);
  const [mode, setMode] = useState<Mode>("ranges");
  const [ranges, setRanges] = useState("1-2, 3");
  const [every, setEvery] = useState(1);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ f: number; label: string } | null>(null);
  const [results, setResults] = useState<{ name: string; bytes: Uint8Array; label: string }[]>([]);
  const [error, setError] = useState<string | null>(null);

  const groups = (): number[][] => {
    if (!file) return [];
    if (mode === "every") {
      const n = Math.max(1, Math.floor(every));
      const out: number[][] = [];
      for (let i = 0; i < file.pages; i += n) out.push(Array.from({ length: Math.min(n, file.pages - i) }, (_, k) => i + k));
      return out;
    }
    return parsePageRanges(ranges, file.pages);
  };

  let preview: number[][] = [];
  let previewError: string | null = null;
  try {
    preview = groups();
  } catch (e) {
    previewError = errorMessage(e);
  }

  const run = async () => {
    if (!file) return;
    setError(null);
    setResults([]);
    setBusy(true);
    try {
      const g = groups();
      const parts = await splitPdf({ name: file.name, bytes: file.bytes }, g, (f, label) => setProgress({ f, label }));
      const base = sanitizeFilename(stripPdfExtension(file.name));
      setResults(
        parts.map((bytes, i) => {
          const pages = g[i];
          const range = pages.length === 1 ? `${pages[0] + 1}` : `${pages[0] + 1}-${pages[pages.length - 1] + 1}`;
          const label = pages.length === 1 ? t("split.page", { n: range }) : t("split.pagesRange", { a: pages[0] + 1, b: pages[pages.length - 1] + 1 });
          return { name: `${base}-p${range}.pdf`, bytes, label };
        }),
      );
      toast.success(t("split.created", { n: parts.length }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {!file ? (
        <DropZone
          busy={busy}
          onFiles={async (f) => {
            try {
              setFile(await readToolFile(f[0]));
              setResults([]);
            } catch (e) {
              toast.error(errorMessage(e));
            }
          }}
          title={t("split.drop")}
        />
      ) : (
        <div className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-2">
          <span className="text-sm">
            <span className="font-medium">{file.name}</span> · {t.n("common.pages", file.pages)} · {formatBytes(file.bytes.length)}
          </span>
          <Button size="sm" onClick={() => { setFile(null); setResults([]); }}>
            {t("common.chooseAnother")}
          </Button>
        </div>
      )}
      {file ? (
        <div className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
          <div role="radiogroup" aria-label={t("split.mode")} className="flex gap-2">
            <Button size="sm" variant={mode === "ranges" ? "primary" : "secondary"} role="radio" aria-checked={mode === "ranges"} onClick={() => setMode("ranges")}>
              {t("split.byRanges")}
            </Button>
            <Button size="sm" variant={mode === "every" ? "primary" : "secondary"} role="radio" aria-checked={mode === "every"} onClick={() => setMode("every")}>
              {t("split.everyN")}
            </Button>
          </div>
          {mode === "ranges" ? (
            <TextInput label={t("split.rangesLabel")} hint={t("split.rangesHint")} value={ranges} onChange={(e) => setRanges(e.target.value)} />
          ) : (
            <div className="w-40">
              <NumberInput label={t("split.perFile")} value={every} min={1} max={file.pages} onChange={setEvery} />
            </div>
          )}
          {previewError ? <p className="text-xs text-danger">{previewError}</p> : <p className="text-xs text-muted">{t("split.willCreate", { n: preview.length })}</p>}
          <div>
            <Button variant="primary" icon={<Scissors size={16} />} disabled={busy || !!previewError || !preview.length} onClick={run}>
              {t("split.button")}
            </Button>
          </div>
        </div>
      ) : null}
      {progress ? <ProgressBar value={progress.f} label={progress.label} /> : null}
      {error ? <Notice kind="danger">{error}</Notice> : null}
      {results.length ? (
        <ul className="flex flex-col gap-2">
          {results.map((r) => (
            <li key={r.name} className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-2 text-sm">
              <span>
                {r.name} <span className="text-xs text-subtle">({formatBytes(r.bytes.length)})</span>
              </span>
              <Button size="sm" icon={<Download size={14} />} onClick={() => downloadBytes(r.bytes, r.name)}>
                {t("common.download")}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
