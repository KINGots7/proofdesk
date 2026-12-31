# Phase 1.5: second-stage rule and pre-registered pass marks

Written and committed on 2026-12-31 (UTC) **before** the fresh same-post test set was generated: when this file was
committed, `eval/samepost2/` did not exist and no image of it had been rendered. The commit that adds this file is the
pre-registration; its hash goes in the "Pre-registration record" at the end (added later, since a commit cannot contain
its own hash). Sections 1-5 are not changed after that commit; corrections go in a dated addendum at the end.

What was known when this was written: all Phase 1 results (`docs/eval-results.md`), the reviewer's prototype results
(same-post set: honest pairs marked Likely copy 0 of 3,900; cropped / recompressed copies 20/20 Likely copy; re-rendered
14-15/20; clock-only edits 0/10 Likely copy), and a parity check of the TypeScript port against the prototype on two
small subsets that are **not** the test set (section 1).

## 1. The rule (frozen in `src/engine/config.ts`, `diff*`; code in `src/engine/difference.ts`)

Two stages. The first stage is the Phase 1 engine, **unchanged** (same flag thresholds, clock OCR, clock rule). The second
stage ("difference check", a TypeScript port of the reviewer's `scripts/difference_check_prototype.py`) runs **only on
pairs the first stage flags** and sets their level. It never flags or clears a pair. The Phase 1 `likely*` boundary is no
longer used for the level shown to reviewers (kept as `stage1Verdict` for comparison).

Second stage, per flagged pair (A = earlier proof, B = later proof):

1. Each proof is kept as a **585 px wide greyscale image** (whole image, INTER_AREA resize, cv2 grey weights).
2. ORB, 1500 features, on both; Hamming kNN with ratio 0.75; at least 20 matches; RANSAC similarity transform
   B -> A (rotation, uniform scale, shift; threshold 3 px) with at least 20 inliers. Otherwise: "not aligned".
   opencv.js has no `estimateAffinePartial2D`, so the RANSAC (2-point samples, confidence 0.99, at most 2000 iterations,
   least-squares refit on the inliers) is implemented in TypeScript.
3. B is warped onto A; both are Gaussian-blurred (sigma 1.2).
4. Tiles fully inside the warped B and not flat in both images (std >= 9 in A or B) are scored with normalised
   cross-correlation (OpenCV `TM_CCOEFF_NORMED` semantics), best over a +-3 px search; a tile whose A side has std <= 2
   scores 0. Status bar = top 5% of A, 18 px tiles every 9 px. Body = the rest, 26 px tiles every 26 px.
5. **Likely copy** = aligned, at least 25 body tiles, **at most 1% of body tiles score < 0.55**, AND **at least 4
   status-bar tiles, none scoring < 0.80** (status bar matches).
   **Needs a look** = every other flagged pair: body differs, status bar differs, status bar missing or unreadable
   (fewer than 4 status-bar tiles visible in both, e.g. cropped off), not aligned, or the grey images are not available.
   A missing or unreadable status bar is **never** Likely copy.

Parity of the port with the Python prototype (delivered files, same pairs, before this commit): level agreement
**241/241** on a subset of the Phase 1 same-post set (post s00: 22 originals, 10 copies) and **36/36** on synthetic posts
p01, p04, p06 (crops, recompression, screenshot-of-screenshot, re-renders); tile counts are identical for almost every
pair (`scripts/parity-stage2.ts`). These subsets are not the fresh test set.

## 2. Fresh same-post test set (generated after this commit)

- Generator: `python eval/generator/generate.py --samepost2` (code committed with this file): **new seed 20261231**,
  **5 new fake posts** (`NEW_POSTS`, indices 10-14: never rendered before, not in `eval/synthetic`, not in
  `eval/samepost`), one phone model per post (`android, ios, ios, android-l, ios`). Same composition as the Phase 1
  same-post set: 40 honest people per post (200 originals, 3,900 within-post honest pairs per level), 20 copyA (file
  transforms of an original), 20 copyB (re-rendered: badge, scroll, counts, scale) and 10 copyB with ONLY the status-bar
  clock edited (ids `*_c`).
- Output `eval/samepost2/`: images are not committed (like `eval/samepost/images`); `labels.json` and `SHA256SUMS`
  are committed so the evaluated files can be identified.
- Evaluated **once**: first stage with `scripts/eval.ts --datasets samepost2` (clock OCR on, lazy, as shipped) at the four
  compression levels (delivered, whatsapp, telegram, double), second stage with `scripts/eval-stage2.ts`, per-person
  numbers with `scripts/eval-per-person.ts` using the **pre-registered Phase 1 method** (`docs/phase1-pass-marks.md`
  section 3 and its addendum: independent-pairs primary model, image-draw secondary model with one post per campaign,
  10,000 campaigns, mulberry32 seed 20261230, rule-of-three bounds for zero counts). Only within-post pairs are compared.

## 3. Pass marks (fresh same-post set, each of the four levels)

| # | Pass mark | Statistic |
|---|---|---|
| P15-1 | **At most 2% of honest people "Likely copy"** in a campaign of N = 100 | mean over 10,000 simulated campaigns, independent-pairs model; N = 500 and the image-draw model are reported, not gated |
| P15-2 | **At least 90% of copies caught across both levels** ("Likely copy" + "Needs a look") | per pair: every copy (copyA, copyB incl. the clock-only `*_c`) vs its own original, 50 pairs per level; per-copier numbers reported too |

A pass mark is **met** only if it holds at all four levels. Reported with them, not gated: honest "Needs a look" rates
(per pair and per person), copies by level (how many Likely copy vs Needs a look, by copy type), clock-only edits
separately (expected: Needs a look), and the second stage's reasons.

## 4. Reruns of the earlier sets (reported, same two marks applied, not the gate)

The second stage is also run on the first-stage rows of the Phase 1 eval (`eval/out/report.json`: synthetic and real,
four levels; the first stage has not changed since those rows were produced) and on the Phase 1 same-post set
(`eval/out/report-samepost-{level}.json`). Reported per the Phase 1 split: synthetic held-out and real held-out against
P15-1 / P15-2, tuning splits for reference, and the Phase 1 same-post set (which the reviewer's prototype was already run
on, so it is not a clean test). The real held-out set is small (21 honest pairs, 9 copies); zero counts get rule-of-three
bounds.

## 5. No re-tuning

Results that fail are reported as failing. No threshold of either stage is changed after the fresh set is evaluated. If a
bug in the port is found afterwards (a difference from the prototype's algorithm), the fix and the results before and
after are both reported, and the fix may not change any threshold.

Known limits, stated up front: everything here is synthetic except the small real set; the fresh set comes from the same
generator as the Phase 1 sets (new posts and seed, same renderer), so it shares the renderer's quirks; the second stage
compares pixels of B aligned onto A, so a copy that is re-rendered (counts, badge, scroll changed) is expected to land in
"Needs a look", which still counts as caught for P15-2.

## Pre-registration record

- Pre-registration commit: **2629210b8d68020db4f81f1896fc10571367f2b6** (`2629210`), 2026-12-31 02:13:23 +0100
  (01:13 UTC). `eval/samepost2/` did not exist at that commit.
- Fresh set generated right after it with the committed generator (`labels.json` written 01:14 UTC;
  `eval/samepost2/labels.json` and `SHA256SUMS` committed afterwards, images not committed).
- Evaluated once: `eval/out/report-samepost2-{level}.json` (first stage), `eval/out/report-stage2-samepost2-{level}.json`
  (second stage), `eval/out/per-person-phase15.json`. Results and pass / fail: `docs/eval-results.md`, "Phase 1.5".
  Nothing was changed after the run.
