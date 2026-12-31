# Phase 1: pre-registered pass marks and tuning / held-out split

Written and committed on 2026-12-30 (UTC) **before** any Phase 1 evaluation was run and before the held-out
pair rows were looked at. The commit that adds this file is the pre-registration; its hash is noted in the
"Pre-registration record" section at the end (added in a later commit, since a commit cannot contain its own hash).
Nothing in sections 1-4 may be changed after that commit; corrections go in a dated addendum at the end.

What was already known when this was written: the aggregate numbers of eval run 5 in `docs/eval-results.md`
(pooled over all images, before the split), which were produced by earlier milestones.

## 1. Verdict levels being evaluated

- **Likely copy of #N**: very strong matches only. `#N` = the earlier submission's number in the campaign (oldest = #1).
- **Needs a look**: weaker matches, and feature matches downgraded by the clock-mismatch rule (Phase 1 task 2).
- **Not flagged**: everything else.

The boundary between "Likely copy" and "Needs a look" is chosen using the **tuning set only**, then frozen in
`src/engine/config.ts` and evaluated once on the **held-out set**. The existing flag / no-flag thresholds are not
changed to make held-out numbers look better; if any existing threshold changes, the full eval is rerun and
before/after numbers are reported.

## 2. Pass marks (held-out set)

All three are measured on the held-out set, with the shipping engine (clock OCR on, lazy, as in `scripts/eval.ts`),
at **each** of the four compression levels (delivered, whatsapp, telegram, double), **separately** for the held-out
synthetic set and the held-out real set.

| # | Pass mark | Statistic |
|---|---|---|
| PM1 | **At most 2% of honest people flagged "Likely copy"** in a campaign of N = 100 contributors | mean over simulated campaigns (section 3); N = 500 is reported too, whatever it shows (no pass mark at N = 500) |
| PM2 | **At least 90% of copies caught across both levels** ("Likely copy" + "Needs a look") | per pair: copyA + copyB compared with their own original; sibling copies (copy vs copy of the same original) reported separately; per-person copy catch reported too |
| PM3 | **The same-post honest set is reported separately**, with "Likely copy" and "Needs a look" counts | per pair and per person; reported, not a pass/fail gate. Covers (a) same-post honest pairs inside the held-out synthetic set and (b) the new large same-post set (Phase 1 task 4), which is a test set only and is never used for tuning |

Reported but not gated: "Needs a look" rates for honest people (per pair and per person), the tuning-set numbers
(labelled as tuning), and the real-set numbers pooled over the split.

A pass mark counts as **met** only if it holds at all four levels for that dataset. Results that fail are reported
as failing; the rule is not re-tuned on held-out data.

## 3. Per-person simulation (fixed before running)

Script: `scripts/eval-per-person.ts` (reads the per-pair rows written by `scripts/eval.ts`).

- **Honest people** = original screenshots (kind `original`). Each person submits one proof.
- **Primary model (independent pairs):** a campaign of N people in submit order. Person k (k = 2..N) is compared with
  the k - 1 earlier people; each of those comparisons takes the verdict of an honest original-vs-original pair drawn
  uniformly at random (with replacement) from that dataset / split / level. Person k counts as **"Likely copy"** if at
  least one comparison is "Likely copy", and as **"Needs a look"** if at least one comparison is "Needs a look" and
  none is "Likely copy" (the count of people with any "Needs a look" is reported too). This ignores that some
  screenshots are more flag-prone than others; for a fixed pair rate, independence gives at least as many flagged
  people as positive correlation does, so it is the conservative choice.
- **Secondary model (image draw), reported for comparison:** each person draws an original image uniformly with
  replacement; a pair of people uses the real pair row of their two images; when both drew the same image, that
  comparison is replaced by a uniformly drawn honest pair row (two people never submit the identical file honestly).
- **Trials:** 10,000 campaigns per (dataset, split, level, N), PRNG mulberry32 with seed 20261230.
  Reported: mean, 5th-95th percentile, min-max, as counts and as % of N.
- **Small-sample honesty:** when zero honest pairs of a kind are flagged, the simulation can only say 0. The doc then
  also reports the rule-of-three 95% upper bound on the pair rate (3 / number of pairs) and the per-person rate that
  bound would imply at N = 100 and N = 500.
