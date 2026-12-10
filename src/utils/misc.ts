import { currentLocale, t } from "@/lib/i18n";
export function uid(prefix = ""): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
      : Math.random().toString(36).slice(2, 18);
  return prefix ? `${prefix}_${rand}` : rand;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 ? 0 : 1)} ${units[i]}`;
}

export function formatDate(ts: number): string {
  return new Date(ts).toLocaleString(currentLocale(), {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Parse "#rgb" / "#rrggbb" into 0..1 components. Invalid input falls back to black. */
export function hexToRgb01(hex: string): { r: number; g: number; b: number } {
  let h = hex.trim().replace(/^#/, "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return { r: 0, g: 0, b: 0 };
  const n = parseInt(h, 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number) {
  let t: ReturnType<typeof setTimeout> | undefined;
  const debounced = (...args: A) => {
    if (t) clearTimeout(t);
    t = setTimeout(() => {
      t = undefined;
      fn(...args);
    }, ms);
  };
  debounced.flush = (...args: A) => {
    if (t) clearTimeout(t);
    t = undefined;
    fn(...args);
  };
  debounced.cancel = () => {
    if (t) clearTimeout(t);
    t = undefined;
  };
  return debounced;
}

/** Trigger a browser download of in-memory data. The object URL is revoked afterwards. */
export function downloadBytes(data: Uint8Array | Blob, filename: string, mime = "application/pdf") {
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function stripPdfExtension(name: string): string {
  return name.replace(/\.pdf$/i, "");
}

export function sanitizeFilename(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").trim();
  return cleaned.length ? cleaned.slice(0, 150) : "document";
}

/** Parse a page range string like "1-3, 5, 8-" (1-based, inclusive) into zero-based indices. */
export function parsePageRanges(input: string, pageCount: number): number[][] {
  const groups: number[][] = [];
  const parts = input
    .split(/[,;]/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length) throw new Error(t("err.rangeEmpty"));
  for (const part of parts) {
    const m = /^(\d*)\s*(?:-\s*(\d*))?$/.exec(part);
    if (!m || (m[1] === "" && (m[2] === undefined || m[2] === ""))) {
      throw new Error(t("err.rangeInvalid", { part }));
    }
    const isRange = part.includes("-");
    const start = m[1] === "" ? 1 : parseInt(m[1], 10);
    const end = isRange ? (m[2] === "" || m[2] === undefined ? pageCount : parseInt(m[2], 10)) : start;
    if (start < 1 || end < 1 || start > pageCount || end > pageCount) {
      throw new Error(t("err.rangeOutside", { part, n: pageCount }));
    }
    if (end < start) throw new Error(t("err.rangeBackwards", { part }));
    const group: number[] = [];
    for (let i = start; i <= end; i++) group.push(i - 1);
    groups.push(group);
  }
  return groups;
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  return t("common.unknownError");
}
