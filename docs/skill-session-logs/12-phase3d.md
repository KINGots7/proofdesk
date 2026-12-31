# 12: Phase 3D: diagnosis correction, rescueMinInliers 150 -> 40, wording/layout, copy link (2026-12-31)

Redacted: account ID, bucket names, test accounts, local paths. No production campaign was deleted, approved or
rejected, and "Run check again" was not run on production in this session. No Bedrock.

## A. Diagnosis correction and final engine change
- Reviewer: phone test #1 (Tempest) / #2 (Sam) were two separate screenshots of the same post, one cropped, so
  "not flagged" is correct. Log 11, `docs/phase3c-pass-marks.md` and `docs/eval-results.md` now carry this correction.
  The true crop is #3 Dora / #5 Love; Mohammed is rechecking that pair himself.
- Pre-registration `0c4ad34`: `rescueMinInliers` 150 -> 40 (only engine change), pass marks, samepost5 generator.
- UI + correction committed in `880e53a`.
- Results: P3D-1 met (+0.00 points on every set / split / level; demo 11 -> 11 of 90). P3D-2 met: samepost5
  delivered top crops 9 of 10 at 40 (7 of 10 at 150). **Kept 40.** Details: `docs/eval-results.md`, "Phase 3D".
- README: new "Limits" section, including "Two separate screenshots of the same post by one person can pass as
  different proofs."
- `npx vitest run`: 18 files, 158 tests passed. `npx tsc --noEmit`: ok.

## B. Wording and layout, and the copy link
Local screenshots (demo / synthetic data only), in `docs/screenshots/`:
- `phase3d-390-case1-identical-no-bar.png`: 390px, Needs a look, the new identical-content sentence.
- `phase3d-390-case2-differs.png`: 390px, "About 33% (about 1 in 3) of the visible content is different ...".
- `phase3d-390-technical-details.png`: 390px, Technical details opened, Signals with "yes, but ...".
- `phase3d-copy-link-{chrome-390x844,webkit-375x667,webkit-390x844,webkit-430x932}[-copied].png`: one-line
  shortened submission link, "Copy link" -> "Copied", "Open" beside it. No horizontal overflow at any size
  (scrollWidth = innerWidth); the link is clipped with an ellipsis on one line.
- Observation: in case 1 a grey rule footnote under "What's different" ("Likely copy needs at most 1% ...") is
  still shown; the grey intro and the "cannot be a Likely copy" line are replaced as asked.
