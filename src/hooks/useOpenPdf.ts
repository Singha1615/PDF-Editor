"use client";
import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { useEditor } from "@/stores/editor";
import { PdfPasswordError } from "@/lib/pdf/pdfjs";
import { toast } from "@/stores/toast";
import { errorMessage } from "@/utils/misc";

/** Open a local PDF: validates, prompts for a password if needed, stores it and goes to the editor. */
export function useOpenPdf() {
  const router = useRouter();
  const openNewFile = useEditor((s) => s.openNewFile);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ file: File; incorrect: boolean } | null>(null);

  const open = useCallback(
    async (file: File, password?: string) => {
      setBusy(true);
      try {
        const id = await openNewFile(file, password);
        setPending(null);
        router.push(`/editor?project=${encodeURIComponent(id)}`);
      } catch (e) {
        if (e instanceof PdfPasswordError) {
          setPending({ file, incorrect: e.incorrect });
        } else {
          setPending(null);
          toast.error(errorMessage(e));
        }
      } finally {
        setBusy(false);
      }
    },
    [openNewFile, router],
  );

  return {
    open,
    busy,
    passwordPrompt: pending,
    submitPassword: (pw: string) => pending && open(pending.file, pw),
    cancelPassword: () => setPending(null),
  };
}
