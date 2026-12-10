"use client";
import { useState } from "react";
import { Copy, ScanText } from "lucide-react";
import { useEditor } from "@/stores/editor";
import { recognizePage, type OcrLanguage } from "@/lib/ocr/ocr";
import { Button } from "@/components/ui/Button";
import { Notice, ProgressBar, SelectInput, Toggle } from "@/components/ui/Fields";
import { toast } from "@/stores/toast";
import { errorMessage } from "@/utils/misc";
import { useT } from "@/lib/i18n";

export function OcrPanel() {
  const pages = useEditor((s) => s.history.present.pages);
  const currentPageId = useEditor((s) => s.currentPageId);
  const ocr = useEditor((s) => s.ocr);
  const layerPages = useEditor((s) => s.history.present.ocrLayerPages);
  const readOnly = useEditor((s) => !!s.readOnlyReason);
  const t = useT();
  const [lang, setLang] = useState<OcrLanguage>("eng+tha");
  const [busy, setBusy] = useState<{ label: string; p: number } | null>(null);

  const page = pages.find((p) => p.id === currentPageId) ?? pages[0];
  const result = page ? ocr[page.id] : undefined;
  const pageNo = page ? pages.indexOf(page) + 1 : 0;

  const run = async (targets: typeof pages) => {
    try {
      for (let i = 0; i < targets.length; i++) {
        const pg = targets[i];
        const n = pages.indexOf(pg) + 1;
        const r = await recognizePage(pg, lang, (p, status) =>
          setBusy({ label: t("ocr.progress", { n, i: i + 1, total: targets.length, status }), p: (i + Math.min(1, p)) / targets.length }),
        );
        useEditor.getState().setOcrResult(r);
      }
      toast.success(targets.length > 1 ? t("ocr.doneMany", { n: targets.length }) : t("ocr.doneOne"));
    } catch (e) {
      toast.error(t("ocr.failed", { error: errorMessage(e) }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Notice>
        {t("ocr.intro")}
      </Notice>
      <SelectInput
        label={t("ocr.language")}
        value={lang}
        onChange={(e) => setLang(e.target.value as OcrLanguage)}
        options={[
          { value: "eng+tha", label: t("ocr.lang.engtha") },
          { value: "eng", label: t("ocr.lang.eng") },
          { value: "tha", label: t("ocr.lang.tha") },
        ]}
      />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" icon={<ScanText size={14} />} disabled={!!busy || !page} onClick={() => page && run([page])}>
          {t("ocr.recognisePage", { n: pageNo })}
        </Button>
        <Button size="sm" disabled={!!busy} onClick={() => run(pages)}>
          {t("ocr.allPages", { n: pages.length })}
        </Button>
      </div>
      <p className="text-[11px] leading-snug text-subtle">
        {t("ocr.download")}
      </p>
      {busy ? <ProgressBar value={busy.p} label={busy.label} /> : null}

      {result && page ? (
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold">{t("ocr.resultTitle", { n: pageNo })}</p>
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted hover:bg-surface-3"
              onClick={() => navigator.clipboard.writeText(result.text).then(() => toast.success(t("common.copied")))}
            >
              <Copy size={12} /> {t("common.copy")}
            </button>
          </div>
          <p className="text-[11px] text-subtle">
            {t("ocr.stats", {
              words: result.words.length,
              conf: result.words.length ? Math.round(result.words.reduce((s, w) => s + w.confidence, 0) / result.words.length) : 0,
              lang: result.language,
            })}
          </p>
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-md border border-dashed border-border bg-surface-2 p-2 font-sans text-[12px] leading-relaxed">
            {result.text || t("ocr.noText")}
          </pre>
          <Toggle
            label={t("ocr.layer")}
            checked={layerPages.includes(page.id)}
            disabled={readOnly}
            onChange={(on) => useEditor.getState().toggleOcrLayer(page.id, on)}
            description={t("ocr.layerNote")}
          />
        </div>
      ) : null}
    </div>
  );
}
