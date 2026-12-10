// Copies runtime assets that must be served as static files (PDF.js worker,
// CMaps, standard fonts, Tesseract core, and OFL-licensed fonts) from
// node_modules into /public so the app never depends on third-party CDNs for them.
import { cpSync, existsSync, mkdirSync, readdirSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const nm = join(root, "node_modules");
const pub = join(root, "public");

function copyDir(from, to) {
  if (!existsSync(from)) {
    console.warn(`[copy-assets] missing ${from}`);
    return;
  }
  mkdirSync(to, { recursive: true });
  cpSync(from, to, { recursive: true });
}

function copyFile(from, to) {
  if (!existsSync(from)) {
    console.warn(`[copy-assets] missing ${from}`);
    return;
  }
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}

// PDF.js
const pdfjs = join(nm, "pdfjs-dist");
copyFile(join(pdfjs, "build", "pdf.worker.min.mjs"), join(pub, "pdfjs", "pdf.worker.min.mjs"));
for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  copyDir(join(pdfjs, dir), join(pub, "pdfjs", dir));
}
copyFile(join(pdfjs, "LICENSE"), join(pub, "pdfjs", "LICENSE"));

// Tesseract.js worker + core (language data is fetched on demand, see README)
copyFile(join(nm, "tesseract.js", "dist", "worker.min.js"), join(pub, "tesseract", "worker.min.js"));
const core = join(nm, "tesseract.js-core");
if (existsSync(core)) {
  for (const f of readdirSync(core)) {
    if (/^tesseract-core.*\.(js|wasm)$/.test(f)) copyFile(join(core, f), join(pub, "tesseract", "core", f));
  }
  copyFile(join(core, "LICENSE"), join(pub, "tesseract", "core", "LICENSE"));
}

// Fonts (SIL Open Font License 1.1)
const sarabun = join(nm, "@expo-google-fonts", "sarabun");
const fonts = {
  "Sarabun-Regular.ttf": join(sarabun, "400Regular", "Sarabun_400Regular.ttf"),
  "Sarabun-Italic.ttf": join(sarabun, "400Regular_Italic", "Sarabun_400Regular_Italic.ttf"),
  "Sarabun-Bold.ttf": join(sarabun, "700Bold", "Sarabun_700Bold.ttf"),
  "Sarabun-BoldItalic.ttf": join(sarabun, "700Bold_Italic", "Sarabun_700Bold_Italic.ttf"),
  "DancingScript-Regular.ttf": join(nm, "@expo-google-fonts", "dancing-script", "400Regular", "DancingScript_400Regular.ttf"),
};
// Noto Sans Khmer: Khmer interface text, and Khmer text embedded in exported PDFs.
const khmer = join(nm, "@expo-google-fonts", "noto-sans-khmer");
fonts["NotoSansKhmer-Regular.ttf"] = join(khmer, "400Regular", "NotoSansKhmer_400Regular.ttf");
fonts["NotoSansKhmer-SemiBold.ttf"] = join(khmer, "600SemiBold", "NotoSansKhmer_600SemiBold.ttf");
fonts["NotoSansKhmer-Bold.ttf"] = join(khmer, "700Bold", "NotoSansKhmer_700Bold.ttf");
for (const [name, from] of Object.entries(fonts)) copyFile(from, join(pub, "fonts", name));
copyFile(join(khmer, "LICENSE_FONT"), join(pub, "fonts", "OFL-NotoSansKhmer.txt"));
copyFile(join(sarabun, "LICENSE_FONT"), join(pub, "fonts", "OFL-Sarabun.txt"));
copyFile(join(nm, "@expo-google-fonts", "dancing-script", "LICENSE_FONT"), join(pub, "fonts", "OFL-DancingScript.txt"));

console.log("[copy-assets] done");
