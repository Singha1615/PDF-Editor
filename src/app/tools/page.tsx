import type { Metadata } from "next";
import { ToolsIndex } from "@/components/tools/ToolPageHeader";

export const metadata: Metadata = { title: "PDF tools" };

export default function ToolsPage() {
  return <ToolsIndex />;
}
