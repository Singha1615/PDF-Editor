"use client";
import { useState } from "react";
import { Lock } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { TextInput } from "@/components/ui/Fields";
import { useT } from "@/lib/i18n";

export function PasswordDialog({
  open,
  fileName,
  incorrect,
  onSubmit,
  onCancel,
}: {
  open: boolean;
  fileName: string;
  incorrect: boolean;
  onSubmit: (password: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [pw, setPw] = useState("");
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={t("pw.title")}
      size="sm"
      description={
        <span className="inline-flex items-center gap-1.5">
          <Lock size={13} aria-hidden /> {t("pw.protected", { name: fileName || t("pw.thisDocument") })}
        </span>
      }
      footer={
        <>
          <Button onClick={onCancel}>{t("common.cancel")}</Button>
          <Button variant="primary" type="submit" form="pw-form" disabled={!pw}>
            {t("common.open")}
          </Button>
        </>
      }
    >
      <form
        id="pw-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (pw) onSubmit(pw);
          setPw("");
        }}
        className="flex flex-col gap-3"
      >
        <TextInput label={t("common.password")} type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="off" />
        {incorrect ? <p className="text-xs text-danger">{t("pw.incorrect")}</p> : null}
        <p className="text-xs text-muted">
          {t("pw.note")}
        </p>
      </form>
    </Modal>
  );
}
