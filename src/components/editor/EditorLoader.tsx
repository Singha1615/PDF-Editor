"use client";
import dynamic from "next/dynamic";
import { Spinner } from "@/components/ui/Fields";
import { useT } from "@/lib/i18n";

function LoadingEditor() {
  const t = useT();
  return (
    <div className="flex min-h-screen items-center justify-center gap-2 text-sm text-muted" role="status">
      <Spinner /> {t("editor.loadingEditor")}
    </div>
  );
}

// PDF.js and Fabric.js need browser APIs, so the editor is rendered only on the client.
const Editor = dynamic(() => import("./Editor"), {
  ssr: false,
  loading: () => <LoadingEditor />,
});

export function EditorLoader() {
  return <Editor />;
}
