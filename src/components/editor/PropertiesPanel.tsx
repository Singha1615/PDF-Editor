"use client";
import { useEffect, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownToLine,
  ArrowUpToLine,
  Bold,
  ChevronDown,
  ChevronUp,
  Copy,
  Italic,
  Lock,
  Trash2,
  Underline,
  Unlock,
} from "lucide-react";
import type {
  CommentObject,
  EditObject,
  FontFamilyId,
  FormFieldObject,
  ImageObject,
  InkObject,
  LineObject,
  PageNumberPosition,
  ShapeObject,
  TextObject,
} from "@/types/editor";
import { useEditor } from "@/stores/editor";
import { findObject } from "@/lib/pdf/model";
import { FONT_FAMILIES, fontInfo, isWinAnsiEncodable } from "@/lib/pdf/fonts";
import { ColorInput, Notice, NumberInput, SelectInput, Slider, TextArea, TextInput, Toggle } from "@/components/ui/Fields";
import { Button, IconButton } from "@/components/ui/Button";
import { OcrPanel } from "./OcrPanel";
import { t as tr, useT, type MessageKey } from "@/lib/i18n";
import { FormsPanel } from "./FormsPanel";

type Tab = "properties" | "document" | "forms" | "ocr";

const typeLabel = (type: EditObject["type"]) => tr(`obj.${type}` as MessageKey);

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-b border-border px-3 py-3 last:border-b-0">
      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted">{title}</h3>
      {children}
    </section>
  );
}

function useUpdate(obj: EditObject) {
  const update = useEditor((s) => s.updateObjects);
  return (patch: Partial<EditObject>, key: string) =>
    update([{ id: obj.id, patch }], tr("hist.edit", { what: typeLabel(obj.type) }), `prop:${obj.id}:${key}`);
}

function TextProps({ o }: { o: TextObject }) {
  const up = useUpdate(o);
  const t = useT();
  const latinOnly = !fontInfo(o.fontFamily).unicode;
  return (
    <>
      <TextArea label={t("common.text")} value={o.text} rows={3} onChange={(e) => up({ text: e.target.value }, "text")} />
      {latinOnly && !isWinAnsiEncodable(o.text) ? (
        <Notice kind="warning">{t("props.latinOnlyWarn", { font: t(`font.${o.fontFamily}`) })}</Notice>
      ) : null}
      <SelectInput
        label={t("common.font")}
        value={o.fontFamily}
        onChange={(e) => up({ fontFamily: e.target.value as FontFamilyId }, "font")}
        options={FONT_FAMILIES.map((f) => ({ value: f.id, label: tr(`font.${f.id}`) }))}
      />
      <div className="grid grid-cols-2 gap-2">
        <NumberInput label={t("common.size")} value={o.fontSize} min={2} max={500} step={0.5} suffix="pt" onChange={(v) => up({ fontSize: v }, "size")} />
        <NumberInput label={t("props.lineHeight")} value={o.lineHeight} min={0.8} max={3} step={0.05} onChange={(v) => up({ lineHeight: v }, "lh")} />
      </div>
      <ColorInput label={t("common.colour")} value={o.color} onChange={(v) => up({ color: v }, "color")} />
      <div className="flex items-center gap-1" role="group" aria-label={t("props.textStyle")}>
        <IconButton label={t("common.bold")} active={o.bold} onClick={() => up({ bold: !o.bold }, "bold")}>
          <Bold size={15} />
        </IconButton>
        <IconButton label={t("common.italic")} active={o.italic} onClick={() => up({ italic: !o.italic }, "italic")}>
          <Italic size={15} />
        </IconButton>
        <IconButton label={t("common.underline")} active={o.underline} onClick={() => up({ underline: !o.underline }, "underline")}>
          <Underline size={15} />
        </IconButton>
        <span className="mx-1 h-5 w-px bg-border" />
        <IconButton label={t("props.alignLeft")} active={o.align === "left"} onClick={() => up({ align: "left" }, "align")}>
          <AlignLeft size={15} />
        </IconButton>
        <IconButton label={t("props.alignCenter")} active={o.align === "center"} onClick={() => up({ align: "center" }, "align")}>
          <AlignCenter size={15} />
        </IconButton>
        <IconButton label={t("props.alignRight")} active={o.align === "right"} onClick={() => up({ align: "right" }, "align")}>
          <AlignRight size={15} />
        </IconButton>
      </div>
    </>
  );
}

