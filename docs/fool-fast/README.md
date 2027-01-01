# /demo/fool: faster first answer (freeze exception, 2027-01-01)

Reviewer brief: order the 100 comparisons by the cheap hash distance, show the match as soon as it is found with
"Still checking the rest…", keep the final verdict identical (all 6 proofs x 5 presets), no engine or threshold change.

## What changed (`src/app/demo/fool/FoolClient.tsx`, `src/lib/fool-order.ts`)
- **Order:** the 100 demo proofs are compared cheapest hash distance first (min of pHash and dHash Hamming distance,
  the number the engine reports as `metrics.hashDistance`), ties by submission order. Every proof is still compared,
  with the same `compareTwoStage` call as before.
- **Early answer:** after each comparison the strongest flagged-or-shown match so far (same ranking as the final pick)
  is shown as "Match found so far" with **"Still checking the rest… (k of 100)"** and a note that a stronger match can
  still change it.
- **Final verdict:** picked exactly as before: verdict level, then content inliers, ties by submission order (the old
  code stable-sorted the submission-ordered list; `rank()` sorts by the same key with the submission index as the
  tie-break). "Also matched" keeps the same order.
- **An early match can never disagree with the final verdict on screen:** the early panel has its own test id
  (`fool-early`) and is rendered only while there is no final result (`!out && early`). When the loop ends,
  `setEarly(null)` and `setOut(final)` run in the same synchronous block, so React renders them together: the final
  panel replaces the early one in one render and the two are never shown together. An error also clears the early
  panel. The early panel always shows the current strongest, so after the last comparison it equals the final pick.
  Checked on production: after the final result appears, 0 `fool-early` elements and no "Still checking" text.
- **Engine preload:** `init()` (opencv.js) starts when the page has loaded the demo data, while the visitor picks and
  edits a proof. The check still awaits it, so a click before it finishes just waits as before.

## Verdict equality: 30/30 identical
`capture.cjs` opens a fresh browser per case, runs the check, opens every `<details>` and saves the whole result panel
text (only "Checked in N s" and the upload's own timestamp are masked) plus the badge, headline, strongest match,
matching-area counts and "Also matched". `before-30.json` was captured from the old code (local build of `30616a1`)
and committed (`bc292da`) before the code changed. `diff30.py` compares every field:

| New code run on | Result |
|-|-|
| local build of the new code | 30/30 identical (`diff30-local.txt`) |
| preview `wx9uguxgv9` | 30/30 identical (`diff30-preview.txt`) |
| production `4tfcxqrfz5` | 30/30 identical (`diff30-production.txt`) |

All 30 are caught in both (20 "Needs a look", 10 "Likely copy"). One case has "Also matched" (d006/clock); it is identical too.
Unit tests (`tests/fool-fast.test.ts`) also check on 2,000 random hit lists with many ties that `rank()` of any order
equals the old stable sort, and that on the real demo fingerprints hash order and submission order pick the same proof.

## Engine unchanged
`git diff 30616a1 -- src/engine src/lib/ocr.ts src/lib/check.ts src/data/logic.ts src/data/fingerprint-pack.ts public/demo public/tesseract`
is empty (0 lines). `src/lib/fool-order.ts` only imports `hammingHex` and `VERDICT_RANK`.

## Timing on a mid-range phone profile
`measure.cjs`: Chrome via Playwright, Moto G4 profile (360x640, DPR 3, mobile UA), 4x CPU throttle
(`Emulation.setCPUThrottlingRate`), Lighthouse "Slow 4G" (150 ms RTT, 1.6 Mbps down, 750 kbps up), fresh profile
(cold cache) per run, against production (before: `95bp1if6cj`, after: `4tfcxqrfz5`). Times are from the click on
"Upload and check". Scenarios: **A** click as soon as the button is ready (~31 s after opening the page);
**B** 60 s of editing first; **C** 150 s on the page first (engine fully loaded). Medians of 5 runs
(all runs: `times-table.md`, raw: `raw/`):

| Case | Scenario | Before: first match / final | After: first match / final |
|-|-|-|-|
| d002 Clock edited + cropped + recompressed (Needs a look #25) | A | 192.5 / 192.5 s | **152.6** / 192.8 s |
| d003 Recompressed (Likely copy #41) | A | 143.3 / 143.3 s | **124.9** / 142.8 s |
| d002 clock-crop | B | 193.7 / 193.7 s | **93.5** / **133.2** s |
| d003 recompressed | B | 144.1 / 144.1 s | **65.7** / **83.2** s |
| d002 clock-crop | C | = A (the old code starts the engine at the click) | **32.2** / **72.3** s |
| d003 recompressed | C | = A | **4.3** / **22.3** s |

Before, the first match appears with the final verdict (nothing is shown earlier). In B, run 1 of d003 waited for
the full engine download (Playwright's network-idle wait), so it behaved like C (4.2 / 22.4 s); the median is unaffected.

## What is still slow (measured, not changed: outside this brief)
- **opencv.js chunk, 24.6 MB, served uncompressed** (CloudFront does not compress files over 10 MB): ~122 s on Slow 4G.
  Gzipped it is 4.5 MB. Serving it compressed (or splitting the WASM out) would cut engine load to roughly a fifth.
- **Clock OCR** (tesseract core ~1.4 MB + English model 4.1 MB, loaded on the first pair that needs the clock): the
  ~28 s between "engine ready" and the first match in the clock presets.
