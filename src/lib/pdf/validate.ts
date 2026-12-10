import { t } from "@/lib/i18n";
/** Defensive checks for files the user opens. PDFs are untrusted input. */

export const MAX_PDF_BYTES = 300 * 1024 * 1024; // 300 MB
export const MAX_IMAGE_BYTES = 40 * 1024 * 1024; // 40 MB

export type ValidationResult = { ok: true } | { ok: false; error: string };

export function hasPdfHeader(bytes: Uint8Array): boolean {
  // The header must appear within the first 1024 bytes (ISO 32000 implementation note).
  const head = bytes.subarray(0, Math.min(1024, bytes.length));
  for (let i = 0; i + 4 < head.length; i++) {
    if (head[i] === 0x25 && head[i + 1] === 0x50 && head[i + 2] === 0x44 && head[i + 3] === 0x46 && head[i + 4] === 0x2d) {
      return true;
    }
  }
  return false;
}

export function validatePdfFile(file: { name: string; size: number; type?: string }): ValidationResult {
  const nameOk = /\.pdf$/i.test(file.name);
  const typeOk = !file.type || file.type === "application/pdf" || file.type === "application/x-pdf";
  if (!nameOk && !typeOk) return { ok: false, error: t("err.notPdf", { name: file.name }) };
  if (file.size === 0) return { ok: false, error: t("err.empty", { name: file.name }) };
  if (file.size > MAX_PDF_BYTES) {
    return {
      ok: false,
      error: t("err.tooBig", { name: file.name, size: (file.size / 1024 / 1024).toFixed(0), max: MAX_PDF_BYTES / 1024 / 1024 }),
    };
  }
  return { ok: true };
}

export function validatePdfBytes(name: string, bytes: Uint8Array): ValidationResult {
  if (!hasPdfHeader(bytes)) return { ok: false, error: t("err.noHeader", { name }) };
  return { ok: true };
}

export function detectImageType(bytes: Uint8Array): "image/png" | "image/jpeg" | null {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  return null;
}

export function validateImageFile(file: { name: string; size: number }): ValidationResult {
  if (file.size === 0) return { ok: false, error: t("err.empty", { name: file.name }) };
  if (file.size > MAX_IMAGE_BYTES) return { ok: false, error: t("err.imageTooBig", { name: file.name }) };
  return { ok: true };
}

export async function readFileBytes(file: Blob): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}
