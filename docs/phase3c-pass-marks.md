# Phase 3C: crop rescue rule and pre-registered pass marks

Written and committed on 2026-12-31 (UTC) **before** the rule was run on any set and before the new crop test set
(`eval/samepost4/`) was generated. The commit that adds this file is the pre-registration; its hash goes in the
"Pre-registration record" at the end (added later). Sections 1-5 are not changed after that commit; corrections go in a
dated addendum.

## Why (diagnosis, stored fingerprints only)

Production campaign "ProofDesk phone test": the same real phone screenshot was submitted twice, once as taken and once
cropped (exactly 361 px removed from the top; stored PNGs 1206x2622 and 1206x2261). Both were checked and nothing was
flagged. From the two stored fingerprints (no image downloaded): **511 content inliers** (earlier proof -> later), but
in only **5 of 10 strips** (strips 2-4 and 9-10 of the content band; nothing in strips 5-8, where the post's large,
blurry image is), and hash distance **17** (pHash 18, dHash 17; a crop moves the whole image, so the hash cannot help).
The first stage needs 6 strips for any feature flag, so the pair never reached the difference check.

## 1. The rule (frozen in `src/engine/config.ts`, `rescueMinInliers`; code in `src/engine/difference.ts`)

The reviewer's rule, verbatim in effect. The first stage and the second stage's measurements are **unchanged**.

- If the first stage says **not-flagged** but **contentInliers >= 150**, run the difference check (Phase 1.5, unchanged).
- If the pair is **aligned**, has **>= 25 body tiles** and **<= 1% of them differ**: the verdict is **"needs-a-look"**
  (never "likely-copy"; the status bar is not required: a crop often removes it).
- Otherwise it stays **not-flagged**.
- The only new value is 150 (`rescueMinInliers`). 25 and 1% are the existing `diffBodyMinTiles` /
  `diffBodyMaxDifferFrac`. No other threshold is changed.

The app (`compareTwoStage`, `src/lib/ocr.ts`) and the eval (`scripts/eval-rescue.ts`) use the same function
(`rescueApplies`).

## 2. Sets

Existing sets, from their stored second-stage rows (the first stage is unchanged, so its rows are reused; only the
candidates c >= 150 that were not flagged get the difference check, on the grey images at that level):
synthetic and real (Phase 1 split: tuning and held-out), samepost (Phase 1), samepost2 (Phase 1.5), samepost3
(Phase 1.6; its stored "same-post" level counts as "needs-a-look", as in the app), at the four levels (delivered,
whatsapp, telegram, double), and the demo campaign (100 proofs, files as delivered, first stage from its fingerprint
pack without OCR).

New crop set, generated after this commit: `python eval/generator/generate.py --samepost4` (code committed with this
file): **seed 20261234**, **5 new fake posts** (indices 20-24, never rendered before), **each with a large blurry
image** (420-500 CSS px tall, blurred shapes), phones `ios, android, ios, android-l, ios`. 30 honest people per post
(150 originals, 2,175 within-post honest pairs per level), per post 6 crops of an original (**10-30% of the height
removed**, width kept: 2 from the top, 2 from the bottom, 2 from both; JPEG re-save) and 2 re-rendered copies (badge,
scroll): 40 copies. Images not committed; `labels.json` and `SHA256SUMS` committed. Evaluated once: first stage
`scripts/eval.ts --datasets samepost4` (OCR on, lazy), second stage `scripts/eval-stage2.ts`, then
`scripts/eval-rescue.ts`, all four levels.

Per person: `scripts/eval-per-person.ts` on the "before" and "after" files, pre-registered Phase 1 method
(independent-pairs primary model, 10,000 campaigns, mulberry32 seed 20261230).

## 3. Pass marks

| # | Pass mark | Statistic |
|---|---|---|
| P3C-1 | **The reviewer's pair is caught**: the cropped proof is "Needs a look" (or stronger) against the original | "Run check again" on the production campaign after the deploy (the real images are only there; they are not downloaded for this) |
| P3C-2 | **At most 2 percentage points more honest people flagged at N = 100** | honest people with any Likely copy or Needs a look, after minus before, mean over 10,000 campaigns, independent-pairs model; every set / split / level above; demo: at most 2% of its 90 honest proofs (at most 1 more) |

Order: P3C-2 is measured first; deploy to preview, then production, only if it holds everywhere (reviewer's yes for
production given on that condition). P3C-1 is then measured on production. If P3C-1 fails it is reported; the rule
stays (it can only add "Needs a look").

Reported, not gated: copies newly caught per set / level; on the crop set, crops caught by direction (top / bottom /
both) and size, Likely copy / Needs a look / missed, before and after; honest Needs a look at N = 500.

## 4. Reviewer-facing changes (no effect on the marks)

- "Run check again" for reviewers: re-checks one proof against the earlier ones with the current engine and stores
  the new result; other proofs keep the result they have.
- "Not checked yet" is shown until a proof has really been checked (`checked` true).

## 5. No re-tuning

Results are reported as they are; 150 is not changed after the run. A port bug found afterwards is fixed without
changing thresholds, with results before and after reported.

Known limits: the new set is synthetic, from the same renderer; 40 copies give coarse catch rates; the real pair is
one pair.

## Pre-registration record

- Pre-registration commit: **878fd64** (2026-12-31), pushed to `origin/main` before the rule was run on any set;
  `eval/samepost4/` did not exist at that commit. Set generated right after it (`generate.py --samepost4`, 190 images),
  evaluated once. Results: `docs/eval-results.md`, "Phase 3C". No threshold changed afterwards.
- **P3C-2: met** on every set / split / level (largest change +0.01 points: samepost4 double; demo 11 -> 11 of 90).
- **P3C-1: missed.** After the production deploy (m6klhhjjfx), "Run check again" on the cropped proof left it
  not flagged. The difference check on the real pair (images downloaded to a temp folder outside the repo, deleted
  right after): aligned (719 inliers), 577 body tiles, **90 differ (15.6% > 1%)**, status bar cropped off. The text and
  interface rows are pixel-identical; the differing tiles are in the large image (one block of 67 tiles, B rows ~600-1650)
  and one band above it (B rows 150-299), where the pixels really differ (mean |diff| 13-29 of 255; elsewhere < 0.5). Both
  files are SDR Display P3 (cICP 12/13/0/1), so not an HDR re-render; consistent with an animated image / video that
  moved between two captures. Per section 3 the rule stays and nothing is re-tuned.

## Addendum (2026-12-31): P3C-1 correction

**Correction (2026-12-31, reviewer):** phone test #1 (Tempest) and #2 (Sam) were **two separate screenshots** of the same post, one of them cropped, not one screenshot and its crop. "Not flagged" is the correct result for them, so the earlier "P3C-1 missed" was **not a miss**: the 15.6% of differing body tiles measured below are real differences between two captures. The true crop in that campaign is **#3 Dora / #5 Love**; Mohammed is rechecking that pair himself ("Run check again" was not run on production for it, and no production campaign data was touched).

So P3C-1 as written ("the reviewer's pair is caught") was measured on the wrong pair: #1 / #2 are not a copy pair, and leaving them not flagged is right. The "Why" section above assumed a single screenshot cropped by 361 px; the measured 361 px offset is real, but the two files are separate captures. P3C-2 is unaffected. The follow-up engine change (rescueMinInliers 150 -> 40) is pre-registered separately in `docs/phase3d-pass-marks.md`; it was not motivated by this pair. Known limit added: two separate screenshots of the same post by one person can pass as different proofs.
