"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import type { DocPage } from "@/types/editor";
import { useEditor } from "@/stores/editor";
import { Toolbar } from "./Toolbar";
import { Sidebar } from "./Sidebar";
import { Viewer } from "./Viewer";
import { PropertiesPanel } from "./PropertiesPanel";
import { StatusBar } from "./StatusBar";
import { SearchBar } from "./SearchBar";
import { ExportDialog } from "./ExportDialog";
import { SignatureDialog } from "./SignatureDialog";
import { ReplaceTextDialog } from "./ReplaceTextDialog";
import { DropZone } from "@/components/home/DropZone";
import { PasswordDialog } from "@/components/home/PasswordDialog";
import { Button } from "@/components/ui/Button";
import { Spinner, ProgressBar } from "@/components/ui/Fields";
import { Logo, ThemeToggle } from "@/components/ui/SiteChrome";
import { LanguageSwitcher } from "@/components/ui/LanguageSwitcher";
import { t as tr, useT } from "@/lib/i18n";
import { useOpenPdf } from "@/hooks/useOpenPdf";
import { useEditorShortcuts } from "@/hooks/useEditorShortcuts";
import { getPageText, itemAt } from "@/lib/pdf/textContent";
import { analyzeTextItem, type TextEditAnalysis } from "@/lib/pdf/textEdit";
import { getPdfPage } from "@/lib/pdf/render";
import { printDocument } from "@/lib/editor/actions";
import { ensureBrowserFonts } from "@/lib/pdf/fonts";
import { toast } from "@/stores/toast";
import { errorMessage } from "@/utils/misc";
import { clearTextCache } from "@/lib/pdf/textContent";
import { clearImageCache } from "@/lib/canvas/fabricObjects";

function readProjectParam(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("project");
}

