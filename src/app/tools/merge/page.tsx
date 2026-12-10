import type { Metadata } from "next";
import { MergeTool } from "@/components/tools/MergeTool";
import { ToolPageHeader } from "@/components/tools/ToolPageHeader";

export const metadata: Metadata = { title: "Merge PDFs" };

export default function MergePage() {
  return (
    <>
      <ToolPageHeader title="tools.merge" subtitle="merge.subtitle" />
      <MergeTool />
    </>
  );
}