function ShapeProps({ o }: { o: ShapeObject }) {
  const up = useUpdate(o);
  const t = useT();
  if (o.type === "redact") {
    return (
      <>
        <Notice kind="warning">
          {t("props.redactNote")}
        </Notice>
        <ColorInput label={t("props.fillColour")} value={o.fill ?? "#000000"} onChange={(v) => up({ fill: v }, "fill")} />
      </>
    );
  }
  if (o.type === "highlight") {
    return <ColorInput label={t("props.highlightColour")} value={o.fill ?? "#ffeb3b"} onChange={(v) => up({ fill: v }, "fill")} />;
  }
  return (
    <>
      <Toggle label={t("props.outline")} checked={!!o.stroke} onChange={(on) => up({ stroke: on ? "#1f6feb" : null }, "stroke-on")} />
      {o.stroke ? (
        <div className="grid grid-cols-2 gap-2">
          <ColorInput label={t("props.outlineColour")} value={o.stroke} onChange={(v) => up({ stroke: v }, "stroke")} />
          <NumberInput label={t("common.width")} value={o.strokeWidth} min={0.25} max={40} step={0.25} suffix="pt" onChange={(v) => up({ strokeWidth: v }, "sw")} />
        </div>
      ) : null}
      <Toggle label={t("props.fill")} checked={!!o.fill} onChange={(on) => up({ fill: on ? "#cfe0ff" : null }, "fill-on")} />
      {o.fill ? <ColorInput label={t("props.fillColour")} value={o.fill} onChange={(v) => up({ fill: v }, "fill")} /> : null}
    </>
  );
}

function StrokeProps({ o }: { o: LineObject | InkObject }) {
  const up = useUpdate(o);
  const t = useT();
  return (
    <div className="grid grid-cols-2 gap-2">
      <ColorInput label={t("common.colour")} value={o.stroke} onChange={(v) => up({ stroke: v }, "stroke")} />
      <NumberInput label={t("common.width")} value={o.strokeWidth} min={0.25} max={40} step={0.25} suffix="pt" onChange={(v) => up({ strokeWidth: v }, "sw")} />
    </div>
  );
}

function ImageProps({ o }: { o: ImageObject }) {
  const up = useUpdate(o);
  const t = useT();
  const setCrop = (k: keyof ImageObject["crop"], pct: number) => {
    const crop = { ...o.crop, [k]: Math.min(0.9, Math.max(0, pct / 100)) };
    if (crop.left + crop.right > 0.95 || crop.top + crop.bottom > 0.95) return;
    // Keep the displayed scale: shrink the box by the newly cropped fraction.
    const oldVisW = 1 - o.crop.left - o.crop.right;
    const oldVisH = 1 - o.crop.top - o.crop.bottom;
    const newVisW = 1 - crop.left - crop.right;
    const newVisH = 1 - crop.top - crop.bottom;
    up({ crop, width: (o.width * newVisW) / oldVisW, height: (o.height * newVisH) / oldVisH }, `crop-${k}`);
  };
  const resetAspect = () => {
    const visW = (1 - o.crop.left - o.crop.right) * o.naturalWidth;
    const visH = (1 - o.crop.top - o.crop.bottom) * o.naturalHeight;
    up({ height: (o.width * visH) / visW }, "aspect");
  };
  return (
    <>
      <p className="text-[11px] text-subtle">
        {t("props.imageInfo", { kind: o.isSignature ? t("props.signatureImage") : t("props.image"), w: o.naturalWidth, h: o.naturalHeight, format: o.mime === "image/png" ? "PNG" : "JPEG" })}
      </p>
      <div className="grid grid-cols-2 gap-2">
        {(["left", "right", "top", "bottom"] as const).map((k) => (
          <NumberInput key={k} label={t(`props.crop.${k}`)} value={Math.round(o.crop[k] * 100)} min={0} max={90} suffix="%" onChange={(v) => setCrop(k, v)} />
        ))}
      </div>
      <Button size="sm" onClick={resetAspect}>
        {t("props.restoreAspect")}
      </Button>
    </>
  );
}

