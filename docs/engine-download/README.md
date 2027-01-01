# Smaller engine download (freeze exception, 2027-01-01)

Reviewer brief: loading only, no engine, threshold or version change. Gzip the original opencv.js at build to a
hashed static file, load it in the browser with DecompressionStream from a blob URL, fall back to today's chunk if
anything fails, show "Loading the checker… 40%", prove the verdicts identical with both loaders, time it on the same
phone profile, then production.

## What changed
- **Build** (`scripts/gzip-opencv.mjs`, run by `prebuild` and `predev`): gzips `node_modules/@techstark/opencv-js/dist/opencv.js`
  (13,298,869 B, version 5.0.0-release.1, the file Node and the bundle already use) at level 9 to
  `public/engine/opencv-b873c8211421da7b.js.gz` (3,754,423 B; the name is the first 16 hex of the original file's
  SHA-256). Deterministic: the same bytes on every build (local, preview and production copies have the same SHA-256
  `2d382255…`). Writes `src/lib/opencv-asset.ts` (URL, both sizes, the original's SHA-256). The `.gz` is gitignored.
- **Browser only** (`next.config.ts` turbopack `resolveAlias`, `browser` condition): the engine's unchanged
  `import cvExport from "@techstark/opencv-js"` (in `src/engine/opencv-module.ts`) resolves to `src/lib/opencv-browser.ts`.
  It fetches the `.gz` with progress, decompresses it with `DecompressionStream("gzip")`, checks its size and SHA-256
  against the original file's, and runs it from a `blob:` URL as a UTF-8 classic script; its export resolves once the
  WebAssembly runtime is ready. Node, the scripts and the tests keep the real package (no alias there).
- **Fallback** to today's bundled chunk (`src/lib/opencv-fallback.ts` imports the same file by its subpath, which the
  alias does not catch) on: no `DecompressionStream`/fetch streams/`crypto.subtle`, a fetch or HTTP error, 30 s
  without a byte (also while waiting for the response; the fetch is aborted), a wrong size or hash, a script or
  WebAssembly error, or `?engine=chunk` in the page URL. The fallback chunk is byte-identical to the one production
  served before (`0jmogh-5ifg7k.js`, SHA-256 `bd6608bf…`, 24,559,157 B). A failed load is retried on the next check.
- **Cache**: `headers()` in `next.config.ts` sends `Cache-Control: public, max-age=31536000, immutable` for `/engine/:file`.
- **Progress**: `/demo/fool` shows "Loading the checker… N%" (bytes of the `.gz` received) while the check waits
  for the engine; "Loading the checker…" without a number on the fallback. `src/lib/engine-load.ts` keeps the state
  (also `window.__proofdeskEngine`, read by the scripts: `source` is `gzip` or `chunk`, with the `reason`).

## Engine download as served
| | File | Bytes on the wire | Headers |
|-|-|-|-|
| Before (production 4tfcxqrfz5) | `/_next/static/chunks/0jmogh-5ifg7k.js` | 24,559,157 (`content-length`; no `content-encoding`, CloudFront does not compress files over 10 MB) | `content-type: text/javascript`, `cache-control: public, max-age=31536000, immutable` |
| After (preview stolw9dwir, production bfeqlo2nwi) | `/engine/opencv-b873c8211421da7b.js.gz` | 3,754,423 (`content-length`; ~3,759,000 in Chrome's count with headers) | `content-type: application/gzip`, no `content-encoding`, `cache-control: public, max-age=31536000, immutable` |

6.5x smaller. Full headers: `raw/headers-before-chunk-production.txt`, `raw/headers-after-gz-preview.txt`,
`raw/headers-after-gz-production.txt`. The host kept the `Cache-Control` set in `next.config.ts` (other `public/`
files get `public, max-age=0, s-maxage=3600`).

## Verdicts: 30/30 identical with both loaders
`capture.cjs` (the fool-fast script plus: `BLOCK_GZ=1` aborts every request for the `.gz`; each result records which
loader ran and the engine requests) and `diff30.py` against the committed `docs/fool-fast/before-30.json`:

| Preview stolw9dwir | Result | Loader used (all 30) |
|-|-|-|
| new loader | **30/30 identical** (`raw/diff30-preview-gz.txt`) | `gzip`, one request for the `.gz` |
| `.gz` blocked (forced fallback) | **30/30 identical** (`raw/diff30-preview-fb.txt`) | `chunk` ("Failed to fetch"), `.gz` failed, then `0jmogh-5ifg7k.js` |

Other fallback triggers, one case each on a local build (d003 recompressed, "Likely copy of #41" each time):
`.gz` never answered -> `chunk (no progress for 30 s)` (`raw/t-stall.log`); `DecompressionStream` removed ->
`chunk (browser lacks …)` (`raw/t-nods.log`); `?engine=chunk` -> `chunk (forced by ?engine=chunk)` (below).

## "Run check again" on a signed-in campaign (preview)
`recheck-preview.py`, test account A, existing campaign "Redo fix test (open)", newest proof #3 (read-only apart from
the re-run; nothing approved, rejected or deleted):
- new loader: before `Likely copy of #1`, after `Likely copy of #1`; queue unchanged; `GET /engine/opencv-b873c8211421da7b.js.gz`, source `gzip`; no errors.
- `?engine=chunk`: the same before and after; `GET /_next/static/chunks/0jmogh-5ifg7k.js`, source `chunk`; no errors.
- Also "Phase 4 rules test A" #2 (not flagged before and after), source `gzip`.

