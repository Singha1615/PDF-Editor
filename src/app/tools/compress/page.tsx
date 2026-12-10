import type { Metadata } from "next";
import { CompressTool } from "@/components/tools/CompressTool";
import { ToolPageHeader } from "@/components/tools/ToolPageHeader";

export const metadata: Metadata = { title: "Compress PDF" };

export default function CompressPage() {
  return (
    <>
      <ToolPageHeader title="tools.compress" subtitle="compress.subtitle" />
      <CompressTool />
    </>
  );
}
