import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setFontLoader } from "@/lib/pdf/fonts";

// Fonts are served from /public in the browser; read them from disk in tests.
setFontLoader(async (url) => new Uint8Array(await readFile(join(process.cwd(), "public", url))));
