/**
 * Interface translations (English, Thai, Khmer).
 *
 * English is the source dictionary. The Thai and Khmer dictionaries are typed as
 * Record<MessageKey, string>, so a missing translation is a TypeScript error.
 * `t()` works anywhere (stores, libraries, tests); React components use `useT()`
 * so they re-render when the language changes.
 */
import { create } from "zustand";
import { en, type MessageKey } from "./en";
import { th } from "./th";
import { km } from "./km";

export type Lang = "en" | "th" | "km";
export type { MessageKey };

export const LANGUAGES: { id: Lang; label: string; short: string; locale: string }[] = [
  { id: "en", label: "English", short: "EN", locale: "en-US" },
  { id: "th", label: "ไทย", short: "TH", locale: "th-TH" },
  { id: "km", label: "ខ្មែរ", short: "KM", locale: "km-KH" },
];

const DICTS: Record<Lang, Record<MessageKey, string>> = { en, th, km };
export const STORAGE_KEY = "lang";

export function isLang(v: unknown): v is Lang {
  return v === "en" || v === "th" || v === "km";
}

interface LangState {
  lang: Lang;
  setLang: (l: Lang) => void;
}

export const useLang = create<LangState>((set) => ({
  // Always "en" for the first (server-matching) render; LanguageSync applies the saved choice.
  lang: "en",
  setLang: (lang) => {
    set({ lang });
    if (typeof document !== "undefined") document.documentElement.lang = lang;
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // storage unavailable (private mode); the choice lasts for this page only
    }
  },
}));

export type Vars = Record<string, string | number>;

export function format(template: string, vars?: Vars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

export function translate(lang: Lang, key: MessageKey, vars?: Vars): string {
  return format(DICTS[lang][key] ?? en[key] ?? key, vars);
}

/** Translate with the current language. Safe outside React. */
export function t(key: MessageKey, vars?: Vars): string {
  return translate(useLang.getState().lang, key, vars);
}

/** Count-aware variant: uses `${key}_one` when n === 1 and that key exists. */
export function tn(key: MessageKey, n: number, vars?: Vars): string {
  const one = `${key}_one` as MessageKey;
  return t(n === 1 && one in en ? one : key, { n, ...vars });
}

export type TFunction = typeof t & { n: typeof tn; lang: Lang; locale: string };

function makeTranslator(lang: Lang): TFunction {
  const fn = ((key: MessageKey, vars?: Vars) => translate(lang, key, vars)) as TFunction;
  fn.n = (key, n, vars) => {
    const one = `${key}_one` as MessageKey;
    return translate(lang, n === 1 && one in en ? one : key, { n, ...vars });
  };
  fn.lang = lang;
  fn.locale = currentLocale(lang);
  return fn;
}

const TRANSLATORS: Record<Lang, TFunction> = { en: makeTranslator("en"), th: makeTranslator("th"), km: makeTranslator("km") };

/** Hook: returns a translator bound to the current language and re-renders on change. */
export function useT(): TFunction {
  return TRANSLATORS[useLang((s) => s.lang)];
}

export function currentLocale(lang: Lang = useLang.getState().lang): string {
  return LANGUAGES.find((l) => l.id === lang)!.locale;
}

/** Detect the initial language: saved choice, else the browser's preferred language. */
export function detectLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isLang(saved)) return saved;
  } catch {
    // ignore
  }
  for (const l of typeof navigator !== "undefined" ? navigator.languages ?? [navigator.language] : []) {
    const base = l?.toLowerCase().split("-")[0];
    if (isLang(base)) return base;
  }
  return "en";
}
