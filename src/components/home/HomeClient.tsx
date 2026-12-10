"use client";
import Link from "next/link";
import { Combine, FileDown, PenLine, Scissors, ScanText, ShieldCheck, Signature, Stamp } from "lucide-react";
import { DropZone } from "./DropZone";
import { RecentProjects } from "./RecentProjects";
import { PasswordDialog } from "./PasswordDialog";
import { useOpenPdf } from "@/hooks/useOpenPdf";
import { useT } from "@/lib/i18n";

const TOOLS = [
  { href: "/tools/merge", icon: Combine, key: "merge" },
  { href: "/tools/split", icon: Scissors, key: "split" },
  { href: "/tools/compress", icon: FileDown, key: "compress" },
  { href: "/editor", icon: Signature, key: "sign" },
  { href: "/editor", icon: ScanText, key: "ocr" },
  { href: "/editor", icon: Stamp, key: "watermark" },
] as const;

export function HomeClient() {
  const { open, busy, passwordPrompt, submitPassword, cancelPassword } = useOpenPdf();
  const t = useT();

  return (
    <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-10">
      <section className="grid items-center gap-8 lg:grid-cols-[1fr_1.1fr]">
        <div>
          <p className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 text-xs font-medium text-muted">
            <ShieldCheck size={13} className="text-success" aria-hidden /> {t("home.pill")}
          </p>
          <h1 className="text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">{t("home.title")}</h1>
          <p className="mt-3 max-w-prose text-[15px] leading-relaxed text-muted">
            {t("home.lead")}
          </p>
          <ul className="mt-5 grid gap-2 text-sm text-muted sm:grid-cols-2">
            <li className="flex items-center gap-2">
              <PenLine size={15} className="text-accent" aria-hidden /> {t("home.f1")}
            </li>
            <li className="flex items-center gap-2">
              <Signature size={15} className="text-accent" aria-hidden /> {t("home.f2")}
            </li>
            <li className="flex items-center gap-2">
              <Combine size={15} className="text-accent" aria-hidden /> {t("home.f3")}
            </li>
            <li className="flex items-center gap-2">
              <ShieldCheck size={15} className="text-accent" aria-hidden /> {t("home.f4")}
            </li>
          </ul>
        </div>
        <DropZone busy={busy} onFiles={(files) => open(files[0])}>
          <p className="max-w-sm text-[11px] text-subtle">{t("home.dropNote")}</p>
        </DropZone>
      </section>

      <section aria-labelledby="tools-heading" className="mt-12">
        <h2 id="tools-heading" className="mb-3 text-lg font-semibold">
          {t("home.tools")}
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {TOOLS.map((tool) => (
            <li key={tool.key}>
              <Link
                href={tool.href}
                className="flex h-full items-start gap-3 rounded-lg border border-border bg-surface p-4 shadow-card transition-colors hover:border-accent/50"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
                  <tool.icon size={18} aria-hidden />
                </span>
                <span>
                  <span className="block text-sm font-semibold">{t(`home.tool.${tool.key}`)}</span>
                  <span className="mt-0.5 block text-[13px] text-muted">{t(`home.tool.${tool.key}.text`)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <RecentProjects />

      <PasswordDialog
        open={!!passwordPrompt}
        fileName={passwordPrompt?.file.name ?? ""}
        incorrect={!!passwordPrompt?.incorrect}
        onSubmit={submitPassword}
        onCancel={cancelPassword}
      />
    </main>
  );
}
