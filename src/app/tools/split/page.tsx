import type { Metadata } from "next";
import { SplitTool } from "@/components/tools/SplitTool";
import { ToolPageHeader } from "@/components/tools/ToolPageHeader";

export const metadata: Metadata = { title: "Split PDF" };

export default function SplitPage() {
  return (
    <>
      <ToolPageHeader title="tools.split" subtitle="split.subtitle" />
      <SplitTool />
    </>
  );
}
