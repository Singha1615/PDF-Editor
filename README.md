# Local PDF Editor

A browser-based PDF editor. Everything runs on the user's device: PDFs are opened, edited, merged, split, compressed and exported in the browser. There are no accounts, no backend, no uploads and no analytics.

## Features

| Area | What works |
| --- | --- |
| Open & view | Validated open (size, `%PDF` header), password-protected PDFs (view only), zoom / fit width / fit page, virtualized pages, text selection, search, print |
| Overlays | Text (Latin, Thai and Khmer, bold/italic/underline, alignment), images (PNG/JPEG; WebP/GIF converted), crop and opacity, signatures (draw / type / upload, optional saving on this device), rectangles, ellipses, lines, arrows, freehand ink, highlights, comments (real PDF note annotations) |
| Objects | Move, resize, rotate, multi-select, layer order, lock, snapping to page/object centres, copy/paste/duplicate, arrow-key nudging, undo/redo |
| Pages | Insert blank, insert from another PDF, delete (confirmed), duplicate, rotate, drag-to-reorder, extract to a new PDF |
| Forms | Fill existing AcroForm text/checkbox/radio/choice fields, add new text and checkbox fields |
| Document | Metadata, watermark, page numbers |
| Existing text | “Edit existing text” reconstructs one text run: cover in a sampled colour plus new text at the same baseline, with explicit warnings. Optional secure removal of the original |
| Redaction | Secure: pages with redaction boxes are rasterised on export so the content underneath is gone |
| Passwords | Real AES-256 (PDF 2.0, R6) encryption of exported files, verified by opening them with PDF.js in tests |
| OCR | Tesseract.js (English, Thai) in a Web Worker; results shown separately from PDF text; optional invisible searchable text layer |
| Tools | `/tools/merge`, `/tools/split`, `/tools/compress` (honest report of the real size change) |
| Storage | Automatic save to IndexedDB (Dexie), recent documents, rename, delete, quota display, persistent-storage request, project export/import (`.json`) |
| Languages | Interface in English, Thai (ไทย) and Khmer (ខ្មែរ); picked from the header, remembered in this browser, defaulting to the browser's language |

## Getting started

Requirements: Node.js 20.9+ (tested with Node 22).

```bash
npm install      # also copies PDF.js, Tesseract and font assets into public/
npm run dev      # http://localhost:3000
```

### Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build / serve |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest suite (coordinates, export, encryption, redaction, forms, history, storage) |
| `npm run check` | lint + typecheck + test + build |

`scripts/copy-assets.mjs` runs automatically before `dev` and `build`. It copies the PDF.js worker, CMaps, standard fonts, WASM and ICC data, the Tesseract worker and core, and the OFL-licensed fonts (Sarabun, Dancing Script) into `public/`. These generated folders are git-ignored.

## Architecture

```
src/
  app/                    routes: / /editor /tools /tools/{merge,split,compress} /privacy
  components/
    editor/               Toolbar, Sidebar (pages), Viewer, PageView, FabricLayer, PropertiesPanel,
                          FormsPanel, OcrPanel, SearchBar, StatusBar, dialogs
    home/ tools/ ui/      home page, tool pages, shared UI primitives
  lib/
    pdf/                  coordinates, pdfjs loader, render, textContent, export (pdf-lib),
                          shaping (HarfBuzz text layout + hand-built CID font embedding),
                          encrypt (AES-256), tools (merge/split/compress), fonts, validate, registry
    canvas/               Fabric object factory + geometry shared with export
    history/              immutable undo/redo history
    storage/              Dexie database and project persistence
    ocr/                  Tesseract worker wrapper
    i18n/                 en (source), th, km dictionaries; t() / useT()
    editor/               export/print/search actions, image insertion
  stores/                 Zustand stores (editor, toasts)
tests/                    Vitest tests
```

**Coordinate model.** Every overlay object stores its centre, size and clockwise rotation in *page space*: PDF points relative to the top-left of the unrotated crop box, y down. `lib/pdf/coordinates.ts` converts between page space, view space (zoomed and rotated, matching PDF.js viewports exactly) and PDF user space. Fabric's `viewportTransform` is set to the page-to-view matrix, so Fabric's scene coordinates *are* page space. Export draws each object inside `q cm … Q` with the object's matrix. Tests check every rotation and an offset crop box against PDF.js.

**Complex-script text.** Text that the PDF standard fonts cannot show (Thai, Khmer, other Unicode) is shaped with HarfBuzz (`lib/pdf/shaping.ts`), the engine browsers use, so exported text matches the editing canvas. Text is split into runs by script; Khmer letters use Noto Sans Khmer and everything else the chosen font. Fonts are embedded as Type0/CIDFontType2 with one CID per glyph-in-context, so the ToUnicode map returns the exact characters in typing order (Khmer draws some vowels before the consonant). Glyphs that carry no characters, such as pieces of split vowels and marks shifted off the baseline, are drawn as vector outlines so readers neither invent characters nor split words.

