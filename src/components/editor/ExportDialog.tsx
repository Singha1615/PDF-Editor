"use client";
import { useState } from "react";
import { Download, Lock } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Notice, ProgressBar, TextInput, Toggle } from "@/components/ui/Fields";
import { useEditor } from "@/stores/editor";
import { exportCurrentDocument } from "@/lib/editor/actions";
import { downloadBytes, errorMessage, formatBytes, sanitizeFilename, stripPdfExtension } from "@/utils/misc";
import { toast } from "@/stores/toast";
import { useT } from "@/lib/i18n";

export function ExportDialog({ open, onClose, pageIds }: { open: boolean; onClose: () => void; pageIds?: string[] }) {
  const projectName = useEditor((s) => s.projectName);
  const t = useT();
  const hasRedactions = useEditor((s) => Object.values(s.history.present.objects).some((l) => l.some((o) => o.type === "redact")));
  const defaultName = `${stripPdfExtension(projectName || "document")}${pageIds ? "-extract" : "-edited"}`;
  const [name, setName] = useState(defaultName);
  const [protect, setProtect] = useState(false);
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ f: number; label: string } | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const mismatch = protect && pw !== pw2;
  const run = async () => {
    setBusy(true);
    setError(null);
    setWarnings([]);
    try {
      const res = await exportCurrentDocument({
        pageIds,
        password: protect ? { user: pw } : undefined,
        onProgress: (f, label) => setProgress({ f, label }),
      });
      downloadBytes(res.bytes, `${sanitizeFilename(name || defaultName)}.pdf`);
      setWarnings(res.warnings);
      toast.success(t(protect ? "export.doneProtected" : "export.done", { size: formatBytes(res.bytes.length) }));
      if (!res.warnings.length) onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy}
      title={pageIds ? t.n("export.extractTitle", pageIds.length) : t("export.title")}
      description={t("export.desc")}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {warnings.length ? t("common.close") : t("common.cancel")}
          </Button>
          <Button variant="primary" icon={<Download size={15} />} onClick={run} disabled={busy || (protect && (!pw || mismatch))}>
            {busy ? t("export.exporting") : t("common.download")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextInput label={t("export.fileName")} value={name} onChange={(e) => setName(e.target.value)} />
        <div className="rounded-md border border-border p-3">
          <Toggle
            label={t("export.protect")}
            checked={protect}
            onChange={setProtect}
            description={t("export.protectDesc")}
          />
          {protect ? (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <TextInput label={t("common.password")} type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
              <TextInput label={t("export.confirmPw")} type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" />
              {mismatch && pw2 ? <p className="text-xs text-danger sm:col-span-2">{t("export.mismatch")}</p> : null}
              <p className="flex items-start gap-1.5 text-[11px] text-subtle sm:col-span-2">
                <Lock size={12} className="mt-0.5 shrink-0" /> {t("export.pwNote")}
              </p>
            </div>
          ) : null}
        </div>
        {hasRedactions ? (
          <Notice kind="warning">
            {t("export.redactNote")}
          </Notice>
        ) : null}
        {progress ? <ProgressBar value={progress.f} label={progress.label} /> : null}
        {error ? <Notice kind="danger">{error}</Notice> : null}
        {warnings.length ? (
          <Notice kind="warning">
            <p className="font-medium">{t("export.notes")}</p>
            <ul className="mt-1 list-disc pl-4">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </Notice>
        ) : null}
      </div>
    </Modal>
  );
}
