# Phase 3D: final engine change (rescueMinInliers 150 -> 40) and pre-registered pass marks

Written and committed on 2026-12-31 (UTC) **before** the changed rule was run on any set and before the gated test set
(`eval/samepost5/`) was generated. The commit that adds this file is the pre-registration; its hash goes in the
"Pre-registration record" at the end (added later). Sections 1-5 are not changed after that commit.

## Why

The reviewer's final engine change. On the Phase 3C crop set (`eval/samepost4`) every missed crop had fewer than 150
content inliers (top crops 0-124), so the rescue rule never ran the difference check on them. The Phase 3C phone pair
is not a reason for this change: it was two separate screenshots of the same post (see the correction in
`docs/phase3c-pass-marks.md`), and "not flagged" is correct for it.

## 1. The change (in `src/engine/config.ts`)

- `rescueMinInliers`: **150 -> 40**. Nothing else changes: the first stage, the difference check, 25 body tiles, 1%,
  "needs-a-look" only (never "likely-copy").

## 2. Sets

- **Gated set (new)**: `python eval/generator/generate.py --samepost5`, generated after this commit: **seed 20261235**,
  **5 new fake posts** (indices 25-29, never rendered before), each with a large blurry image (same code as samepost4),
  phones `android, ios, ios, android-l, ios`. 30 honest people per post (150 originals, 2,175 within-post honest pairs
  per level); per post 6 crops of an original (10-30% of the height removed: 2 top, 2 bottom, 2 both; JPEG re-save) and
  2 re-renders (badge, scroll): 40 copies, **10 top crops**. Images not committed; `labels.json` and `SHA256SUMS`
  committed. Evaluated once, at the four levels (delivered, whatsapp, telegram, double): `scripts/eval.ts --datasets
  samepost5` (OCR on), `scripts/eval-stage2.ts`, `scripts/eval-rescue.ts --base-rescue 150`, `scripts/eval-per-person.ts`.
- **Existing sets**, rerun with the same scripts from their stored second-stage rows: synthetic and real (tuning and
  held-out), samepost, samepost2, samepost3, samepost4, and the demo campaign (100 proofs, delivered).
  samepost4 is **not** the gated crop set (it was used to look at the 150 misses).

"Before" = the app as shipped in Phase 3C (rule at 150). "After" = the rule at 40. Per person: pre-registered Phase 1
method (independent-pairs model, 10,000 campaigns, mulberry32 seed 20261230).

## 3. Pass marks (both must hold, else `rescueMinInliers` goes back to 150)

| # | Pass mark | Statistic |
|---|---|---|
| P3D-1 | **At most 2 percentage points more honest people flagged at N = 100, on every set** | honest people with any Likely copy or Needs a look, after minus before (150 -> 40), mean over 10,000 campaigns, independent-pairs model; every set / split / level in section 2; demo: at most 2% of its 90 honest proofs (at most 1 more) |
| P3D-2 | **Top crops of 10-30%: at least 7 of 10 caught, uncompressed** | samepost5, level "delivered": top-crop copies (copyA, crop-top) with Likely copy or Needs a look against their own original |

If either fails: `rescueMinInliers` is reverted to 150 (one commit, tests updated), and the results are reported as
they are. If both hold: 40 is kept, then preview, page check, production (reviewer's yes given on that condition).

Reported, not gated: P3D-2 at the other three levels; bottom / both crops and re-renders caught; copies caught per set;
the numbers against no rescue at all (Phase 3B app).

## 4. No more tuning

This is the last engine change: no other value is tried, before or after the run. A port bug found afterwards is fixed
without changing thresholds, with results before and after reported.

## 5. Known limits

The gated set is synthetic, from the same renderer as samepost4; 10 top crops give a coarse catch rate (7 of 10 is the
mark, not a precise rate). Two separate screenshots of the same post by one person can pass as different proofs.

## Result (added after the run)

- Pre-registration commit **0c4ad34**, pushed before `eval/samepost5/` was generated and evaluated once.
- **P3D-1: met.** +0.00 points honest people flagged at N = 100 on every set / split / level; demo 11 -> 11 of 90.
- **P3D-2: met.** samepost5 delivered, top crops 9 of 10 caught at 40 (7 of 10 at 150).
- `rescueMinInliers` stays **40**. No more tuning. Full table: `docs/eval-results.md`, "Phase 3D".
