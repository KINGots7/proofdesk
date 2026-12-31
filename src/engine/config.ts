/**
 * All duplicate-check thresholds in one place.
 * Values come from the Python spike (eval/spike-reference/results.md). opencv.js ORB can differ
 * slightly from Python OpenCV, so recalibrate with `npm run eval` before changing them.
 */
export const DEFAULT_CONFIG = {
  /** ORB features detected per image. */
  orbFeatures: 1500,
  /** Lowe ratio test. */
  loweRatio: 0.75,
  /** RANSAC reprojection threshold in pixels. */
  ransacThreshold: 5.0,
  /** Content band as a fraction of image height: excludes status bar/app header (top) and nav bar (bottom). */
  contentTop: 0.13,
  contentBottom: 0.88,
  /** Number of equal horizontal strips the content band is divided into for the spread measure. */
  strips: 10,
  /**
   * Hash flag: min(pHash, dHash) <= this means near-identical image.
   * 4 in the spike; 3 since the milestone-1 eval (docs/eval-results.md): at 4, unrelated screenshots with the
   * same app layout and theme were flagged by the hash alone.
   */
  hashSame: 3,
  /**
   * Hash flag on a border-trimmed pair (milestone 2): when either image was trimmed, the whole-image hash of the
   * trimmed crop can collide with an unrelated screenshot of the same layout (run 4: p08v07_a vs p02v11* at
   * hash distance 0 with only 33-71 content inliers). Then the hash flag also needs content inliers >= this and
   * strip spread >= minStripSpread. Real trimmed copies in run 4 had 166+ inliers, unrelated collisions <= 71.
   */
  trimmedHashMinInliers: 120,
  /**
   * Feature flags need inliers in at least this many strips (does not apply to the hash flag).
   * 5 in the spike; 6 since the milestone-1 eval (removes a real profile-page false flag at 5 strips).
   */
  minStripSpread: 6,
  /** content inliers >= this -> 'content-match'. */
  contentMatch: 220,
  /** min hash <= hashNear and content inliers >= hashContentInliers -> 'hash+content'. */
  hashNear: 8,
  hashContentInliers: 170,
  /** content inliers >= this and equal status-bar clocks -> 'content+clock'. */
  clockContentInliers: 190,
  /**
   * Phase 1 verdict levels. A flagged pair (any flag above, after the clock rule) is "likely-copy" only when the
   * match is very strong, otherwise "needs-a-look". Very strong = strip spread >= minStripSpread and either
   *   content inliers >= likelyContentInliers, or
   *   hash distance <= likelyHashMax and content inliers >= likelyHashContentInliers.
   * Chosen on the Phase 1 TUNING set only (docs/phase1-pass-marks.md, eval run 5 rows): the strongest honest tuning
   * pair had 400 inliers (any hash) and 153 inliers at hash <= 2 (hash 3 honest pairs reached 381 inliers, so hash 3
   * is not used); both thresholds sit about 25-30% above those. Frozen before the held-out evaluation.
   */
  likelyContentInliers: 500,
  likelyHashMax: 2,
  likelyHashContentInliers: 200,
  /**
   * Phase 1.5 second stage ("difference check", src/engine/difference.ts; port of the reviewer's
   * scripts/difference_check_prototype.py). Runs ONLY on pairs the first stage above already flags and then sets the
   * verdict level; it never flags or clears a pair. Both proofs are kept as a 585 px wide greyscale image; B is aligned
   * onto A (ORB + RANSAC similarity), both are blurred, and small tiles are compared with normalised cross-correlation
   * (best of a +-3 px search). The first-stage `likely*` boundary above is no longer used for the shown verdict (it is
   * kept as `stage1Verdict` for the eval).
   *   Likely copy  = aligned, >= diffBodyMinTiles body tiles, at most diffBodyMaxDifferFrac of them score < diffBodyScore,
   *                  AND >= diffBarMinTiles status-bar tiles visible in both with none scoring < diffBarScore.
   *   Needs a look = everything else that the first stage flagged (status bar missing or unreadable: never Likely copy).
   * Values are the prototype's, chosen by the reviewer on a separate tuning set; pre-registered in
   * docs/phase15-pass-marks.md before the fresh same-post test set existed. Do not tune them on test data.
   */
  diffWidth: 585,
  diffOrbFeatures: 1500,
  diffLoweRatio: 0.75,
  /** At least this many ratio-test matches and this many RANSAC inliers, or the pair is "not aligned". */
  diffMinMatches: 20,
  diffMinInliers: 20,
  diffRansacThreshold: 3,
  diffBlurSigma: 1.2,
  /** Search margin (px, 585-wide space) for each tile's best match. */
  diffPad: 3,
  /** Status bar = top 5% of image A. */
  diffBarFrac: 0.05,
  diffBarTile: 18,
  diffBarStep: 9,
  diffBodyTile: 26,
  diffBodyStep: 26,
  /** Tiles where both A and B have std < this are flat (background) and skipped. */
  diffFlatStd: 9,
  /** A tile whose A side has std <= this scores 0 (cannot be matched). */
  diffTemplStd: 2,
  diffBodyScore: 0.55,
  diffBodyMinTiles: 25,
  diffBodyMaxDifferFrac: 0.01,
  diffBarScore: 0.8,
  diffBarMinTiles: 4,
  /**
   * Phase 1.6 (reviewer's rule, pre-registered in docs/phase16-pass-marks.md before the new same-post test set existed).
   * Likely copy is unchanged (above). Every other pair the first stage flags is "Needs a look" when
   *   not aligned, or fewer than diffBodyMinTiles body tiles, or
   *   (a) body differs <= diffLookBodyStrictFrac AND (status bar unreadable OR <= diffLookBarLooseFrac of bar tiles differ), or
   *   (b) status bar readable, <= diffLookBarStrictFrac of bar tiles differ, AND body differs <= diffLookBodyLooseFrac;
   * otherwise "Same post, different screenshot" (verdict "same-post": not flagged, shown in its own filter).
   * Status bar readable = at least diffBarMinTiles status-bar tiles visible in both images.
   */
  /**
   * Phase 1.6 result (docs/eval-results.md, "Phase 1.6"): the rule missed its pre-registered catch mark on the new
   * same-post set (44/50 = 88% < 90% at every level), so per the reviewer's fallback the app keeps the Phase 1.5 rule:
   * this switch is OFF and every flagged pair that is not Likely copy is Needs a look. The Phase 1.6 code stays for the
   * record and the eval (scripts pass { diffSamePost: true }).
   */
  diffSamePost: false,
  diffLookBodyStrictFrac: 0.005,
  diffLookBarLooseFrac: 0.5,
  diffLookBarStrictFrac: 0.05,
  diffLookBodyLooseFrac: 0.2,
  /**
   * Phase 3C (reviewer's rule, pre-registered in docs/phase3c-pass-marks.md before it was tested): a pair the first
   * stage does NOT flag but with at least this many content inliers also gets the difference check (screenshot crops
   * whose matches sit in too few strips, e.g. around a large blurry image). It becomes "needs-a-look" (never
   * "likely-copy") only when aligned, >= diffBodyMinTiles body tiles and <= diffBodyMaxDifferFrac of them differ;
   * otherwise it stays "not-flagged". The only new threshold; no other value was changed.
   * Phase 3D (reviewer's final engine change, pre-registered in docs/phase3d-pass-marks.md before it was tested):
   * 150 -> 40, nothing else. Reverted to 150 if a pass mark fails.
   */
  rescueMinInliers: 40,
  /** Max number of merged differing areas kept for the UI. */
  diffMaxAreas: 60,
  /** Max number of matched regions reported for the UI. */
  maxRegions: 4,
  /** Status-bar clock OCR crop. */
  clockCropTop: 0.05,
  clockCropLeft: 0.32,
  clockUpscale: 4,
  clockBorder: 40,
  /**
   * Clock-mismatch rule (milestone 1.5, changed in Phase 1): if both status-bar clocks are read with tesseract word
   * confidence >= this (0-100) and they differ, feature-based flags are downgraded to "needs-a-look" (since Phase 1;
   * they were dropped before, which let an edited clock clear a flag). The hash flag still wins.
   * Below this, a clock read is "low confidence" and never vetoes. tessdata_fast gives 90+ on clean digits.
   */
  clockVetoMinConfidence: 80,
  /**
   * Uniform border / re-frame trim (milestone 1.5), see border.ts. A side is trimmed only when:
   * all four corners share one colour, at least `borderMinFrac` of that dimension is uniform lines,
   * and the first non-uniform line is a real frame edge (>= `borderEdgeFrac` of its pixels differ from
   * the border colour), so ordinary screenshots whose margins just happen to be plain are never trimmed.
   */
  /** Per-channel max abs difference (0-255) for a pixel to count as the border colour. Flat areas survive JPEG with a few levels of noise; a frame/screen step of >10 levels is clearly visible. */
  borderTolerance: 10,
  /** A line (row/column) is uniform when at least this fraction of its pixels match the border colour. */
  borderLineUniform: 0.98,
  /** Minimum border thickness per trimmed side, as a fraction of the image dimension (1% = 25 px on 2532). */
  borderMinFrac: 0.01,
  /** Maximum border thickness per side; a uniform run longer than this is not treated as a frame. */
  borderMaxFrac: 0.3,
  /** The first line inside the border must differ from the border colour in at least this fraction of pixels. */
  borderEdgeFrac: 0.5,
  /** Never trim to less than this fraction of the width or height. */
  borderMinKeep: 0.5,
};

export type EngineConfig = typeof DEFAULT_CONFIG;

export function resolveConfig(overrides?: Partial<EngineConfig>): EngineConfig {
  return { ...DEFAULT_CONFIG, ...overrides };
}
