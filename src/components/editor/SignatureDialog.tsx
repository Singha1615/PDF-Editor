"use client";
import { useEffect, useRef, useState } from "react";
import { Eraser, Trash2, Upload } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { ColorInput, Notice, TextInput, Toggle } from "@/components/ui/Fields";
import { insertImage, readImageFile, removeWhiteBackground, trimCanvasToPng } from "@/lib/editor/insert";
import { deleteSignature, listSignatures, saveSignature } from "@/lib/storage/projects";
import type { SignatureRecord } from "@/lib/storage/db";
import { toast } from "@/stores/toast";
import { errorMessage } from "@/utils/misc";
import { ensureBrowserFonts } from "@/lib/pdf/fonts";
import { useT } from "@/lib/i18n";

type Tab = "draw" | "type" | "upload" | "saved";

function DrawPad({ color, onChange }: { color: string; onChange: (c: HTMLCanvasElement | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [empty, setEmpty] = useState(true);
  const t = useT();

  useEffect(() => {
    const c = ref.current!;
    const dpr = window.devicePixelRatio || 1;
    const rect = c.getBoundingClientRect();
    c.width = rect.width * dpr;
    c.height = rect.height * dpr;
    const ctx = c.getContext("2d")!;
    ctx.scale(dpr, dpr);
  }, []);

  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  return (
    <div>
      <div className="relative rounded-md border border-border bg-white">
        <canvas
          ref={ref}
          className="block h-44 w-full touch-none cursor-crosshair"
          aria-label={t("sig.drawArea")}
          onPointerDown={(e) => {
            (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
            drawing.current = true;
            last.current = pos(e);
          }}
          onPointerMove={(e) => {
            if (!drawing.current || !last.current) return;
            const ctx = ref.current!.getContext("2d")!;
            const p = pos(e);
            const pressure = e.pressure && e.pointerType === "pen" ? e.pressure : 0.5;
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.5 + pressure * 2.5;
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            ctx.beginPath();
            ctx.moveTo(last.current.x, last.current.y);
            ctx.lineTo(p.x, p.y);
            ctx.stroke();
            last.current = p;
            if (empty) setEmpty(false);
            onChange(ref.current);
          }}
          onPointerUp={() => {
            drawing.current = false;
            last.current = null;
          }}
        />
        <div className="pointer-events-none absolute bottom-8 left-6 right-6 border-b border-dashed border-gray-300" />
        {empty ? <p className="pointer-events-none absolute inset-x-0 top-4 text-center text-xs text-gray-400">{t("sig.signHere")}</p> : null}
      </div>
      <div className="mt-2 flex justify-end">
        <Button
          size="sm"
          icon={<Eraser size={14} />}
          onClick={() => {
            const c = ref.current!;
            c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
            setEmpty(true);
            onChange(null);
          }}
        >
          {t("sig.clear")}
        </Button>
      </div>
    </div>
  );
}

export function SignatureDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const [tab, setTab] = useState<Tab>("draw");
  const [color, setColor] = useState("#0b2a6f");
  const [drawn, setDrawn] = useState<HTMLCanvasElement | null>(null);
  const [typed, setTyped] = useState("");
  const [font, setFont] = useState<"script" | "sarabun">("script");
  const [upload, setUpload] = useState<{ bytes: Uint8Array; mime: "image/png" | "image/jpeg"; name: string } | null>(null);
  const [removeBg, setRemoveBg] = useState(true);
  const [remember, setRemember] = useState(false);
  const [saved, setSaved] = useState<SignatureRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    listSignatures().then(setSaved).catch(() => setSaved([]));
    ensureBrowserFonts();
  }, [open]);

  const renderTyped = async (): Promise<HTMLCanvasElement> => {
    await ensureBrowserFonts();
    const c = document.createElement("canvas");
    const size = 96;
    const family = font === "script" ? '"Signature Script", cursive' : '"Sarabun PDF", sans-serif';
    const ctx = c.getContext("2d")!;
    ctx.font = `${font === "sarabun" ? "italic " : ""}${size}px ${family}`;
    const w = Math.ceil(ctx.measureText(typed).width) + 40;
    c.width = Math.max(w, 10);
    c.height = Math.ceil(size * 1.6);
    ctx.font = `${font === "sarabun" ? "italic " : ""}${size}px ${family}`;
    ctx.fillStyle = color;
    ctx.textBaseline = "middle";
    ctx.fillText(typed, 20, c.height / 2);
    return c;
  };

  const place = async () => {
    setBusy(true);
    try {
      let png: { bytes: Uint8Array; width: number; height: number } | null = null;
      let mime: "image/png" | "image/jpeg" = "image/png";
      if (tab === "draw") {
        if (!drawn) throw new Error(t("sig.drawFirst"));
        png = await trimCanvasToPng(drawn);
      } else if (tab === "type") {
        if (!typed.trim()) throw new Error(t("sig.typeFirst"));
        const c = await renderTyped();
        png = await trimCanvasToPng(c);
        c.width = c.height = 0;
      } else if (tab === "upload") {
        if (!upload) throw new Error(t("sig.chooseFirst"));
        if (removeBg) {
          const bytes = await removeWhiteBackground(upload.bytes, upload.mime);
          png = { bytes, width: 0, height: 0 };
        } else {
          png = { bytes: upload.bytes, width: 0, height: 0 };
          mime = upload.mime;
        }
      }
      if (!png) return;
      await insertImage(png.bytes, mime, { isSignature: true, maxWidthPt: 180 });
      if (remember && mime === "image/png") {
        await saveSignature({ name: tab === "type" ? typed : t("sig.defaultName"), mime: "image/png", blob: new Blob([png.bytes as BlobPart], { type: "image/png" }), width: png.width, height: png.height });
        toast.success(t("sig.saved"));
      }
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const tabs: { id: Tab; label: string }[] = [
    { id: "draw", label: t("sig.tab.draw") },
    { id: "type", label: t("sig.tab.type") },
    { id: "upload", label: t("sig.tab.upload") },
    { id: "saved", label: t("sig.tab.saved", { n: saved.length }) },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy}
      size="lg"
      title={t("sig.title")}
      description={t("sig.desc")}
      footer={
        tab === "saved" ? (
          <Button onClick={onClose}>{t("common.close")}</Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={busy}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" onClick={place} disabled={busy}>
              {t("sig.place")}
            </Button>
          </>
        )
      }
    >
      <div role="tablist" aria-label={t("sig.method")} className="mb-4 flex gap-1 rounded-md bg-surface-3 p-1">
        {tabs.map((tb) => (
          <button
            key={tb.id}
            role="tab"
            aria-selected={tab === tb.id}
            onClick={() => setTab(tb.id)}
            className={`flex-1 rounded px-3 py-1.5 text-[13px] font-medium ${tab === tb.id ? "bg-surface shadow-card" : "text-muted hover:text-fg"}`}
          >
            {tb.label}
          </button>
        ))}
      </div>

      {tab === "draw" ? <DrawPad color={color} onChange={setDrawn} /> : null}

      {tab === "type" ? (
        <div className="flex flex-col gap-3">
          <TextInput label={t("sig.yourName")} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Jane Doe / สมชาย ใจดี" />
          <div className="flex gap-2">
            <Button size="sm" variant={font === "script" ? "primary" : "secondary"} onClick={() => setFont("script")}>
              {t("sig.script")}
            </Button>
            <Button size="sm" variant={font === "sarabun" ? "primary" : "secondary"} onClick={() => setFont("sarabun")}>
              {t("sig.sarabun")}
            </Button>
          </div>
          <div
            className="flex h-28 items-center justify-center overflow-hidden rounded-md border border-border bg-white px-4 text-5xl"
            style={{ color, fontFamily: font === "script" ? '"Signature Script", cursive' : '"Sarabun PDF", sans-serif', fontStyle: font === "sarabun" ? "italic" : "normal" }}
          >
            {typed || <span className="text-base text-gray-400">{t("sig.preview")}</span>}
          </div>
          {font === "script" && /[฀-๿]/.test(typed) ? (
            <Notice kind="warning">{t("sig.noThaiInScript")}</Notice>
          ) : null}
        </div>
      ) : null}

      {tab === "upload" ? (
        <div className="flex flex-col gap-3">
          <Button icon={<Upload size={15} />} onClick={() => fileRef.current?.click()}>
            {upload ? t("sig.selected", { name: upload.name }) : t("sig.choose")}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              try {
                const r = await readImageFile(f);
                setUpload({ ...r, name: f.name });
              } catch (err) {
                toast.error(errorMessage(err));
              }
            }}
          />
          <Toggle label={t("sig.removeBg")} checked={removeBg} onChange={setRemoveBg} description={t("sig.removeBgDesc")} />
        </div>
      ) : null}

      {tab === "saved" ? (
        saved.length ? (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {saved.map((s) => (
              <SavedSig
                key={s.id}
                sig={s}
                onUse={async () => {
                  await insertImage(new Uint8Array(await s.blob.arrayBuffer()), "image/png", { isSignature: true, maxWidthPt: 180 });
                  onClose();
                }}
                onDelete={async () => {
                  await deleteSignature(s.id);
                  setSaved(await listSignatures());
                }}
              />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{t("sig.noneSaved")}</p>
        )
      ) : null}

      {tab !== "saved" ? (
        <div className="mt-4 flex flex-wrap items-end gap-4 border-t border-border pt-3">
          {tab !== "upload" ? <ColorInput label={t("sig.inkColour")} value={color} onChange={setColor} /> : null}
          <Toggle label={t("sig.remember")} checked={remember} onChange={setRemember} description={t("sig.rememberDesc")} />
        </div>
      ) : null}
    </Modal>
  );
}

function SavedSig({ sig, onUse, onDelete }: { sig: SignatureRecord; onUse: () => void; onDelete: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const t = useT();
  useEffect(() => {
    const u = URL.createObjectURL(sig.blob);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [sig.blob]);
  return (
    <li className="flex flex-col overflow-hidden rounded-md border border-border">
      <button type="button" onClick={onUse} className="checker flex h-20 items-center justify-center bg-white p-2" aria-label={t("sig.use", { name: sig.name })}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {url ? <img src={url} alt="" className="max-h-full max-w-full" /> : null}
      </button>
      <div className="flex items-center justify-between px-2 py-1 text-[11px]">
        <span className="truncate">{sig.name}</span>
        <button type="button" onClick={onDelete} aria-label={t("sig.deleteSaved", { name: sig.name })} className="rounded p-0.5 text-muted hover:text-danger">
          <Trash2 size={13} />
        </button>
      </div>
    </li>
  );
}
