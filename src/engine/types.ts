/** Minimal RGBA image shape shared by browser ImageData and the Node loader. */
export interface ImageDataLike {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel, row-major, length = width * height * 4. */
  data: Uint8ClampedArray | Uint8Array;
}

/** Content box kept after trimming a uniform border, in pixels of the original image. */
export interface TrimBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** JSON-serialisable fingerprint of one screenshot. Can be stored and compared without the image. */
export interface Fingerprint {
  /** Format version, bump when the algorithm changes in a way that breaks comparisons. */
  v: 2;
  /** Size of the original image. */
  width: number;
  height: number;
  /**
   * Uniform border / re-frame that was trimmed before fingerprinting (see border.ts), or null when none.
   * Hashes, ORB keypoints, the content band and the clock crop are all relative to this box.
   */
  trim: TrimBox | null;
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
  /** OCR confidence (0-100, tesseract word confidence) of `clock`; absent/null = unknown (treated as low). */
  clockConfidence?: number | null;
}

/** A clock read with its OCR confidence (0-100). */
export interface ClockRead {
  clock: string | null;
  confidence: number | null;
}

/**
 * Pluggable status-bar clock reader (OCR). Returns "H:MM" or null, or a ClockRead with confidence.
 * It is given the fingerprinted (border-trimmed) image, see fingerprintedImage().
 */
export interface ClockReader {
  readClock(image: ImageDataLike): Promise<string | null | ClockRead> | string | null | ClockRead;
}

export type FlagKind = "hash" | "content-match" | "hash+content" | "content+clock";
export type Outcome = "same-image" | "same-screen-details" | "not-duplicate";
/**
 * Phase 1 verdict shown to reviewers. "likely-copy" = very strong match (config: likely*), "needs-a-look" = any other
 * flag, or feature flags downgraded by the clock-mismatch rule. "not-flagged" = no flag.
 * Phase 1.6: "same-post" = "Same post, different screenshot": the first stage matched the pair but the second stage
 * measured clear differences (difference.ts, differenceLevel). NOT flagged (the submission stays pending), but kept and
 * shown to reviewers in its own filter with the pair view, and as its own CSV value. Never hidden.
 */
export type Verdict = "likely-copy" | "needs-a-look" | "same-post" | "not-flagged";

export interface Reason {
  /** A flag kind when this reason triggered a flag; otherwise an informational kind. */
  kind: FlagKind | "info-hash" | "info-content" | "info-spread" | "info-clock" | "clock-veto";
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
  /** Internal hash-vs-feature outcome (kept for the eval). Reviewers see `verdict`. */
  outcome: Outcome;
  /** outcome !== "not-duplicate": a flag survived the clock rule. Clock-downgraded pairs are false here but "needs-a-look". */
  isDuplicate: boolean;
  verdict: Verdict;
  /** Measured evidence only, strongest first, e.g. "matching areas: 8 of 10 strips", "same status-bar clock 2:14". */
  evidence: string[];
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
    clockConfidenceA: number | null | undefined;
    clockConfidenceB: number | null | undefined;
    /** Both clocks read with high confidence and different. */
    clockMismatch: boolean;
    /** Whether a uniform border was trimmed from image A / B before fingerprinting. */
    trimmedA: boolean;
    trimmedB: boolean;
  };
  /**
   * Feature flags dropped by the clock-mismatch veto (both clocks read with high confidence and different,
   * no hash flag, no border trimmed). Empty when the veto did not change the outcome.
   */
  vetoedFlags: FlagKind[];
  /** True when the clock tie-breaker or the clock veto could change the outcome but clocks are not known yet. */
  needsClock: boolean;
  matches: {
    /** Inlier keypoints: a[i] in image A corresponds to b[i] in image B (pixels). */
    a: Point[];
    b: Point[];
    regions: MatchRegion[];
  };
  imageA: { width: number; height: number };
  imageB: { width: number; height: number };
  /**
   * Phase 1.5: the first stage's own level (Phase 1 `likely*` rule), kept for the eval. Set when the second stage ran;
   * `verdict` is then the second stage's level.
   */
  stage1Verdict?: Verdict;
  /** Phase 1.5 second-stage difference check; present for pairs the first stage flagged (and Phase 3C rescued pairs). */
  difference?: DifferenceResult;
  /** Phase 3C: the first stage did not flag the pair; the difference check alone made it "needs-a-look". */
  rescued?: boolean;
}

/** 8-bit greyscale image, row-major, length = width * height. Phase 1.5 keeps one per proof, `diffWidth` (585) px wide. */
export interface GreyImage {
  width: number;
  height: number;
  data: Uint8Array;
}

/** Box as fractions (0-1) of the image's width / height, so it can be drawn on any rendering of that image. */
export interface FracBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A merged group of differing tiles: where it is in image A and (through the alignment) in image B. */
export interface DiffArea {
  part: "status-bar" | "body";
  /** Number of differing tiles merged into this area. */
  tiles: number;
  /** Lowest tile score in the area (normalised cross-correlation, 1 = identical). */
  minScore: number;
  a: FracBox;
  b: FracBox;
}

/** Why the second stage chose its level. */
export type DifferenceReason =
  | "match" // Likely copy: body and status bar match
  | "not-aligned" // too few feature matches / inliers to align B onto A
  | "too-few-body-tiles"
  | "body-differs"
  | "status-bar-missing" // fewer than diffBarMinTiles status-bar tiles visible in both images
  | "status-bar-differs"
  | "same-post"; // Phase 1.6: aligned, enough content, clear differences -> "Same post, different screenshot"

/** Phase 1.5 second-stage result (difference check). Plain JSON. */
export interface DifferenceResult {
  v: 1;
  /**
   * Level for a pair the first stage flagged. Never "not-flagged": the second stage does not drop pairs. Phase 1.6:
   * "same-post" (not flagged, still shown) when the measured differences are clear (see differenceLevel).
   */
  verdict: "likely-copy" | "needs-a-look" | "same-post";
  reason: DifferenceReason;
  aligned: boolean;
  /** RANSAC inliers of the alignment (0 when fewer than diffMinMatches matches). */
  inliers: number;
  /** Compared tiles and how many differ (score below the part's threshold). */
  body: { tiles: number; differ: number };
  bar: { tiles: number; differ: number; minScore: number | null };
  /** Differing areas (merged tiles), at most diffMaxAreas, largest first. */
  areas: DiffArea[];
  /** Image A area covered by B after alignment, as a fraction of A (1 = fully covered). */
  overlap: number;
}