function CommentProps({ o }: { o: CommentObject }) {
  const up = useUpdate(o);
  const t = useT();
  return (
    <>
      <TextArea label={t("props.comment")} value={o.text} rows={4} onChange={(e) => up({ text: e.target.value }, "text")} placeholder={t("props.commentPlaceholder")} />
      <TextInput label={t("common.author")} value={o.author} onChange={(e) => up({ author: e.target.value }, "author")} />
      <ColorInput label={t("common.colour")} value={o.color} onChange={(v) => up({ color: v }, "color")} />
      <p className="text-[11px] text-subtle">{t("props.commentNote")}</p>
    </>
  );
}

function FormFieldProps({ o }: { o: FormFieldObject }) {
  const up = useUpdate(o);
  const t = useT();
  return (
    <>
      <TextInput label={t("props.fieldName")} value={o.name} onChange={(e) => up({ name: e.target.value }, "name")} />
      {o.type === "formText" ? (
        <TextInput label={t("props.defaultValue")} value={String(o.value ?? "")} onChange={(e) => up({ value: e.target.value }, "value")} />
      ) : (
        <Toggle label={t("props.checkedDefault")} checked={o.value === true} onChange={(v) => up({ value: v }, "value")} />
      )}
      <p className="text-[11px] text-subtle">{t("props.fieldNote")}</p>
    </>
  );
}

function ObjectProperties({ ids }: { ids: string[] }) {
  const model = useEditor((s) => s.history.present);
  const t = useT();
  const { updateObjects, deleteObjects, duplicateSelected, reorderSelected } = useEditor.getState();
  const objs = ids.map((id) => findObject(model, id)).filter((o): o is EditObject => !!o);
  if (!objs.length) return null;
  const o = objs[0];
  const single = objs.length === 1;
  const geo = (patch: Partial<EditObject>, key: string) => updateObjects([{ id: o.id, patch }], t("hist.transform"), `geo:${o.id}:${key}`);
  const allLocked = objs.every((x) => x.locked);

  return (
    <>
      <Section title={single ? typeLabel(o.type) : t("props.nObjects", { n: objs.length })}>
        <div className="flex flex-wrap items-center gap-1">
          <IconButton label={t("props.duplicate")} shortcut="Ctrl+D" onClick={duplicateSelected}>
            <Copy size={15} />
          </IconButton>
          <IconButton label={t("props.front")} onClick={() => reorderSelected("front")}>
            <ArrowUpToLine size={15} />
          </IconButton>
          <IconButton label={t("props.forward")} onClick={() => reorderSelected("forward")}>
            <ChevronUp size={15} />
          </IconButton>
          <IconButton label={t("props.backward")} onClick={() => reorderSelected("backward")}>
            <ChevronDown size={15} />
          </IconButton>
          <IconButton label={t("props.back")} onClick={() => reorderSelected("back")}>
            <ArrowDownToLine size={15} />
          </IconButton>
          <IconButton
            label={allLocked ? t("props.unlock") : t("props.lock")}
            active={allLocked}
            onClick={() => updateObjects(objs.map((x) => ({ id: x.id, patch: { locked: !allLocked } })), allLocked ? t("hist.unlock") : t("hist.lock"))}
          >
            {allLocked ? <Lock size={15} /> : <Unlock size={15} />}
          </IconButton>
          <IconButton label={t("props.delete")} shortcut="Del" className="hover:text-danger" onClick={() => deleteObjects(ids)}>
            <Trash2 size={15} />
          </IconButton>
        </div>
        {o.type !== "redact" ? (
          <Slider
            label={t("common.opacity")}
            value={o.opacity}
            min={0.05}
            max={1}
            onChange={(v) => updateObjects(objs.map((x) => ({ id: x.id, patch: { opacity: v } })), t("hist.opacity"), `opacity:${ids.join()}`)}
          />
        ) : null}
      </Section>
      {single ? (
        <>
          <Section title={t("props.content")}>
            {o.type === "text" ? <TextProps o={o} /> : null}
            {o.type === "rect" || o.type === "ellipse" || o.type === "highlight" || o.type === "redact" ? <ShapeProps o={o} /> : null}
            {o.type === "line" || o.type === "arrow" || o.type === "ink" ? <StrokeProps o={o} /> : null}
            {o.type === "image" ? <ImageProps o={o} /> : null}
            {o.type === "comment" ? <CommentProps o={o} /> : null}
            {o.type === "formText" || o.type === "formCheckbox" ? <FormFieldProps o={o} /> : null}
          </Section>
          <Section title={t("props.position")}>
            <div className="grid grid-cols-2 gap-2">
              <NumberInput label={t("props.xCenter")} value={o.x} step={1} onChange={(v) => geo({ x: v }, "x")} />
              <NumberInput label={t("props.yCenter")} value={o.y} step={1} onChange={(v) => geo({ y: v }, "y")} />
              {o.type !== "text" && o.type !== "comment" ? (
                <>
                  <NumberInput label={t("common.width")} value={o.width} min={1} step={1} onChange={(v) => geo({ width: v }, "w")} />
                  {o.type !== "line" && o.type !== "arrow" ? (
                    <NumberInput label={t("common.height")} value={o.height} min={1} step={1} onChange={(v) => geo({ height: v }, "h")} />
                  ) : null}
                </>
              ) : null}
              <NumberInput label={t("common.rotation")} value={o.rotation} min={-360} max={360} step={1} suffix="°" onChange={(v) => geo({ rotation: ((v % 360) + 360) % 360 }, "rot")} />
            </div>
          </Section>
        </>
      ) : null}
    </>
  );
}

