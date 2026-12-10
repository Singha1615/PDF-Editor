"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Moon, Sun, ShieldCheck } from "lucide-react";
import { useT, type MessageKey } from "@/lib/i18n";
import { LanguageSwitcher } from "./LanguageSwitcher";

export function Logo({ compact = false }: { compact?: boolean }) {
  const t = useT();
  return (
    <Link href="/" className="flex items-center gap-2 rounded-md font-semibold tracking-tight text-fg" aria-label={t("site.home")}>
      <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden>
        <rect x="5" y="2" width="20" height="26" rx="3" fill="var(--accent)" />
        <path d="M19 2v6a2 2 0 0 0 2 2h4" fill="none" stroke="var(--surface)" strokeWidth="2" />
        <path d="M10 15h10M10 19h10M10 23h6" stroke="var(--accent-fg)" strokeWidth="2" strokeLinecap="round" />
        <circle cx="25" cy="25" r="5.5" fill="var(--surface)" stroke="var(--accent)" strokeWidth="2" />
        <path d="M22.8 25l1.6 1.6 3-3.2" fill="none" stroke="var(--accent)" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      {compact ? null : <span className="text-[15px]">{t("site.name")}</span>}
    </Link>
  );
}

export function ThemeToggle() {
  const t = useT();
  const [dark, setDark] = useState(false);
  useEffect(() => {
    // Read the class the inline theme script applied before paint.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDark(document.documentElement.classList.contains("dark"));
  }, []);
  const toggle = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("theme", next ? "dark" : "light");
    } catch {
      // storage may be unavailable
    }
  };
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={dark ? t("theme.toLight") : t("theme.toDark")}
      title={dark ? t("theme.light") : t("theme.dark")}
      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-surface-3 hover:text-fg"
    >
      {dark ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}

const NAV: { href: string; label: MessageKey }[] = [
  { href: "/", label: "nav.home" },
  { href: "/editor", label: "nav.editor" },
  { href: "/tools", label: "nav.tools" },
  { href: "/privacy", label: "nav.privacy" },
];

export function SiteHeader() {
  const path = usePathname();
  const t = useT();
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-surface/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4">
        <Logo />
        <nav aria-label={t("nav.main")} className="ml-2 hidden items-center gap-1 sm:flex">
          {NAV.map((n) => {
            const active = n.href === "/" ? path === "/" : path.startsWith(n.href);
            return (
              <Link
                key={n.href}
                href={n.href}
                aria-current={active ? "page" : undefined}
                className={`rounded-md px-2.5 py-1.5 text-sm ${active ? "bg-surface-3 font-medium text-fg" : "text-muted hover:bg-surface-3 hover:text-fg"}`}
              >
                {t(n.label)}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden items-center gap-1.5 rounded-full bg-success-soft px-2.5 py-1 text-xs font-medium text-success md:inline-flex">
            <ShieldCheck size={14} aria-hidden /> {t("site.badge")}
          </span>
          <LanguageSwitcher />
          <ThemeToggle />
        </div>
      </div>
      <nav aria-label={t("nav.main")} className="flex gap-1 overflow-x-auto border-t border-border px-3 py-1.5 sm:hidden">
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} className="rounded-md px-2.5 py-1 text-sm text-muted hover:bg-surface-3">
            {t(n.label)}
          </Link>
        ))}
      </nav>
    </header>
  );
}

export function SiteFooter() {
  const t = useT();
  return (
    <footer className="mt-auto border-t border-border bg-surface">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
        <p>{t("site.footer")}</p>
        <div className="flex gap-4">
          <Link href="/privacy" className="hover:text-fg">
            {t("site.footerPrivacy")}
          </Link>
          <Link href="/tools" className="hover:text-fg">
            {t("nav.tools")}
          </Link>
          <a href="/fonts/OFL-Sarabun.txt" className="hover:text-fg">
            {t("site.fontLicenses")}
          </a>
        </div>
      </div>
    </footer>
  );
}
