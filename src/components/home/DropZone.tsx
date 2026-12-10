"use client";
import { useRef, useState, type ReactNode } from "react";
import { FileUp } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Fields";
import { useT } from "@/lib/i18n";

export function DropZone({
  onFiles,
  multiple = false,
  busy = false,
  title,
  subtitle,
  buttonLabel,
  accept = "application/pdf,.pdf",
  children,
}: {
  onFiles: (files: File[]) => void;
  multiple?: boolean;
  busy?: boolean;
  title?: string;
  subtitle?: string;
  buttonLabel?: string;
  accept?: string;
  children?: ReactNode;
}) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const depth = useRef(0);

  return (
    <div
      onDragEnter={(e) => {
        e.preventDefault();
        depth.current++;
        setOver(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (!depth.current) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        depth.current = 0;
        setOver(false);
        const files = [...e.dataTransfer.files];
        if (files.length) onFiles(multiple ? files : files.slice(0, 1));
      }}
      className={`flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
        over ? "border-accent bg-accent-soft" : "border-border-strong bg-surface"
      }`}
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-accent-soft text-accent">
        {busy ? <Spinner size={22} /> : <FileUp size={24} aria-hidden />}
      </div>
      <div>
        <p className="text-base font-semibold">{busy ? t("drop.opening") : (title ?? t("drop.title"))}</p>
        <p className="mt-0.5 text-sm text-muted">{subtitle ?? t("drop.subtitle")}</p>
      </div>
      <Button variant="primary" size="lg" disabled={busy} onClick={() => input.current?.click()}>
        {buttonLabel ?? t("drop.button")}
      </Button>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
      {children}
    </div>
  );
}