function ToolDefaults() {
  const style = useEditor((s) => s.toolStyle);
  const setStyle = useEditor((s) => s.setToolStyle);
  const tool = useEditor((s) => s.tool);
  const t = useT();
  return (
    <Section title={t("props.newObjects")}>
      <p className="text-[12px] text-muted">{t("props.nothingSelected")}</p>
      <SelectInput
        label={t("props.textFont")}
        value={style.fontFamily}
        onChange={(e) => setStyle({ fontFamily: e.target.value as FontFamilyId })}
        options={FONT_FAMILIES.map((f) => ({ value: f.id, label: tr(`font.${f.id}`) }))}
      />
      <div className="grid grid-cols-2 gap-2">
        <NumberInput label={t("props.textSize")} value={style.fontSize} min={2} max={500} suffix="pt" onChange={(v) => setStyle({ fontSize: v })} />
        <NumberInput label={t("props.lineWidth")} value={style.strokeWidth} min={0.25} max={40} step={0.25} suffix="pt" onChange={(v) => setStyle({ strokeWidth: v })} />
      </div>
      <ColorInput label={t("props.shapeColour")} value={style.color} onChange={(v) => setStyle({ color: v })} />
      {tool === "editText" ? (
        <Notice kind="info">{t("props.editTextHint")}</Notice>
      ) : null}
    </Section>
  );
}

