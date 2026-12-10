"use client";
import { useState } from "react";
import type { DocPage, FontFamilyId } from "@/types/editor";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { ColorInput, Notice, NumberInput, SelectInput, TextArea, Toggle } from "@/components/ui/Fields";
import { FONT_FAMILIES } from "@/lib/pdf/fonts";
import { buildReplacement, type TextEditAnalysis } from "@/lib/pdf/textEdit";
import { useEditor } from "@/stores/editor";
import { useT } from "@/lib/i18n";

export function ReplaceTextDialog({ page, analysis, onClose }: { page: DocPage; analysis: TextEditAnalysis; onClose: () => void }) {
  const t = useT();
  const [text, setText] = useState(analysis.item.str);
  const [family, setFamily] = useState<FontFamilyId>(analysis.guessedFamily);
  const [size, setSize] = useState(Math.round(analysis.item.size * 10) / 10);
  const [bold, setBold] = useState(analysis.bold);
  const [italic, setItalic] = useState(analysis.italic);
  const [color, setColor] = useState(analysis.textColor);
  const [cover, setCover] = useState(analysis.background);
  const [secure, setSecure] = useState(false);

  const apply = () => {
    const objs = buildReplacement(page, analysis, { text, family, size, bold, italic, color, cover, secureRemove: secure });
    useEditor.getState().addObjects(objs, t("hist.replaceText"));
    useEditor.getState().setTool("select");
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t("rt.title")}
      description={t("rt.desc")}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" onClick={apply} disabled={!analysis.supported}>
            {t("rt.replace")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div>
          <p className="mb-1 text-xs font-medium text-muted">{t("rt.original")}</p>
          <p className="rounded-md border border-border bg-surface-2 px-2 py-1.5 font-mono text-[13px]">{analysis.item.str}</p>
        </div>
        <TextArea label={t("rt.replacement")} value={text} onChange={(e) => setText(e.target.value)} rows={2} />
        <div className="grid gap-3 sm:grid-cols-3">
          <SelectInput
            label={t("common.font")}
            value={family}
            onChange={(e) => setFamily(e.target.value as FontFamilyId)}
            options={FONT_FAMILIES.map((f) => ({ value: f.id, label: t(`font.${f.id}`) }))}
          />
          <NumberInput label={t("common.size")} value={size} onChange={setSize} min={2} max={400} step={0.5} suffix="pt" />
          <ColorInput label={t("rt.textColour")} value={color} onChange={setColor} />
        </div>
        <div className="flex flex-wrap gap-4">
          <Toggle label={t("common.bold")} checked={bold} onChange={setBold} />
          <Toggle label={t("common.italic")} checked={italic} onChange={setItalic} />
          <ColorInput label={t("rt.coverColour")} value={cover} onChange={setCover} />
        </div>
        <Toggle
          label={t("rt.secure")}
          checked={secure}
          onChange={setSecure}
          description={t("rt.secureDesc")}
        />
        <Notice kind="warning">
          <p className="mb-1 font-medium">{t("rt.limitations")}</p>
          <ul className="list-disc pl-4">
            {analysis.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Notice>
      </div>
    </Modal>
  );
}
