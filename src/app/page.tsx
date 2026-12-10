import { SiteFooter, SiteHeader } from "@/components/ui/SiteChrome";
import { HomeClient } from "@/components/home/HomeClient";

export default function HomePage() {
  return (
    <>
      <SiteHeader />
      <HomeClient />
      <SiteFooter />
    </>
  );
}