## Phone-profile timings (same profile as fool-fast)
Moto G4 (360x640, DPR 3, mobile UA), 4x CPU, Slow 4G (150 ms, 1.6 Mbps / 750 kbps), fresh profile per run, medians of
5. **Before** = the fool-fast session's runs on production 4tfcxqrfz5 (`docs/fool-fast/raw/after-times.jsonl`, the same
profile; a fresh run today on 4tfcxqrfz5 gave 154.1 / 195.6 s for d002 A, `raw/before-A.jsonl`). **After** = preview
stolw9dwir (the code deployed to production), 30 runs, every one with the `gzip` loader. Seconds after the click;
"engine ready" = the first "Comparing with demo proof 1 of" line. Scenarios: A click when ready (~31 s after
opening), B 60 s of editing first, C 150 s on the page first (`compare.py`, `times-table.md`):

| Scenario | Case | Engine ready after click | First match | Final verdict | Verdict |
|-|-|-|-|-|-|
| A | d002 clock-crop | 121.6 -> **20.0** | 152.6 -> **51.0** | 192.8 -> **90.1** | Needs a look: possible copy of #25 |
| A | d003 recompressed | 121.2 -> **19.5** | 124.9 -> **23.1** | 142.8 -> **40.5** | Likely copy of #41 |
| B | d002 clock-crop | 62.5 -> **1.1** | 93.5 -> **32.0** | 133.2 -> **71.2** | same |
| B | d003 recompressed | 62.2 -> **0.6** | 65.7 -> **4.2** | 83.2 -> **21.8** | same |
| C | d002 clock-crop | 1.1 -> 1.1 | 32.2 -> 32.0 | 72.3 -> 71.2 | same |
| C | d003 recompressed | 0.7 -> 0.6 | 4.3 -> 4.2 | 22.3 -> 21.8 | same |

In A the engine is ready about 51 s after opening the page instead of 153 s. C is unchanged (the engine had already
loaded either way). Live on production bfeqlo2nwi (1 run each, A): d002 51.0 / 92.6 s, d003 23.1 / 40.8 s, engine
ready 20.2 / 19.6 s after the click, loader `gzip`, "Loading the checker… 4%" … "100%" seen (`raw/prod-live.jsonl`).

## Engine unchanged
- `git diff 163be47 -- src/engine src/lib/ocr.ts src/lib/check.ts src/data/logic.ts src/data/fingerprint-pack.ts public/tesseract`: 0 lines.
- opencv version: `package.json` `^5.0.0-release.1`, `package-lock.json` 5.0.0-release.1 (lockfile diff 0 lines),
  installed 5.0.0-release.1; the browser checks the decompressed file's SHA-256 equals the installed file's
  (`b873c821…`). `tests/engine-download.test.ts` checks all of this plus that the `.gz` decompresses to the
  original byte for byte.

## Still slow (not changed: outside this brief)
- Clock OCR: tesseract core + English model load on the first clock pair (~31 s between "engine ready" and the
  first match in d002 clock-crop).
- `/demo/fingerprints.bin` (4.9 MB, `max-age=0`) for the demo data.