export default function Editor() {
  const router = useRouter();
  const status = useEditor((s) => s.status);
  const loadError = useEditor((s) => s.loadError);
  const loadingMessage = useEditor((s) => s.loadingMessage);
  const projectId = useEditor((s) => s.projectId);
  const readOnlyReason = useEditor((s) => s.readOnlyReason);
  const { open, busy, passwordPrompt, submitPassword, cancelPassword } = useOpenPdf();
  const t = useT();

  const [paramId, setParamId] = useState<string | null>(null);
  const [left, setLeft] = useState(false);
  const [right, setRight] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [exportPages, setExportPages] = useState<string[] | null | undefined>(undefined);
  const [sigOpen, setSigOpen] = useState(false);
  const [replace, setReplace] = useState<{ page: DocPage; analysis: TextEditAnalysis } | null>(null);
  const [printing, setPrinting] = useState<{ f: number; label: string } | null>(null);
  const [loadPw, setLoadPw] = useState<{ incorrect: boolean } | null>(null);
  const openInput = useRef<HTMLInputElement>(null);
  const imageTrigger = useRef<() => void>(() => {});
  const registerImageTrigger = useCallback((fn: () => void) => {
    imageTrigger.current = fn;
  }, []);

  /* Load the project named in the URL (also restores after a refresh). */
  useEffect(() => {
    ensureBrowserFonts();
    const id = readProjectParam();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setParamId(id);
    if (id) {
      clearTextCache();
      clearImageCache();
      useEditor.getState().loadProjectById(id);
    }
    const onPop = () => setParamId(readProjectParam());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  /* Keep the URL in sync when another file is opened from inside the editor. */
  useEffect(() => {
    if (status === "ready" && projectId && projectId !== paramId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setParamId(projectId);
      const url = `/editor?project=${encodeURIComponent(projectId)}`;
      if (window.location.pathname + window.location.search !== url) window.history.replaceState(null, "", url);
    }
  }, [status, projectId, paramId]);

  useEffect(() => {
    if (status === "error" && (loadError === "PASSWORD_REQUIRED" || loadError === "PASSWORD_INCORRECT")) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLoadPw({ incorrect: loadError === "PASSWORD_INCORRECT" });
    }
  }, [status, loadError]);

  /* Flush autosave when leaving; warn only if a save is still pending. */
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const st = useEditor.getState().saveStatus;
      if (st === "unsaved" || st === "saving") {
        void useEditor.getState().flushSave();
        e.preventDefault();
      }
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") void useEditor.getState().flushSave();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, []);

  const doPrint = useCallback(async () => {
    if (useEditor.getState().readOnlyReason) return;
    setPrinting({ f: 0, label: tr("editor.preparing") });
    try {
      await printDocument((f, label) => setPrinting({ f, label }));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setPrinting(null);
    }
  }, []);

  const onEditTextClick = useCallback(async (page: DocPage, pt: { x: number; y: number }) => {
    try {
      const items = await getPageText(page);
      if (!items.some((i) => i.str.trim())) {
        toast.info(tr("editor.noTextOnPage"));
        return;
      }
      const item = itemAt(items, pt);
      if (!item) {
        toast.info(tr("editor.noTextHere"));
        return;
      }
      let realName: string | undefined;
      try {
        const pp = await getPdfPage(page);
        const objs = (pp as unknown as { commonObjs?: { has: (k: string) => boolean; get: (k: string) => { name?: string } } })?.commonObjs;
        if (objs?.has(item.fontName)) realName = objs.get(item.fontName)?.name;
      } catch {
        realName = undefined;
      }
      setReplace({ page, analysis: analyzeTextItem(page, item, realName) });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }, []);

  const handlers = useMemo(
    () => ({
      onDownload: () => !useEditor.getState().readOnlyReason && setExportPages(null),
      onPrint: doPrint,
      onSearch: () => setSearchOpen(true),
      onOpen: () => openInput.current?.click(),
      onSignature: () => !useEditor.getState().readOnlyReason && setSigOpen(true),
      onImage: () => imageTrigger.current(),
    }),
    [doPrint],
  );
  useEditorShortcuts(handlers);

  const openFile = async (f: File) => {
    await useEditor.getState().flushSave();
    await open(f);
    clearTextCache();
  };

  /* ---------- states without an open document ---------- */
  const shell = (body: React.ReactNode) => (
    <div className="flex min-h-screen flex-col">
      <header className="flex h-12 items-center gap-3 border-b border-border bg-surface px-3">
        <Logo />
        <div className="ml-auto flex items-center gap-1">
          <LanguageSwitcher />
          <ThemeToggle />
        </div>
      </header>
      <main id="main" className="flex flex-1 items-center justify-center p-6">
        {body}
      </main>
      <PasswordDialog open={!!passwordPrompt} fileName={passwordPrompt?.file.name ?? ""} incorrect={!!passwordPrompt?.incorrect} onSubmit={submitPassword} onCancel={cancelPassword} />
    </div>
  );

  if (!paramId && status !== "ready") {
    return shell(
      <div className="w-full max-w-xl">
        <h1 className="mb-4 text-center text-xl font-semibold">{t("editor.openTitle")}</h1>
        <DropZone busy={busy} onFiles={(f) => open(f[0])} />
        <p className="mt-4 text-center text-sm text-muted">
          {t("editor.orContinue")}{" "}
          <button className="text-accent hover:underline" onClick={() => router.push("/")}>
            {t("editor.homePage")}
          </button>
          .
        </p>
      </div>,
    );
  }

  if (status === "loading" || (paramId && status === "idle") || (paramId && projectId !== paramId && status === "ready")) {
    return shell(
      <div className="flex flex-col items-center gap-3 text-sm text-muted" role="status">
        <Spinner size={28} />
        {loadingMessage ? t(loadingMessage) : t("common.loading")}
      </div>,
    );
  }

  if (status === "error") {
    if (loadPw) {
      return shell(
        <PasswordDialog
          open
          fileName={t("pw.thisDocument")}
          incorrect={loadPw.incorrect}
          onCancel={() => router.push("/")}
          onSubmit={(pw) => {
            setLoadPw(null);
            if (paramId) useEditor.getState().loadProjectById(paramId, pw);
          }}
        />,
      );
    }
    return shell(
      <div className="max-w-md rounded-xl border border-border bg-surface p-6 text-center shadow-card">
        <h1 className="text-lg font-semibold">{t("editor.couldNotOpen")}</h1>
        <p className="mt-2 text-sm text-muted">{loadError === "NOT_FOUND" ? t("editor.notFound") : loadError}</p>
        <div className="mt-4 flex justify-center gap-2">
          <Button onClick={() => router.push("/")}>{t("editor.goHome")}</Button>
          <Button variant="primary" onClick={() => openInput.current?.click()}>
            {t("editor.openAnother")}
          </Button>
        </div>
        <input ref={openInput} type="file" accept="application/pdf,.pdf" className="sr-only" onChange={(e) => e.target.files?.[0] && openFile(e.target.files[0])} />
      </div>,
    );
  }

  /* ---------- editor workspace ---------- */
  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <Toolbar
        onDownload={() => setExportPages(null)}
        onPrint={doPrint}
        onOpen={openFile}
        onSignature={() => setSigOpen(true)}
        onToggleSearch={() => setSearchOpen((v) => !v)}
        onToggleLeft={() => setLeft((v) => !v)}
        onToggleRight={() => setRight((v) => !v)}
      />
      <input ref={openInput} type="file" accept="application/pdf,.pdf" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) openFile(f);
      }} />
      <ImageTrigger register={registerImageTrigger} />
      {readOnlyReason ? (
        <div role="note" className="flex items-center gap-2 border-b border-warning/30 bg-warning-soft px-3 py-1.5 text-[12.5px]">
          <Lock size={14} className="shrink-0 text-warning" /> {t("editor.encrypted")}
        </div>
      ) : null}
      <div className="relative flex min-h-0 flex-1">
        <aside
          aria-label={t("editor.pagesPanel")}
          className={`absolute inset-y-0 left-0 z-20 w-[168px] border-r border-border bg-surface shadow-pop transition-transform lg:static lg:translate-x-0 lg:shadow-none ${
            left ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          <Sidebar onExtract={(ids) => setExportPages(ids)} />
        </aside>
        <div className="relative min-w-0 flex-1">
          {searchOpen ? <SearchBar onClose={() => setSearchOpen(false)} /> : null}
          <Viewer onEditTextClick={onEditTextClick} />
          {printing ? (
            <div className="absolute bottom-4 left-1/2 z-30 w-72 -translate-x-1/2 rounded-lg border border-border bg-surface p-3 shadow-pop">
              <ProgressBar value={printing.f} label={t("editor.preparingPrint", { label: printing.label })} />
            </div>
          ) : null}
        </div>
        <aside
          aria-label={t("editor.propertiesPanel")}
          className={`absolute inset-y-0 right-0 z-20 w-[300px] max-w-[90vw] border-l border-border bg-surface shadow-pop transition-transform xl:static xl:translate-x-0 xl:shadow-none ${
            right ? "translate-x-0" : "translate-x-full"
          }`}
        >
          <PropertiesPanel />
        </aside>
        {left || right ? (
          <button
            type="button"
            aria-label={t("editor.closePanels")}
            className="absolute inset-0 z-10 bg-black/20 xl:hidden"
            onClick={() => {
              setLeft(false);
              setRight(false);
            }}
          />
        ) : null}
      </div>
      <StatusBar />

      {exportPages !== undefined ? (
        <ExportDialog open onClose={() => setExportPages(undefined)} pageIds={exportPages ?? undefined} />
      ) : null}
      <SignatureDialog open={sigOpen} onClose={() => setSigOpen(false)} />
      {replace ? <ReplaceTextDialog page={replace.page} analysis={replace.analysis} onClose={() => setReplace(null)} /> : null}
      <PasswordDialog open={!!passwordPrompt} fileName={passwordPrompt?.file.name ?? ""} incorrect={!!passwordPrompt?.incorrect} onSubmit={submitPassword} onCancel={cancelPassword} />
    </div>
  );
}

/** Hidden image input that the "I" shortcut can trigger. */
function ImageTrigger({ register }: { register: (fn: () => void) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  // Braces matter: the effect must not return the opener, or React would run it as the
  // cleanup on every re-render and pop up the image file picker.
  useEffect(() => {
    register(() => ref.current?.click());
  }, [register]);
  return (
    <input
      ref={ref}
      type="file"
      accept="image/png,image/jpeg,image/webp,image/gif"
      className="sr-only"
      tabIndex={-1}
      aria-hidden
      onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (!f) return;
        try {
          const { readImageFile, insertImage } = await import("@/lib/editor/insert");
          const { bytes, mime } = await readImageFile(f);
          await insertImage(bytes, mime);
        } catch (err) {
          toast.error(errorMessage(err));
        }
      }}
    />
  );
}
