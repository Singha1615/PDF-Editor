import type { Metadata } from "next";
import { SiteFooter, SiteHeader } from "@/components/ui/SiteChrome";
import { PrivacyContent } from "@/components/home/PrivacyContent";

export const metadata: Metadata = { title: "Privacy & storage" };

export default function PrivacyPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader />
      <PrivacyContent />
      <SiteFooter />
    </div>
  );
}
