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
  /** Max number of matched regions reported for the UI. */
  maxRegions: 4,
  /** Status-bar clock OCR crop. */
  clockCropTop: 0.05,
  clockCropLeft: 0.32,
  clockUpscale: 4,
  clockBorder: 40,
};

export type EngineConfig = typeof DEFAULT_CONFIG;

export function resolveConfig(overrides?: Partial<EngineConfig>): EngineConfig {
  return { ...DEFAULT_CONFIG, ...overrides };
}
