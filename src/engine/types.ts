/** Minimal RGBA image shape shared by browser ImageData and the Node loader. */
export interface ImageDataLike {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel, row-major, length = width * height * 4. */
  data: Uint8ClampedArray | Uint8Array;
}

/** JSON-serialisable fingerprint of one screenshot. Can be stored and compared without the image. */
export interface Fingerprint {
  /** Format version, bump when the algorithm changes in a way that breaks comparisons. */
  v: 1;
  width: number;
  height: number;
  /** 64-bit perceptual hash (imagehash.phash compatible), 16 hex chars. */
  phash: string;
  /** 64-bit difference hash (imagehash.dhash compatible), 16 hex chars. */
  dhash: string;
  orb: {
    count: number;
    /** base64 of little-endian Float32 [x0, y0, x1, y1, ...] keypoint positions in pixels. */
    keypoints: string;
    /** base64 of count * 32 bytes of ORB descriptors. */
    descriptors: string;
  };
  /**
   * Status-bar clock as H:MM. `null` = OCR ran and read nothing.
   * Absent = OCR not run yet (it is lazy, see compareImages()).
   */
  clock?: string | null;
}

/** Pluggable status-bar clock reader (OCR). Returns "H:MM" or null. */
export interface ClockReader {
  readClock(image: ImageDataLike): Promise<string | null> | string | null;
}

export type FlagKind = "hash" | "content-match" | "hash+content" | "content+clock";
export type Outcome = "same-image" | "same-screen-details" | "not-duplicate";

export interface Reason {
  /** A flag kind when this reason triggered a flag; otherwise an informational kind. */
  kind: FlagKind | "info-hash" | "info-content" | "info-spread" | "info-clock";
  flagged: boolean;
  text: string;
}

export interface Point {
  x: number;
  y: number;
}

/** A group of matching features, for circling matching areas side by side in a UI. */
export interface MatchRegion {
  /** Number of inlier matches in this region. */
  count: number;
  a: { center: Point; radius: number; box: { x: number; y: number; width: number; height: number } };
  b: { center: Point; radius: number; box: { x: number; y: number; width: number; height: number } };
}

export interface CompareResult {
  outcome: Outcome;
  isDuplicate: boolean;
  flags: FlagKind[];
  reasons: Reason[];
  metrics: {
    phashDistance: number;
    dhashDistance: number;
    /** min(pHash, dHash) */
    hashDistance: number;
    /** Ratio-test matches between content-area features. */
    goodMatches: number;
    /** RANSAC inliers among content-area matches. */
    contentInliers: number;
    /** How many of the 10 content strips (image A) contain an inlier. */
    stripSpread: number;
    clockA: string | null | undefined;
    clockB: string | null | undefined;
    clockEq: boolean;
  };
  /** True when the clock tie-breaker could change the outcome but clocks are not known yet. */
  needsClock: boolean;
  matches: {
    /** Inlier keypoints: a[i] in image A corresponds to b[i] in image B (pixels). */
    a: Point[];
    b: Point[];
    regions: MatchRegion[];
  };
  imageA: { width: number; height: number };
  imageB: { width: number; height: number };
}
