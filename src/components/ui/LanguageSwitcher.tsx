"use client";
import { useEffect } from "react";
import { Languages } from "lucide-react";
import { LANGUAGES, detectLang, useLang, useT, type Lang } from "@/lib/i18n";

/** Applies the saved / browser language after hydration and keeps <html lang> in sync. */
export function LanguageSync() {
  const lang = useLang((s) => s.lang);
  useEffect(() => {
    const initial = detectLang();
    if (initial !== useLang.getState().lang) useLang.getState().setLang(initial);
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return null;
}

export function LanguageSwitcher() {
  const lang = useLang((s) => s.lang);
  const setLang = useLang((s) => s.setLang);
  const t = useT();
  return (
    <label className="relative inline-flex h-8 items-center gap-1 rounded-md px-1.5 text-muted hover:bg-surface-3 hover:text-fg" title={t("lang.label")}>
      <Languages size={16} aria-hidden />
      <span className="sr-only">{t("lang.label")}</span>
      <select
        value={lang}
        onChange={(e) => setLang(e.target.value as Lang)}
        className="cursor-pointer appearance-none bg-transparent pr-1 text-[13px] font-medium text-fg focus:outline-none [&>option]:bg-surface"
      >
        {LANGUAGES.map((l) => (
          <option key={l.id} value={l.id} lang={l.id}>
            {l.label}
          </option>
        ))}
      </select>
    </label>
  );
}
