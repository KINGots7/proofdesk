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
