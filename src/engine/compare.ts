import { resolveConfig, type EngineConfig } from "./config";
import { decodeOrb, type DecodedOrb } from "./fingerprint";
import { hammingHex } from "./hash";
import { getCV } from "./opencv";
import { clusterRegions } from "./regions";
import type { CompareResult, FlagKind, Fingerprint, Outcome, Point, Reason } from "./types";

export interface ContentMatch {
  goodMatches: number;
  /** Inlier positions in image A and B, same order. */
  a: Point[];
  b: Point[];
}

function contentIndices(orb: DecodedOrb, height: number, cfg: EngineConfig): number[] {
  const lo = cfg.contentTop * height;
  const hi = cfg.contentBottom * height;
  const idx: number[] = [];
  for (let i = 0; i < orb.count; i++) {
    const y = orb.points[i * 2 + 1]!;
    if (y >= lo && y <= hi) idx.push(i);
  }
  return idx;
}

function descriptorMat(orb: DecodedOrb, idx: number[]) {
  const cv = getCV();
  const m = new cv.Mat(idx.length, 32, cv.CV_8U);
  const data: Uint8Array = m.data;
  for (let r = 0; r < idx.length; r++) data.set(orb.descriptors.subarray(idx[r]! * 32, idx[r]! * 32 + 32), r * 32);
  return m;
}

/**
 * ORB matching restricted to the content band of both images: BFMatcher (Hamming) kNN k=2, Lowe ratio,
 * then RANSAC homography. Keypoints outside the band are dropped before matching, so every inlier lies
 * in the content band of both images (as in the spike's orb_match_content / spread.inlier_points).
 */
export function matchContent(fpA: Fingerprint, fpB: Fingerprint, config?: Partial<EngineConfig>): ContentMatch {
  const cfg = resolveConfig(config);
  const A = decodeOrb(fpA);
  const B = decodeOrb(fpB);
  const ia = contentIndices(A, fpA.height, cfg);
  const ib = contentIndices(B, fpB.height, cfg);
  const empty: ContentMatch = { goodMatches: 0, a: [], b: [] };
  if (ia.length < 2 || ib.length < 2) return empty;

  const cv = getCV();
  const da = descriptorMat(A, ia);
  const db = descriptorMat(B, ib);
  const bf = new cv.BFMatcher(cv.NORM_HAMMING, false);
  const knn = new cv.DMatchVectorVector();
  const good: Array<[number, number]> = [];
  try {
    bf.knnMatch(da, db, knn, 2);
    for (let i = 0; i < knn.size(); i++) {
      const pair = knn.get(i);
      if (pair.size() === 2) {
        const m0 = pair.get(0);
        const m1 = pair.get(1);
        if (m0.distance < cfg.loweRatio * m1.distance) good.push([ia[m0.queryIdx]!, ib[m0.trainIdx]!]);
      }
      pair.delete?.();
    }
  } finally {
    da.delete();
    db.delete();
    bf.delete();
    knn.delete();
  }
  if (good.length < 4) return { ...empty, goodMatches: good.length };

  const src: number[] = [];
  const dst: number[] = [];
  for (const [qa, qb] of good) {
    src.push(A.points[qa * 2]!, A.points[qa * 2 + 1]!);
    dst.push(B.points[qb * 2]!, B.points[qb * 2 + 1]!);
  }
  const srcMat = cv.matFromArray(good.length, 1, cv.CV_32FC2, src);
  const dstMat = cv.matFromArray(good.length, 1, cv.CV_32FC2, dst);
  const mask = new cv.Mat();
  let H: { delete(): void; empty(): boolean } | null = null;
  const a: Point[] = [];
  const b: Point[] = [];
  try {
    H = cv.findHomography(srcMat, dstMat, cv.RANSAC, cfg.ransacThreshold, mask);
    if (H && !H.empty() && mask.rows === good.length) {
      const md: Uint8Array = mask.data;
      for (let i = 0; i < good.length; i++) {
        if (md[i]) {
          a.push({ x: src[i * 2]!, y: src[i * 2 + 1]! });
          b.push({ x: dst[i * 2]!, y: dst[i * 2 + 1]! });
        }
      }
    }
  } finally {
    srcMat.delete();
    dstMat.delete();
    mask.delete();
    H?.delete();
  }
  return { goodMatches: good.length, a, b };
}

/** Number of the `strips` equal horizontal strips of the content band (image A) that contain an inlier. */
export function stripSpread(pointsA: Point[], heightA: number, config?: Partial<EngineConfig>): number {
  const cfg = resolveConfig(config);
  const used = new Set<number>();
  for (const p of pointsA) {
    const rel = (p.y / heightA - cfg.contentTop) / (cfg.contentBottom - cfg.contentTop);
    used.add(Math.min(cfg.strips - 1, Math.max(0, Math.trunc(rel * cfg.strips))));
  }
  return used.size;
}

export interface Decision {
  outcome: Outcome;
  flags: FlagKind[];
  needsClock: boolean;
}

