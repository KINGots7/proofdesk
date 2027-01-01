# 17: Engine download: gzipped opencv.js from a hashed static file (2027-01-01, freeze exception)

Redacted: account ID, backend URL and keys, test-account emails and passwords (read from a file outside the repo,
never printed), local paths. No campaign was created or deleted; on preview the only write was "Run check again" on
existing test campaigns; no Bedrock call; on production only a deploy and read-only checks (headers, page check,
the public demo page). The reviewer brief (forwarded by the owner) approved this exception and the production deploy.

## Skill
- `aws-amplify` loaded through the Skill tool. Used: SKILL.md (Critical Rules: production deploy only with the user's
  yes, here the forwarded brief; take URLs from CLI output; security headers from the framework, e.g. Next.js
  `headers()`, since `amplify.jsonc` has no headers setting); the references searched for cache headers:
  `deployment-rollback.md` (the CDN honours each response's `Cache-Control`).
- Commands: `aws amplifygen3 app list`, `deployment list -e production` / `-e preview`, `env get -e production`
  (Permissions: Scoped), `deploy` (preview), `deploy -e production`.

## 1. Before
- Production 4tfcxqrfz5 serves opencv.js as `/_next/static/chunks/0jmogh-5ifg7k.js`: 24,559,157 B, no
  `content-encoding`, `cache-control: public, max-age=31536000, immutable`.
- "Before" times: the fool-fast session's production runs on 4tfcxqrfz5 (same profile, 5 runs per case, A/B/C). One
  fresh run today on 4tfcxqrfz5 (d002 A): 154.1 / 195.6 s vs the earlier median 152.6 / 192.8 s, so they were reused;
  the fresh re-run was stopped after that run to keep the machine free for the captures.

## 2. Change (`e6c2469`)
- `scripts/gzip-opencv.mjs` (prebuild/predev): original `dist/opencv.js` 13,298,869 B -> `public/engine/opencv-b873c8211421da7b.js.gz`
  3,754,423 B (gzip level 9, deterministic) + `src/lib/opencv-asset.ts` (URL, sizes, SHA-256).
- `next.config.ts`: turbopack `resolveAlias` `"@techstark/opencv-js": { browser: "./src/lib/opencv-browser.ts" }`;
  `headers()` for `/engine/:file`: `public, max-age=31536000, immutable`.
- `src/lib/opencv-browser.ts`: fetch with progress -> DecompressionStream -> size + SHA-256 check -> blob URL script
  -> wait for the WebAssembly runtime. Fallback (`src/lib/opencv-fallback.ts`, the same file by subpath) on a missing
  API, fetch/HTTP error, 30 s without a byte, bad size/hash, script/wasm error or `?engine=chunk`.
- `/demo/fool`: "Loading the checker… N%". Build check: the loader is inlined where the engine's
  `opencv-module.ts` was, and the fallback chunk keeps the name `0jmogh-5ifg7k.js` with the same SHA-256 as production's.
- Local: `npx tsc --noEmit` ok (one literal-type fix), `npm run build` ok, `npx vitest run` **23 files, 227 passed**
  (new `tests/engine-download.test.ts`, 15).

## 3. Engine unchanged
- `git diff 163be47 -- src/engine src/lib/ocr.ts src/lib/check.ts src/data/logic.ts src/data/fingerprint-pack.ts public/tesseract`: 0 lines.
- opencv 5.0.0-release.1 in `package.json` (`^5.0.0-release.1`), `package-lock.json` (diff 0 lines) and installed.

## 4. Preview stolw9dwir
- Deploy: 0 migrations applied, 4 skipped. `.gz` served: 3,754,423 B, `content-type: application/gzip`, no
  `content-encoding`, `cache-control: public, max-age=31536000, immutable` (the host kept the header), same SHA-256 as
  the local build.
- Pages **15/15**.
- 30/30 identical to `before-30.json` with the new loader (all `gzip`) and with the `.gz` blocked (all `chunk`).
- "Run check again", account A, "Redo fix test (open)" #3: `Likely copy of #1` before and after, with `gzip` and
  with `?engine=chunk`; "Phase 4 rules test A" #2: not flagged before and after (`gzip`). No errors.
- Local build, one case each: stalled `.gz` -> fallback after 30 s; no DecompressionStream -> fallback; both caught.
- Phone profile, 30 runs (all `gzip`): engine ready after the click 121.6 -> 20.0 s (d002 A) and 121.2 -> 19.5 s
  (d003 A); first match / verdict A 51.0 / 90.1 s and 23.1 / 40.5 s; B 32.0 / 71.2 s and 4.2 / 21.8 s; C unchanged.

## 5. Production bfeqlo2nwi
- `deploy -e production`, Scoped, 0 migrations applied, 4 skipped. `.gz` served with the same headers and bytes.
- Pages: first run stopped at a 45 s network-idle timeout on `/s/pagecheck-none` (curl 200 in 0.2-0.5 s; that page
  requests no engine file); re-run **15/15**.
- Live `/demo/fool`, phone profile, 1 run each: d002 51.0 / 92.6 s "Needs a look: possible copy of #25", d003
  23.1 / 40.8 s "Likely copy of #41"; network: `/engine/opencv-b873c8211421da7b.js.gz` (3.76 MB, immutable), loader
  `gzip`, no page errors, progress text 4% … 100%.

## Not checked
- Real phones and Safari/WebKit (Chrome emulation only); old browsers only simulated (DecompressionStream removed).
- 30/30 on production itself (preview runs the same build; production had one live run per case).
- A repeat visit's cache hit in a real browser (the header was checked, not a second visit's timing).
