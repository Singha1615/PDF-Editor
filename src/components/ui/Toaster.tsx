"use client";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { useToasts } from "@/stores/toast";
import { ConfirmHost } from "./Confirm";
import { useT } from "@/lib/i18n";

const styles = {
  info: { icon: Info, cls: "text-accent" },
  success: { icon: CheckCircle2, cls: "text-success" },
  warning: { icon: AlertTriangle, cls: "text-warning" },
  error: { icon: XCircle, cls: "text-danger" },
};

export function Toaster() {
  const toasts = useToasts((s) => s.toasts);
  const dismiss = useToasts((s) => s.dismiss);
  const tr = useT();
  return (
    <>
      <div
        aria-live="polite"
        aria-relevant="additions"
        className="pointer-events-none fixed bottom-4 right-4 z-[90] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2"
      >
        {toasts.map((t) => {
          const S = styles[t.kind];
          return (
            <div
              key={t.id}
              role={t.kind === "error" ? "alert" : "status"}
              className="pointer-events-auto flex items-start gap-2.5 rounded-lg border border-border bg-surface px-3.5 py-3 text-sm shadow-pop"
            >
              <S.icon size={18} className={`mt-0.5 shrink-0 ${S.cls}`} aria-hidden />
              <p className="flex-1 leading-snug">{t.message}</p>
              <button
                type="button"
                aria-label={tr("common.dismiss")}
                onClick={() => dismiss(t.id)}
                className="rounded p-0.5 text-muted hover:bg-surface-3"
              >
                <X size={15} />
              </button>
            </div>
          );
        })}
      </div>
      <ConfirmHost />
    </>
  );
}