**State.** The document model (pages, objects, settings) is immutable and lives in Zustand. History snapshots share structure, so undo never copies PDFs. Source PDF bytes, PDF.js documents and image bytes live in a separate registry (`lib/pdf/registry.ts`) and in IndexedDB.

**Export.** A new `PDFDocument` is assembled with `copyPages`, so only pages that are kept are copied. Annotation `/P` links and link destinations are cut before copying and re-linked afterwards, so deleted pages cannot leak in through references. Original vector content and text are preserved; overlays are drawn as PDF vectors and text with embedded fonts.

## Translations

Interface text lives in `src/lib/i18n/`. `en.ts` is the source: Thai and Khmer are typed as `Record<MessageKey, string>`, so a missing translation fails `npm run typecheck`, and `tests/i18n.test.ts` checks that every language uses the same `{placeholders}`. Components call `const t = useT()`; code outside React calls `t()`. To add a language, add a dictionary and an entry in `LANGUAGES`.

The Khmer interface uses Noto Sans Khmer (OFL), loaded only when Khmer text is on screen. The Thai and Khmer texts were machine-written and should be reviewed by native speakers before release.

## Limitations (read before relying on it)

- **Existing text cannot truly be edited.** PDFs have no editable text flow. “Edit existing text” covers the original run and draws replacement text in a substitute font. The original text remains in the file unless “also remove” (secure redaction) is chosen. Rotated or vertical text is not supported.
- **Secure redaction rasterises the whole page** (≈200 DPI). Text on that page is no longer selectable and the file may grow.
- **Encrypted PDFs are view-only.** They can be opened with their password, but they cannot be edited, merged or re-saved. Remove the password elsewhere first.
- **Thai and Khmer** are shaped with HarfBuzz and embedded in full (fonts are not subset, so each language used adds roughly 100 KB). Italic Khmer is a slanted regular face, as browsers draw it, because Noto Sans Khmer has no italic.
- **Form-field appearances** with Thai or Khmer values are drawn by pdf-lib with a single font (Noto Sans Khmer if the value contains Khmer, otherwise Sarabun), without HarfBuzz positioning, so a field mixing Thai and Khmer cannot show both.
- **Standard fonts (Helvetica/Times/Courier) are Latin-only (WinAnsi).** Other characters automatically use Sarabun, with a warning.
- **OCR** recognises English and Thai only; Khmer scanned pages are not supported.
- Page titles (browser tab text) and the static first paint are English; the chosen language applies immediately after the page loads.
- **Form preview:** values entered in the Forms panel are written on export; the page preview shows the original values.
- **OCR** downloads language data (≈2–15 MB) from the Tesseract.js CDN on first use. Page images never leave the browser. Accuracy varies.
- **Compression** only re-encodes RGB/greyscale JPEG images and recompresses uncompressed streams. Fonts are not re-subset, and some files will not get smaller. The report always shows the real result.
- **Signatures are images**, not cryptographic digital signatures.
- **Browser storage is not a backup.** Browsers can evict IndexedDB data. Download or export projects you care about.
- Bookmarks (outlines) are not kept when pages are reordered, merged or exported. XFA forms are not supported.
- Page thumbnails show the original page content, not overlays.

## Privacy & security

- No server-side processing, no analytics, no external requests except the app's own assets and, only when OCR is used, Tesseract language data.
- PDF binaries are stored only in IndexedDB, never in `localStorage`.
- PDF.js runs without its scripting engine; embedded JavaScript is not executed. React escapes all document-derived text; there is no raw HTML injection.
- Input files are size-checked (300 MB PDF, 40 MB image) and sniffed by magic bytes.

## Deployment

The app is fully static (every route is prerendered), so any static or Node host works:

- **Vercel / Netlify:** import the repository; the build command is `npm run build`.
- **Node server:** `npm run build && npm start`.

Make sure `npm install` (or the `prebuild` script) runs in the build environment so that `public/pdfjs`, `public/tesseract` and `public/fonts` are generated. Serve over HTTPS: `crypto.subtle` (used for AES-256 encryption) needs a secure context.

## Licenses

Sarabun, Noto Sans Khmer and Dancing Script are licensed under the SIL Open Font License 1.1; the license texts are copied to `public/fonts/`. PDF.js is Apache-2.0, pdf-lib MIT, Fabric.js MIT, Tesseract.js Apache-2.0, HarfBuzz (harfbuzzjs) MIT.
