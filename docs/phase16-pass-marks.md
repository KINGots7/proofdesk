# Phase 1.6: "Same post, different screenshot" rule and pre-registered pass marks

Written and committed on 2026-12-31 (UTC) **before** the new same-post test set was generated: when this file was
committed, `eval/samepost3/` did not exist and none of its images had been made, and the Phase 1.6 rule had not been
run on any earlier set (synthetic, real, Phase 1 / 1.5 same-post sets, demo). The commit that adds this file is the
pre-registration; its hash goes in the "Pre-registration record" at the end (added later, since a commit cannot
contain its own hash). Sections 1-5 are not changed after that commit; corrections go in a dated addendum.

What was known when this was written: all Phase 1 and Phase 1.5 results (`docs/eval-results.md`), and the reviewer's
prototype results for this rule (reviewer's runs, not repeated here before this commit): demo flagged 21 -> 10 of 100
(all 10 copies, no honest proof); fresh (Phase 1.5) same-post set: honest people "Needs a look" about 98% -> about 20%
at N = 100, copies caught 45-46 of 50; older synthetic set 57-58 of 60 caught. The real private set was not tested by
the reviewer.

## 1. The rule (frozen in `src/engine/config.ts`, `diffLook*`; code in `src/engine/difference.ts`, `differenceLevel`)

The first stage (Phase 1 engine) and the second stage's measurements (Phase 1.5 difference check: alignment, tile
scores, thresholds `diff*`) are **unchanged**. Only the level given to a pair the first stage flags changes:

1. **Likely copy: unchanged** (aligned, at least 25 body tiles, at most 1% of body tiles differ, at least 4 status-bar
   tiles visible in both images and none differs).
2. Every other flagged pair:
   - not aligned, or fewer than 25 body tiles: **Needs a look**;
   - **Needs a look** if (a) body differs <= 0.5% AND (status bar unreadable OR <= 50% of status-bar tiles differ), or
     (b) status bar readable, <= 5% of status-bar tiles differ, AND body differs <= 20%;
   - otherwise **"Same post, different screenshot"** (verdict `same-post`).
   "Body differs" = differing body tiles / body tiles; "status bar readable" = at least 4 status-bar tiles visible in
   both images (the Phase 1.5 `diffBarMinTiles`); fractions are compared exactly (`<=`).
   If the grey images are not available, the pair stays Needs a look (never Same post).
3. "Same post, different screenshot" is **not a flag**: the submission stays pending (a reviewer can still approve /
   reject it). It is **never hidden**: the match is stored, the submission has its own filter in the review queue
   ("Same post, different screenshot (N) · not flagged", collapsed group at the end of "All" / "Pending" with its
   count always shown), the pair view and "What's different" work as for flags, and the CSV `flag_status` has its own
   value "Same post, different screenshot (#N)". A Likely copy or Needs a look match on the same submission wins.

## 2. New same-post test set (generated after this commit)

- Generator: `python eval/generator/generate.py --samepost3` (code committed with this file): **new seed 20261233**,
  **5 new fake posts** (`NEW_POSTS_16`, indices 15-19: never rendered before; not in `eval/synthetic`,
  `eval/samepost`, `eval/samepost2` or the demo set), phones `ios, android, android-l, ios, android`. Same composition
  as the Phase 1 / 1.5 same-post sets: 40 honest people per post (200 originals, 3,900 within-post honest pairs per
  level), 20 copyA (file edits of an original), 20 copyB (re-rendered: badge, scroll, counts, scale) and 10 copyB with
  ONLY the status-bar clock edited (ids `*_c`).
- Output `eval/samepost3/`: images not committed; `labels.json` and `SHA256SUMS` committed.
- Evaluated **once**, same pipeline as Phase 1.5: first stage `scripts/eval.ts --datasets samepost3` (clock OCR on,
  lazy, as shipped) at the four compression levels (delivered, whatsapp, telegram, double); second stage
  `scripts/eval-stage2.ts` (now with the Phase 1.6 level); per person `scripts/eval-per-person.ts --samepost3` with the
  pre-registered Phase 1 method (independent-pairs primary model, image-draw secondary model with one post per
  campaign, 10,000 campaigns, mulberry32 seed 20261230, rule-of-three bounds for zero counts). Within-post pairs only.

