"use client";
import { useT } from "@/lib/i18n";

function H({ children }: { children: React.ReactNode }) {
  return <h2 className="mt-8 text-lg font-semibold">{children}</h2>;
}

export function PrivacyContent() {
  const t = useT();
  return (
    <main id="main" className="mx-auto w-full max-w-2xl flex-1 px-4 py-8 text-[15px] leading-relaxed">
      <h1 className="text-2xl font-semibold tracking-tight">{t("privacy.title")}</h1>
      <p className="mt-2 text-muted">{t("privacy.subtitle")}</p>

      <H>{t("privacy.h1")}</H>
      <p className="mt-2">{t("privacy.p1")}</p>

      <H>{t("privacy.h2")}</H>
      <ul className="mt-2 list-disc pl-5">
        <li>{t("privacy.l2a")}</li>
        <li>{t("privacy.l2b")}</li>
      </ul>

      <H>{t("privacy.h3")}</H>
      <p className="mt-2">{t("privacy.p3a")}</p>
      <p className="mt-2">{t("privacy.p3b")}</p>

      <H>{t("privacy.h4")}</H>
      <ul className="mt-2 list-disc pl-5">
        <li>{t("privacy.l4a")}</li>
        <li>{t("privacy.l4b")}</li>
        <li>{t("privacy.l4c")}</li>
        <li>{t("privacy.l4d")}</li>
      </ul>

      <H>{t("privacy.h5")}</H>
      <p className="mt-2">{t("privacy.p5")}</p>
    </main>
  );
}
