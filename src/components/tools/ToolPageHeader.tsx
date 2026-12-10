"use client";
import Link from "next/link";
import { Combine, FileDown, PenSquare, Scissors } from "lucide-react";
import { useT, type MessageKey } from "@/lib/i18n";

export function ToolPageHeader({ title, subtitle }: { title: MessageKey; subtitle: MessageKey }) {
  const t = useT();
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">{t(title)}</h1>
      <p className="mb-6 text-sm text-muted">{t(subtitle)}</p>
    </>
  );
}

const TOOLS = [
  { href: "/tools/merge", key: "merge", icon: Combine },
  { href: "/tools/split", key: "split", icon: Scissors },
  { href: "/tools/compress", key: "compress", icon: FileDown },
  { href: "/editor", key: "edit", icon: PenSquare },
] as const;

export function ToolsIndex() {
  const t = useT();
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">{t("tools.title")}</h1>
      <p className="mt-1 text-sm text-muted">{t("tools.subtitle")}</p>
      <ul className="mt-6 grid gap-3 sm:grid-cols-2">
        {TOOLS.map((tool) => (
          <li key={tool.href}>
            <Link href={tool.href} className="flex h-full gap-3 rounded-lg border border-border bg-surface p-4 shadow-card transition-colors hover:border-accent">
              <tool.icon size={22} className="mt-0.5 shrink-0 text-accent" aria-hidden />
              <span>
                <span className="block font-medium">{t(`tools.${tool.key}`)}</span>
                <span className="mt-1 block text-sm text-muted">{t(`tools.${tool.key}.text`)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