## 3. Pass marks (new same-post set, each of the four levels)

| # | Pass mark | Statistic |
|---|---|---|
| P16-1 | **At most 2% of honest people "Likely copy"** at N = 100 | mean over 10,000 simulated campaigns, independent-pairs model |
| P16-2 | **At least 90% of copies caught across Likely copy + Needs a look** | per pair: each of the 50 copies vs its own original; "Same post, different screenshot" and "not flagged" both count as **missed** |

A mark is **met** only if it holds at all four levels. Reported with them, not gated: honest "Needs a look" and
"Same post" rates per pair and per person (N = 100 and 500, both models), copies by type (file edit / re-render /
clock-only edit) as Likely copy / Needs a look / missed as Same post / missed because the first stage did not flag,
and the per-copier numbers.

Decision (reviewer's fallback, fixed now): if P16-2 is missed at any level, the Phase 1.5 rule stays in the app (every
flagged pair that is not Likely copy is Needs a look), "Needs a look" is sorted by strongest match, and Phase 2 starts
anyway; no extra tuning. P16-1 cannot be changed by this rule (Likely copy is unchanged); if it fails it is reported.

## 4. Reruns of the earlier sets (reported, same two marks applied, not the gate)

The rule only uses the stored tile counts, so the Phase 1.6 level is re-applied to the Phase 1.5 second-stage rows
(`scripts/apply-phase16.ts`, with a rerun of the difference check on a sample of pairs to confirm identical counts):
synthetic and real (Phase 1 split: held-out against P16-1 / P16-2, tuning for reference), the Phase 1 same-post set
and the Phase 1.5 fresh same-post set (both already seen by the reviewer's prototype, so not clean tests). The demo
campaign is rebuilt with `scripts/build-demo.ts` (both stages run on all 4,950 pairs); no proof is removed or
re-rolled to change its count. The real held-out set is small (21 honest pairs, 9 copies).

## 5. No re-tuning

Results are reported as they are. No threshold is changed after the new set is evaluated. A port bug found afterwards
is fixed without changing thresholds, with results before and after reported.

Known limits: everything except the small real set is synthetic, from the same renderer; the 50-copy sets give coarse
catch rates (one copy = 2 points); "Same post, different screenshot" removes the flag from re-rendered copies whose
content changed a lot (badge, scroll, counts), which is the expected cost of this rule and is exactly what P16-2 checks.

## Pre-registration record

- Pre-registration commit: **416024315261904505889726f7843191dd18dbbe** (`4160243`), 2026-12-31 06:30:59 +0100
  (05:30 UTC), pushed to `origin/main` before the set existed. `eval/samepost3/` did not exist at that commit.
- Set generated right after it (`python eval/generator/generate.py --samepost3`, 05:31 UTC; `labels.json` and
  `SHA256SUMS` committed afterwards, images not committed) and evaluated once: first stage `scripts/eval.ts --datasets
  samepost3`, second stage `scripts/eval-stage2.ts` (Phase 1.6 rule, now `--phase16`), per person
  `scripts/eval-per-person.ts --samepost3`. Outputs (not committed): `eval/out/report-samepost3-{level}.json`,
  `eval/out/report-stage2-samepost3-{level}.json`, `eval/out/per-person-phase16.{json,md}`.
- Result: **P16-1 met, P16-2 missed** (44/50 = 88% at every level). Per section 3, the fallback was applied: the app
  keeps the Phase 1.5 rule (`diffSamePost: false` in `src/engine/config.ts`), "Needs a look" is sorted by strongest
  match, Phase 2 starts. No threshold was changed. Details: `docs/eval-results.md`, "Phase 1.6".

## Addendum (2026-12-31, after the run)

The only code change after the run is the switch that turns the Phase 1.6 level off in the app (the fallback fixed in
section 3) and the scripts' flag to turn it back on for the record (`eval-stage2.ts --phase16`,
`apply-phase16.ts` passes it). The rule itself (section 1) and its thresholds are unchanged.