/** The decision rule from the spike (final rule + strip-spread rule for feature-based flags). */
export function decide(
  m: { hashDistance: number; contentInliers: number; stripSpread: number; clockEq: boolean; clocksKnown: boolean },
  config?: Partial<EngineConfig>,
): Decision {
  const cfg = resolveConfig(config);
  const h = m.hashDistance;
  const c = m.contentInliers;
  const spreadOk = m.stripSpread >= cfg.minStripSpread;
  const flags: FlagKind[] = [];
  if (h <= cfg.hashSame) flags.push("hash");
  if (spreadOk) {
    if (c >= cfg.contentMatch) flags.push("content-match");
    if (h <= cfg.hashNear && c >= cfg.hashContentInliers) flags.push("hash+content");
    if (c >= cfg.clockContentInliers && m.clockEq) flags.push("content+clock");
  }
  let outcome: Outcome = "not-duplicate";
  if (flags.includes("hash") || (flags.includes("content-match") && h <= cfg.hashNear)) outcome = "same-image";
  else if (flags.length > 0) outcome = "same-screen-details";
  const needsClock = !m.clocksKnown && spreadOk && c >= cfg.clockContentInliers && c < cfg.contentMatch;
  return { outcome, flags, needsClock };
}

export interface CompareOptions {
  config?: Partial<EngineConfig>;
  /** Override the clocks stored on the fingerprints (H:MM or null = unreadable). */
  clockA?: string | null;
  clockB?: string | null;
}

/**
 * Compare two fingerprints. Synchronous; requires `await init()`.
 * Clocks are taken from options or from `fingerprint.clock`; if neither is set, clockEq is false and
 * `needsClock` tells you whether reading them could change the outcome (see compareImages()).
 */
export function compare(fpA: Fingerprint, fpB: Fingerprint, options: CompareOptions = {}): CompareResult {
  const cfg = resolveConfig(options.config);
  const ph = hammingHex(fpA.phash, fpB.phash);
  const dh = hammingHex(fpA.dhash, fpB.dhash);
  const h = Math.min(ph, dh);
  const match = matchContent(fpA, fpB, cfg);
  const c = match.a.length;
  const s = stripSpread(match.a, fpA.height, cfg);
  const clockA = options.clockA !== undefined ? options.clockA : fpA.clock;
  const clockB = options.clockB !== undefined ? options.clockB : fpB.clock;
  const clocksKnown = clockA !== undefined && clockB !== undefined;
  const clockEq = !!clockA && !!clockB && clockA === clockB;
  const d = decide({ hashDistance: h, contentInliers: c, stripSpread: s, clockEq, clocksKnown }, cfg);

  const reasons: Reason[] = [];
  const has = (k: FlagKind) => d.flags.includes(k);
  if (has("hash")) {
    reasons.push({ kind: "hash", flagged: true, text: `Images are near-identical (perceptual hash distance ${h}/64)` });
  } else {
    reasons.push({
      kind: "info-hash",
      flagged: false,
      text: h <= cfg.hashNear ? `Images look very similar (perceptual hash distance ${h}/64)` : `Images are not near-identical (perceptual hash distance ${h}/64)`,
    });
  }
  const featureText = `${c} matching visual features spread across ${s} of ${cfg.strips} screen strips`;
  if (has("content-match")) reasons.push({ kind: "content-match", flagged: true, text: featureText });
  if (has("hash+content")) {
    reasons.push({ kind: "hash+content", flagged: true, text: `Similar image (hash distance ${h}/64) with ${c} matching visual features across ${s} of ${cfg.strips} screen strips` });
  }
  if (has("content+clock")) {
    reasons.push({ kind: "content+clock", flagged: true, text: `${featureText}, and the same status-bar clock ${clockA} in both` });
  }
  if (!has("content-match") && !has("hash+content") && !has("content+clock")) {
    if (c >= cfg.hashContentInliers && s < cfg.minStripSpread) {
      reasons.push({
        kind: "info-spread",
        flagged: false,
        text: `${c} matching visual features, but only in ${s} of ${cfg.strips} screen strips (need ${cfg.minStripSpread}); likely a shared app layout, not a copy`,
      });
    } else {
      reasons.push({ kind: "info-content", flagged: false, text: `${featureText} (not enough to flag)` });
    }
  }
  if (clockA && clockB) {
    reasons.push({
      kind: "info-clock",
      flagged: false,
      text: clockEq ? `Same status-bar clock ${clockA} in both` : `Different status-bar clocks (${clockA} vs ${clockB})`,
    });
  }

  const round = (p: Point): Point => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
  return {
    outcome: d.outcome,
    isDuplicate: d.outcome !== "not-duplicate",
    flags: d.flags,
    reasons,
    metrics: {
      phashDistance: ph,
      dhashDistance: dh,
      hashDistance: h,
      goodMatches: match.goodMatches,
      contentInliers: c,
      stripSpread: s,
      clockA,
      clockB,
      clockEq,
    },
    needsClock: d.needsClock,
    matches: { a: match.a.map(round), b: match.b.map(round), regions: clusterRegions(match.a, match.b, cfg.maxRegions) },
    imageA: { width: fpA.width, height: fpA.height },
    imageB: { width: fpB.width, height: fpB.height },
  };
}
