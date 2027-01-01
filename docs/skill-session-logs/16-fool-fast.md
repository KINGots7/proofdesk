# 16: Fool-fast: faster first answer on /demo/fool (2027-01-01, freeze exception)

Redacted: account ID, backend URL and keys, local paths. No campaign was created, opened or deleted; no Bedrock call;
on production only a deploy and read-only checks (page check, the public demo page). Reviewer brief (forwarded by the
owner) approved this exception to the freeze and the production deploy.

## Skill
- `aws-amplify` loaded through the Skill tool. Read: SKILL.md (Critical Rules: production deploy only with the user's
  yes, here given by the forwarded brief; take URLs from CLI output), `references/deployment-deploy.md` (deploy flow,
  `Visit:`/`Monitor:` lines, the upload includes the working tree: checked `git status` clean before each deploy).
- Commands: `aws amplifygen3 app list`, `deployment list -e production`, `env get -e preview` / `-e production`
  (Permissions: Scoped), `deploy` (preview), `deploy -e production`.

## 1. Measure first (before any change)
- `docs/fool-fast/measure.cjs`: Playwright + Chrome, Moto G4 profile (360x640, DPR 3, mobile UA), 4x CPU throttle
  (CDP `Emulation.setCPUThrottlingRate`), Lighthouse Slow 4G (150 ms, 1.6 Mbps / 750 kbps), fresh profile per run,
  against production `95bp1if6cj`. 5 runs per case, scenarios A (click when ready) and B (60 s editing first).
- Before, d002 clock-crop: 192.5 s median to the verdict (engine ready 122.6 s after the click); d003 recompressed
  143.3 s (engine 122.3 s). Nothing shown before the verdict. B the same (193.7 / 144.1 s).
- Cause of the 122 s: the opencv.js chunk is 24.6 MB and CloudFront serves it uncompressed (over its 10 MB limit);
  gzip would be 4.5 MB. Clock presets also wait ~28 s for the OCR model on their first clock pair. Neither was changed
  (engine/OCR loading is outside the brief); recorded as follow-ups.

## 2. "Before" capture, committed first
- `docs/fool-fast/capture.cjs` on a local build of `30616a1`: 6 proofs x 5 presets, whole result panel text (details
  opened; timing and upload time masked), badge, headline, strongest match, matching areas, "Also matched". 30/30
  caught. Committed as `bc292da` before any code change.

## 3. Change (`38119a9`)
- `src/lib/fool-order.ts`: `cheapHashDistance` (min pHash/dHash Hamming = the engine's `metrics.hashDistance`),
  `checkOrder` (distance, ties by submission order), `rank`/`strongest` (old key: verdict level, then content
  inliers; ties by submission order = the old stable sort).
- `FoolClient.tsx`: compares in that order; after each pair shows the strongest match so far ("Match found so far",
  "Still checking the rest… (k of 100)", "a stronger match can still change it") under `data-testid="fool-early"`;
  the final result replaces it in one render (`setEarly(null)` + `setOut(final)` together; early panel rendered only
  while `!out`); errors clear it too. `init()` starts when the demo data has loaded.
- Tests: `tests/fool-fast.test.ts` (9): order and permutation, `rank()` = old stable sort on 2,000 random lists with
  ties, early strongest after the last pair = final pick, cheap distance = `metrics.hashDistance` on real demo
  fingerprints, same pick in hash vs submission order for the 6 samples, page wiring.
- Local: `npx vitest run` 22 files, **212 passed**; `npx tsc --noEmit` ok (one test typing fixed); `npm run build` ok.

## 4. Engine unchanged
- `git diff 30616a1 -- src/engine src/lib/ocr.ts src/lib/check.ts src/data/logic.ts src/data/fingerprint-pack.ts public/demo public/tesseract`: 0 lines.

## 5. Verdict equality: 30/30 on local, preview and production
- `diff30.py` against the committed `before-30.json`: local build 30/30 identical, preview `wx9uguxgv9` 30/30,
  production `4tfcxqrfz5` 30/30 (every field, including the full panel text).

## 6. Deploys and checks
- Preview `wx9uguxgv9` (0 migrations applied, 4 skipped): new chunk contains "Still checking the rest"; page check
  **15/15**; one phone-profile run (first match 152.6 s, verdict 192.2 s, same verdict).
- Production `4tfcxqrfz5`, Scoped (0 applied, 4 skipped): new chunk served; page check **15/15**; one live /demo/fool
  run at 360 px: early panel "Needs a look: possible copy of #25 … Still checking the rest… (3 of 100)", then the
  final "Needs a look: possible copy of #25", with 0 early panels and no "Still checking" text left.
- After timings on production (5 runs each, medians, first match / verdict): A 152.6 / 192.8 s and 124.9 / 142.8 s;
  B 93.5 / 133.2 s and 65.7 / 83.2 s; C (150 s on the page, engine loaded) 32.2 / 72.3 s and 4.3 / 22.3 s.

## Not checked
- Real phones (only Chrome emulation of a Moto G4-class profile; Safari/WebKit not timed).
- Other edits than the 5 presets, and "before" scenario C (the old code loads the engine only at the click, and
  before-B showed that waiting does not change its times).
- Which early match each of the 30 cases showed first: the capture records only the final panel. A stronger match
  replacing an earlier one is covered by unit tests, not seen in the browser.
