/**
 * Copy the tesseract.js worker and WASM core from node_modules into public/tesseract/ so browser OCR has no CDN
 * dependency (src/lib/ocr.ts sets workerPath/corePath/langPath to /tesseract). Runs before `next dev` / `next build`.
 * The copies are generated (gitignored); eng.traineddata next to them is the hosted tessdata_fast model.
 */
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const out = "public/tesseract";
mkdirSync(out, { recursive: true });
const jsDist = join(dirname(require.resolve("tesseract.js/package.json")), "dist");
const core = dirname(require.resolve("tesseract.js-core/package.json"));
const files = [[join(jsDist, "worker.min.js"), "worker.min.js"]];
for (const f of readdirSync(core)) if (/^tesseract-core.*\.(wasm\.js|wasm|js)$/.test(f)) files.push([join(core, f), f]);
for (const [src, name] of files) copyFileSync(src, join(out, name));
console.log(`copy-tesseract: ${files.length} files -> ${out}/`);
