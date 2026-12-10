"use client";
import { PDFDocument, EncryptedPDFError } from "pdf-lib";
import { validatePdfBytes, validatePdfFile, readFileBytes } from "@/lib/pdf/validate";
import { uid } from "@/utils/misc";
import type { ToolFile } from "./FileList";
import { t } from "@/lib/i18n";

/** Read and validate a PDF for the standalone tools (pdf-lib only; encrypted files are rejected). */
export async function readToolFile(file: File): Promise<ToolFile> {
  const v = validatePdfFile(file);
  if (!v.ok) throw new Error(v.error);
  const bytes = await readFileBytes(file);
  const vb = validatePdfBytes(file.name, bytes);
  if (!vb.ok) throw new Error(vb.error);
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    return { id: uid("f"), name: file.name, bytes, pages: doc.getPageCount() };
  } catch (e) {
    if (e instanceof EncryptedPDFError || (e as Error)?.name === "EncryptedPDFError") {
      throw new Error(t("err.encryptedTool", { name: file.name }));
    }
    throw new Error(t("err.unreadable", { name: file.name }));
  }
}
