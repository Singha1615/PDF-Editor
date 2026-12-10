"use client";
import { useEffect, useState } from "react";
import { useEditor } from "@/stores/editor";
import { registry } from "@/lib/pdf/registry";
import { Notice, SelectInput, TextInput, Toggle, Spinner } from "@/components/ui/Fields";
import { isWinAnsiEncodable } from "@/lib/pdf/fonts";
import { useT } from "@/lib/i18n";

interface FieldInfo {
  name: string;
  type: "text" | "checkbox" | "radiobutton" | "combobox" | "listbox" | "other";
  value: string | boolean | string[];
  options: string[];
  page: number;
  readOnly: boolean;
}

interface RawField {
  type?: string;
  value?: unknown;
  defaultValue?: unknown;
  exportValues?: string;
  items?: { exportValue: string; displayValue: string }[];
  page?: number;
  editable?: boolean;
  readOnly?: boolean;
}

function normalize(name: string, widgets: RawField[]): FieldInfo {
  const first = widgets[0] ?? {};
  const t = first.type;
  const type: FieldInfo["type"] =
    t === "text" || t === "checkbox" || t === "radiobutton" || t === "combobox" || t === "listbox" ? t : "other";
  let options: string[] = [];
  let value: FieldInfo["value"] = "";
  if (type === "radiobutton") {
    options = widgets.map((w) => w.exportValues).filter((x): x is string => !!x);
    value = typeof first.value === "string" && first.value !== "Off" ? first.value : "";
  } else if (type === "checkbox") {
    value = typeof first.value === "string" ? first.value !== "Off" && first.value !== "" : !!first.value;
  } else if (type === "combobox" || type === "listbox") {
    options = (first.items ?? []).map((i) => i.displayValue);
    value = Array.isArray(first.value) ? (first.value as string[]) : String(first.value ?? "");
  } else {
    value = String(first.value ?? "");
  }
  return { name, type, value, options, page: (first.page ?? 0) + 1, readOnly: first.editable === false || !!first.readOnly };
}

export function FormsPanel() {
  const primary = useEditor((s) => s.primarySourceId);
  const values = useEditor((s) => s.history.present.formValues);
  const readOnly = useEditor((s) => !!s.readOnlyReason);
  const setValue = useEditor((s) => s.setFormValue);
  const t = useT();
  const [fields, setFields] = useState<FieldInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const doc = primary ? registry.getDoc(primary) : undefined;
      if (!doc) {
        setFields([]);
        return;
      }
      try {
        const raw = (await doc.getFieldObjects()) as unknown;
        const entries: [string, RawField[]][] =
          raw instanceof Map ? [...(raw as Map<string, RawField[]>).entries()] : raw ? Object.entries(raw as Record<string, RawField[]>) : [];
        const list = entries.map(([n, w]) => normalize(n, w)).filter((f) => f.type !== "other");
        if (!cancelled) setFields(list);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [primary]);

  if (error) return <Notice kind="danger">{t("forms.readError", { error })}</Notice>;
  if (!fields) return <Spinner />;
  if (!fields.length) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">{t("forms.none")}</p>
        <Notice>{t("forms.addHint")}</Notice>
      </div>
    );
  }

  const current = (f: FieldInfo) => (f.name in values ? values[f.name] : f.value);

  return (
    <div className="flex flex-col gap-3">
      <Notice>
        {t("forms.note")}
      </Notice>
      {fields.map((f) => {
        const v = current(f);
        const label = t("forms.fieldLabel", { name: f.name, page: f.page });
        const disabled = readOnly || f.readOnly;
        if (f.type === "checkbox") return <Toggle key={f.name} label={label} checked={v === true} disabled={disabled} onChange={(x) => setValue(f.name, x)} />;
        if (f.type === "radiobutton" || f.type === "combobox" || f.type === "listbox") {
          return (
            <SelectInput
              key={f.name}
              label={label}
              disabled={disabled}
              value={Array.isArray(v) ? v[0] ?? "" : String(v ?? "")}
              onChange={(e) => setValue(f.name, f.type === "listbox" ? [e.target.value] : e.target.value)}
              options={[{ value: "", label: t("common.none") }, ...f.options.map((o) => ({ value: o, label: o }))]}
            />
          );
        }
        const s = String(v ?? "");
        return (
          <div key={f.name}>
            <TextInput label={label} value={s} disabled={disabled} onChange={(e) => setValue(f.name, e.target.value)} />
            {!isWinAnsiEncodable(s) ? <p className="mt-1 text-[11px] text-subtle">{t("forms.nonLatin")}</p> : null}
          </div>
        );
      })}
    </div>
  );
}
