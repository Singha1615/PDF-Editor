"use client";
import { useState } from "react";
import { Download, FileDown } from "lucide-react";
import { DropZone } from "@/components/home/DropZone";
import type { ToolFile } from "./FileList";
import { readToolFile } from "./readToolFile";
import { Button } from "@/components/ui/Button";
import { Notice, NumberInput, ProgressBar, Slider, Toggle } from "@/components/ui/Fields";
import { compressPdf, type CompressReport } from "@/lib/pdf/tools";
import { downloadBytes, errorMessage, formatBytes, sanitizeFilename, stripPdfExtension } from "@/utils/misc";
import { toast } from "@/stores/toast";
import { useT } from "@/lib/i18n";

/** Decode a JPEG in the browser, optionally downscale, and re-encode it. */
async function reencodeJpeg(bytes: Uint8Array, opts: { quality: number; maxDimension: number; gray: boolean }) {
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: "image/jpeg" }));
  const k = Math.min(1, opts.maxDimension / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k));
  const h = Math.max(1, Math.round(bmp.height * k));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  if (opts.gray) ctx.filter = "grayscale(1)";
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", opts.quality));
  canvas.width = canvas.height = 0;
  if (!blob) return null;
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width: w, height: h };
}

export function CompressTool() {
  const t = useT();
  const [file, setFile] = useState<ToolFile | null>(null);
  const [lossless, setLossless] = useState(true);
  const [images, setImages] = useState(false);
  const [quality, setQuality] = useState(0.75);
  const [maxDim, setMaxDim] = useState(2000);
  const [progress, setProgress] = useState<{ f: number; label: string } | null>(null);
  const [result, setResult] = useState<{ bytes: Uint8Array; report: CompressReport } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    if (!file) return;
    setError(null);
    setResult(null);
    try {
      const r = await compressPdf(
        { name: file.name, bytes: file.bytes },
        { deflateUncompressed: lossless, jpeg: images ? { quality, maxDimension: maxDim } : null, reencodeJpeg },
        (f, label) => setProgress({ f, label }),
      );
      setResult(r);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setProgress(null);
    }
  };

  const saved = result ? result.report.originalSize - result.report.finalSize : 0;
  return (
    <div className="flex flex-col gap-5">
      {!file ? (
        <DropZone
          onFiles={async (f) => {
            try {
              setFile(await readToolFile(f[0]));
            } catch (e) {
              toast.error(errorMessage(e));
            }
          }}
          title={t("compress.drop")}
        />
      ) : (
        <div className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-2 text-sm">
          <span>
            <span className="font-medium">{file.name}</span> · {formatBytes(file.bytes.length)}
          </span>
          <Button size="sm" onClick={() => { setFile(null); setResult(null); }}>
            {t("common.chooseAnother")}
          </Button>
        </div>
      )}

      <div className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <Toggle
          label={t("compress.lossless")}
          checked={lossless}
          onChange={setLossless}
          description={t("compress.losslessDesc")}
        />
        <Toggle
          label={t("compress.images")}
          checked={images}
          onChange={setImages}
          description={t("compress.imagesDesc")}
        />
        {images ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Slider label={t("compress.quality")} value={quality} min={0.3} max={0.95} onChange={setQuality} />
            <NumberInput label={t("compress.maxDim")} value={maxDim} min={400} max={6000} step={100} suffix="px" onChange={setMaxDim} />
          </div>
        ) : null}
        <div>
          <Button variant="primary" icon={<FileDown size={16} />} disabled={!file || !!progress || (!lossless && !images)} onClick={run}>
            {t("compress.button")}
          </Button>
        </div>
      </div>

      {progress ? <ProgressBar value={progress.f} label={progress.label} /> : null}
      {error ? <Notice kind="danger">{error}</Notice> : null}
      {result && file ? (
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
          <p className="text-sm">
            {formatBytes(result.report.originalSize)} → <strong>{formatBytes(result.report.finalSize)}</strong>{" "}
            {saved > 0 ? (
              <span className="text-success">{t("compress.smaller", { pct: Math.round((saved / result.report.originalSize) * 100) })}</span>
            ) : (
              <span className="text-warning">{t("compress.noReduction")}</span>
            )}
          </p>
          <ul className="list-disc pl-5 text-xs text-muted">
            <li>{t("compress.streams", { n: result.report.streamsDeflated })}</li>
            <li>{t("compress.reencoded", { n: result.report.imagesRecompressed })}</li>
            {result.report.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          <div>
            <Button
              icon={<Download size={15} />}
              onClick={() => downloadBytes(result.bytes, `${sanitizeFilename(stripPdfExtension(file.name))}-compressed.pdf`)}
              disabled={saved <= 0}
            >
              {t("compress.download")}
            </Button>
          </div>
        </div>
      ) : null}

      <Notice kind="warning">
        <p className="mb-1 font-medium">{t("compress.canCannot")}</p>
        <ul className="list-disc pl-4">
          <li>{t("compress.l1")}</li>
          <li>{t("compress.l2")}</li>
          <li>{t("compress.l3")}</li>
          <li>{t("compress.l4")}</li>
        </ul>
      </Notice>
    </div>
  );
}