function DocumentPanel() {
  const m = useEditor((s) => s.history.present);
  const { setMetadata, setWatermark, setPageNumbers } = useEditor.getState();
  const t = useT();
  return (
    <>
      <Section title={t("doc.properties")}>
        <TextInput label={t("doc.title")} value={m.metadata.title} onChange={(e) => setMetadata({ title: e.target.value })} />
        <TextInput label={t("common.author")} value={m.metadata.author} onChange={(e) => setMetadata({ author: e.target.value })} />
        <TextInput label={t("doc.subject")} value={m.metadata.subject} onChange={(e) => setMetadata({ subject: e.target.value })} />
        <TextInput label={t("doc.keywords")} hint={t("doc.keywordsHint")} value={m.metadata.keywords} onChange={(e) => setMetadata({ keywords: e.target.value })} />
      </Section>
      <Section title={t("doc.watermark")}>
        <Toggle label={t("doc.watermarkOn")} checked={m.watermark.enabled} onChange={(v) => setWatermark({ enabled: v })} />
        {m.watermark.enabled ? (
          <>
            <TextInput label={t("common.text")} value={m.watermark.text} onChange={(e) => setWatermark({ text: e.target.value })} />
            <div className="grid grid-cols-2 gap-2">
              <NumberInput label={t("common.size")} value={m.watermark.fontSize} min={8} max={300} suffix="pt" onChange={(v) => setWatermark({ fontSize: v })} />
              <NumberInput label={t("doc.angle")} value={m.watermark.rotation} min={-90} max={90} suffix="°" onChange={(v) => setWatermark({ rotation: v })} />
            </div>
            <ColorInput label={t("common.colour")} value={m.watermark.color} onChange={(v) => setWatermark({ color: v })} />
            <Slider label={t("common.opacity")} value={m.watermark.opacity} min={0.05} max={1} onChange={(v) => setWatermark({ opacity: v })} />
          </>
        ) : null}
      </Section>
      <Section title={t("doc.pageNumbers")}>
        <Toggle label={t("doc.pageNumbersOn")} checked={m.pageNumbers.enabled} onChange={(v) => setPageNumbers({ enabled: v })} />
        {m.pageNumbers.enabled ? (
          <>
            <TextInput label={t("doc.format")} hint={t("doc.formatHint")} value={m.pageNumbers.format} onChange={(e) => setPageNumbers({ format: e.target.value })} />
            <SelectInput
              label={t("doc.position")}
              value={m.pageNumbers.position}
              onChange={(e) => setPageNumbers({ position: e.target.value as PageNumberPosition })}
              options={(["bottom-center", "bottom-right", "bottom-left", "top-center", "top-right", "top-left"] as const).map((p) => ({ value: p, label: t(`pos.${p}`) }))}
            />
            <div className="grid grid-cols-2 gap-2">
              <NumberInput label={t("doc.startAt")} value={m.pageNumbers.startAt} min={0} max={100000} onChange={(v) => setPageNumbers({ startAt: Math.round(v) })} />
              <NumberInput label={t("common.size")} value={m.pageNumbers.fontSize} min={5} max={72} suffix="pt" onChange={(v) => setPageNumbers({ fontSize: v })} />
            </div>
            <ColorInput label={t("common.colour")} value={m.pageNumbers.color} onChange={(v) => setPageNumbers({ color: v })} />
          </>
        ) : null}
      </Section>
    </>
  );
}

export function PropertiesPanel() {
  const ids = useEditor((s) => s.selectedObjectIds);
  const [tab, setTab] = useState<Tab>("properties");
  const t = useT();
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (ids.length) setTab("properties");
  }, [ids.length]);
  const tabs: { id: Tab; label: string }[] = (["properties", "document", "forms", "ocr"] as const).map((id) => ({ id, label: t(`props.tab.${id}`) }));
  return (
    <div className="flex h-full flex-col">
      <div role="tablist" aria-label={t("props.tabs")} className="flex border-b border-border px-1">
        {tabs.map((tb) => (
          <button
            key={tb.id}
            role="tab"
            id={`tab-${tb.id}`}
            aria-selected={tab === tb.id}
            aria-controls={`panel-${tb.id}`}
            onClick={() => setTab(tb.id)}
            className={`-mb-px border-b-2 px-2.5 py-2 text-[12.5px] font-medium ${tab === tb.id ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg"}`}
          >
            {tb.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="min-h-0 flex-1 overflow-y-auto">
        {tab === "properties" ? ids.length ? <ObjectProperties ids={ids} /> : <ToolDefaults /> : null}
        {tab === "document" ? <DocumentPanel /> : null}
        {tab === "forms" ? (
          <div className="p-3">
            <FormsPanel />
          </div>
        ) : null}
        {tab === "ocr" ? (
          <div className="p-3">
            <OcrPanel />
          </div>
        ) : null}
      </div>
    </div>
  );
}
