import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Toaster } from "@/components/ui/Toaster";
import { LanguageSync } from "@/components/ui/LanguageSwitcher";
import { SkipLink } from "@/components/ui/SkipLink";

export const metadata: Metadata = {
  title: {
    default: "Local PDF Editor — edit PDFs privately in your browser",
    template: "%s · Local PDF Editor",
  },
  description:
    "Open, edit, sign, annotate, merge and split PDF files entirely in your browser. No account, no uploads.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f5f7" },
    { media: "(prefers-color-scheme: dark)", color: "#121418" },
  ],
};

// Applies the saved theme before first paint to avoid a flash of the wrong theme.
const themeScript = `(function(){try{var t=localStorage.getItem("theme");var d=t?t==="dark":window.matchMedia("(prefers-color-scheme: dark)").matches;if(d)document.documentElement.classList.add("dark");}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full flex flex-col">
        <LanguageSync />
        <SkipLink />
        {children}
        <Toaster />
      </body>
    </html>
  );
}
