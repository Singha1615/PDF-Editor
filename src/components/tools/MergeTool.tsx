"use client";
import { useState } from "react";
import { Combine } from "lucide-react";
import { DropZone } from "@/components/home/DropZone";
import { SortableFileList, type ToolFile } from "./FileList";
import { readToolFile } from "./readToolFile";
import { Button } from "@/components/ui/Button";
import { Notice, ProgressBar, TextInput } from "@/components/ui/Fields";
import { mergePdfs } from "@/lib/pdf/tools";
import { downloadBytes, errorMessage, formatBytes, sanitizeFilename } from "@/utils/misc";
import { toast } from "@/stores/toast";
import { useT } from "@/lib/i18n";

export function MergeTool() {
  const t = useT();
  const [files, setFiles] = useState<ToolFile[]>([]);
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState<{ f: number; label: string } | null>(null);
  const [name, setName] = useState("merged");
  const [error, setError] = useState<string | null>(null);

  const add = async (list: File[]) => {
    setReading(true);
    const added: ToolFile[] = [];
    for (const f of list) {
      try {
        added.push(await readToolFile(f));
      } catch (e) {
        toast.error(errorMessage(e));
      }
    }
    setFiles((cur) => [...cur, ...added]);
    setReading(false);
  };

  const merge = async () => {
    setError(null);
    setProgress({ f: 0, label: t("merge.starting") });
    try {
      const out = await mergePdfs(
        files.map((f) => ({ name: f.name, bytes: f.bytes })),
        (f, label) => setProgress({ f, label }),
      );
      downloadBytes(out, `${sanitizeFilename(name || "merged")}.pdf`);
      toast.success(t("merge.done", { n: files.length, size: formatBytes(out.length) }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setProgress(null);
    }
  };

  const total = files.reduce((s, f) => s + f.pages, 0);
  return (
    <div className="flex flex-col gap-5">
      <DropZone multiple busy={reading} onFiles={add} title={t("merge.drop")} subtitle={t("merge.dropSub")} buttonLabel={t("merge.add")} />
      {files.length ? (
        <>
          <SortableFileList files={files} onChange={setFiles} />
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-64">
              <TextInput label={t("merge.outName")} value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <Button variant="primary" size="lg" icon={<Combine size={17} />} disabled={files.length < 2 || !!progress} onClick={merge}>
              {t("merge.button", { files: files.length, pages: total })}
            </Button>
          </div>
        </>
      ) : null}
      {progress ? <ProgressBar value={progress.f} label={progress.label} /> : null}
      {error ? <Notice kind="danger">{error}</Notice> : null}
      <Notice>
        {t("merge.note")}
      </Notice>
    </div>
  );
}
