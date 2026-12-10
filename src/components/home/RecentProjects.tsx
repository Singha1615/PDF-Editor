"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, FileText, HardDrive, MoreHorizontal, Pencil, Trash2, Upload } from "lucide-react";
import type { ProjectRecord } from "@/lib/storage/db";
import {
  deleteProject,
  exportProjectFile,
  importProjectFile,
  listProjects,
  renameProject,
  requestPersistentStorage,
  storageInfo,
  type StorageInfo,
} from "@/lib/storage/projects";
import { confirmAction } from "@/components/ui/Confirm";
import { toast } from "@/stores/toast";
import { downloadBytes, errorMessage, formatBytes, formatDate, sanitizeFilename, stripPdfExtension } from "@/utils/misc";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Fields";
import { useT } from "@/lib/i18n";

function Thumb({ blob }: { blob?: Blob }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return;
    const u = URL.createObjectURL(blob);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return (
    <div className="flex h-36 items-center justify-center overflow-hidden rounded-t-lg border-b border-border bg-surface-3">
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" className="h-full w-full object-contain object-top" />
      ) : (
        <FileText size={32} className="text-subtle" aria-hidden />
      )}
    </div>
  );
}

function ProjectCard({ p, onChanged }: { p: ProjectRecord; onChanged: () => void }) {
  const t = useT();
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(p.name);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menu]);

  const saveName = async () => {
    setEditing(false);
    if (name.trim() && name.trim() !== p.name) {
      try {
        await renameProject(p.id, name);
        onChanged();
      } catch (e) {
        toast.error(errorMessage(e));
        setName(p.name);
      }
    } else setName(p.name);
  };

  return (
    <li className="group relative flex flex-col rounded-lg border border-border bg-surface shadow-card transition-shadow hover:shadow-pop">
      <Link href={`/editor?project=${encodeURIComponent(p.id)}`} className="rounded-t-lg" aria-label={t("recent.openNamed", { name: p.name })}>
        <Thumb blob={p.thumbnail} />
      </Link>
      <div className="flex items-start gap-1 p-2.5">
        <div className="min-w-0 flex-1">
          {editing ? (
            <input
              autoFocus
              value={name}
              aria-label={t("recent.projectName")}
              onChange={(e) => setName(e.target.value)}
              onBlur={saveName}
              onKeyDown={(e) => {
                if (e.key === "Enter") saveName();
                if (e.key === "Escape") {
                  setName(p.name);
                  setEditing(false);
                }
              }}
              className="w-full rounded border border-accent bg-surface px-1 text-[13px]"
            />
          ) : (
            <p className="truncate text-[13px] font-medium" title={p.name}>
              {p.name}
            </p>
          )}
          <p className="mt-0.5 text-[11px] text-subtle">
            {t.n("common.pages", p.pageCount)} · {formatBytes(p.size)} · {formatDate(p.updatedAt)}
          </p>
        </div>
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            aria-label={t("recent.more", { name: p.name })}
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => setMenu((m) => !m)}
            className="rounded p-1 text-muted hover:bg-surface-3 hover:text-fg"
          >
            <MoreHorizontal size={16} />
          </button>
          {menu ? (
            <div role="menu" className="absolute right-0 top-full z-20 mt-1 w-44 rounded-md border border-border bg-surface py-1 text-[13px] shadow-pop">
              <button role="menuitem" className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-surface-3" onClick={() => { setMenu(false); setEditing(true); }}>
                <Pencil size={14} /> {t("recent.rename")}
              </button>
              <button
                role="menuitem"
                className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-surface-3"
                onClick={async () => {
                  setMenu(false);
                  try {
                    const blob = await exportProjectFile(p.id);
                    downloadBytes(blob, `${sanitizeFilename(stripPdfExtension(p.name))}.pdfproject.json`, "application/json");
                  } catch (e) {
                    toast.error(errorMessage(e));
                  }
                }}
              >
                <Download size={14} /> {t("recent.export")}
              </button>
              <button
                role="menuitem"
                className="flex w-full items-center gap-2 px-3 py-1.5 text-danger hover:bg-danger-soft"
                onClick={async () => {
                  setMenu(false);
                  const ok = await confirmAction({
                    title: t("recent.deleteTitle"),
                    message: t("recent.deleteMsg", { name: p.name }),
                    confirmLabel: t("common.delete"),
                    danger: true,
                  });
                  if (!ok) return;
                  await deleteProject(p.id);
                  toast.success(t("recent.deleted"));
                  onChanged();
                }}
              >
                <Trash2 size={14} /> {t("common.delete")}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

export function RecentProjects() {
  const router = useRouter();
  const t = useT();
  const [projects, setProjects] = useState<ProjectRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      setProjects(await listProjects());
      setInfo(await storageInfo());
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
      setProjects([]);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh();
  }, [refresh]);

  const nearlyFull = info?.supported && info.quota > 0 && info.usage / info.quota > 0.8;

  return (
    <section aria-labelledby="recent-heading" className="mt-12">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="recent-heading" className="text-lg font-semibold">
            {t("recent.title")}
          </h2>
          <p className="text-xs text-muted">{t("recent.subtitle")}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" icon={<Upload size={14} />} onClick={() => importRef.current?.click()}>
            {t("recent.import")}
          </Button>
          <input
            ref={importRef}
            type="file"
            accept="application/json,.json"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              try {
                const id = await importProjectFile(await f.text());
                toast.success(t("recent.imported"));
                router.push(`/editor?project=${encodeURIComponent(id)}`);
              } catch (err) {
                toast.error(errorMessage(err));
              }
            }}
          />
        </div>
      </div>

      {info?.supported ? (
        <div className={`mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-3 py-2 text-xs ${nearlyFull ? "border-warning/40 bg-warning-soft" : "border-border bg-surface"}`}>
          <HardDrive size={14} className="text-muted" aria-hidden />
          <span>
            {t(nearlyFull ? "recent.usageFull" : "recent.usage", { used: formatBytes(info.usage), quota: formatBytes(info.quota) })}
          </span>
          {!info.persisted ? (
            <button
              type="button"
              className="font-medium text-accent hover:underline"
              onClick={async () => {
                const ok = await requestPersistentStorage();
                toast[ok ? "success" : "info"](
                  ok ? t("recent.persistOk") : t("recent.persistNo"),
                );
                refresh();
              }}
            >
              {t("recent.persist")}
            </button>
          ) : (
            <span className="text-success">{t("recent.persisted")}</span>
          )}
        </div>
      ) : null}

      {error ? <p className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm">{error}</p> : null}
      {projects === null ? (
        <div className="flex items-center gap-2 text-sm text-muted">
          <Spinner /> {t("common.loading")}
        </div>
      ) : projects.length === 0 && !error ? (
        <div className="rounded-lg border border-dashed border-border bg-surface px-4 py-8 text-center text-sm text-muted">
          {t("recent.empty")}
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {projects.map((p) => (
            <ProjectCard key={p.id} p={p} onChanged={refresh} />
          ))}
        </ul>
      )}
    </section>
  );
}