- **Copiers (per person):** every copy image is one copier who submits after the person they copied. A copier is caught
  at the strongest verdict among their comparisons with the copied original and with any earlier copy of the same
  original (copyA before copyB, as in the eval pair order). Reported as Likely copy / Needs a look / missed.

## 4. Tuning set and held-out set

Deterministic split, decided before looking at any per-pair rows by split:

- **Synthetic set (`eval/synthetic`, ids from `labels.json`)**: split by post id.
  - Tuning: posts **p00, p02, p04, p06, p08** (even post number) and every image of those posts (originals, copyA,
    copyB).
  - Held-out: posts **p01, p03, p05, p07, p09** (odd post number) and every image of those posts.
  - Each split has 20 originals (5 posts x 4 viewers). Copies always follow their original.
- **Real set (`eval/private`, never committed; referred to by 8-character file prefix only)**: within each set, the
  originals are sorted by prefix; even positions (0, 2, 4, ...) go to tuning, odd positions to held-out. Copies follow
  their original.
  - twitter, tuning: 27111096, 405fe914, 46564fcc, 8c06df31, bebdca94
  - twitter, held-out: 40024ebb, 43979cd2, 675908c5, 9a50d7a5, d7f15c0d
  - whatsapp, tuning: 0da1545c, 6d094e6e, cee5c4ee
  - whatsapp, held-out: 64f30d7d, c2c5af44
  - Copies, tuning (11): 27111096~crop10, 405fe914~resize06_wa, 46564fcc~jpeg60, 8c06df31~crop18,
    bebdca94~crop15_jpeg70, 0da1545c~jpeg55, 0da1545c~crop15_jpeg70, 6d094e6e~crop12, 6d094e6e~crop8_tg,
    cee5c4ee~double, cee5c4ee~jpeg50_tg
  - Copies, held-out (9): 40024ebb~wa, 43979cd2~crop8_wa, 675908c5~crop20, 9a50d7a5~wa_twice, d7f15c0d~jpeg50_wa,
    64f30d7d~crop18, 64f30d7d~resize07_double, c2c5af44~tg, c2c5af44~crop20
- **Pairs**: a pair belongs to a split only if **both** images are in that split. Pairs across the split are not used
  for tuning or for the held-out numbers (they are still in the full eval report).
- **Same-post set (Phase 1 task 4)**: generated separately (`eval/samepost`), test only, never used for tuning.

Known limitation, stated up front: the held-out real set is small (7 originals, 21 honest original pairs, 9 copies),
so a single honest "Likely copy" pair there is 1 in 21 pairs and would fail PM1 by itself. Real numbers are reported
with that in mind.

## Pre-registration record

- Pre-registration commit: **cacd5070b84e69f3571b2bb43c0bd4174cdefde8** (`cacd507`), 2026-12-31 00:13:25 +0100
  (2026-12-30 23:13 UTC), "Phase 1: pre-register pass marks and tuning/held-out split (before any Phase 1 evaluation)".
- "Likely copy" boundary chosen on the tuning set and frozen: `3d6b66b`, 2026-12-30 23:17 UTC
  (`likelyContentInliers` 500, `likelyHashMax` 2, `likelyHashContentInliers` 200 in `src/engine/config.ts`). Flag
  thresholds unchanged.
- Held-out evaluation: the full eval `eval/out/report.json` (generated 2026-12-30 23:17 UTC, after 3d6b66b) and the
  same-post set `eval/out/report-samepost-{level}.json` (23:19 UTC), evaluated once; per-person numbers from
  `scripts/eval-per-person.ts`. Results and pass / fail: `docs/eval-results.md`, section "Phase 1". Nothing was re-tuned
  after the held-out numbers were seen.

## Addendum (2026-12-31)

Details the sections above did not fix, decided while writing `scripts/eval-per-person.ts` and before running it:

- Primary model: instead of drawing the k - 1 honest pair rows one by one, each person's outcome is drawn once from the
  exact distribution of k - 1 uniform draws with replacement (categorical with the empirical "Likely copy" and "Needs a
  look" rates). Same distribution, needed to run 10,000 campaigns at N = 500.
- Same-post set per person: honest pairs are the within-post original pairs (the set has no cross-post rows); in the
  secondary model each simulated campaign is one post, drawn uniformly, and people draw originals of that post.
- Copier catch counts the comparison with an earlier copy of the same original as the sibling row (image A is the
  earlier copy, as in the eval pair order).
