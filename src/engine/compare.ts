import { resolveConfig, type EngineConfig } from "./config";
import { decodeOrb, fpSize, type DecodedOrb } from "./fingerprint";
import { hammingHex } from "./hash";
import { getCV } from "./opencv";
import { clusterRegions } from "./regions";
import type { CompareResult, FlagKind, Fingerprint, Outcome, Point, Reason, Verdict } from "./types";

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
  // keypoints and the content band are relative to the fingerprinted (border-trimmed) image
  const ia = contentIndices(A, fpSize(fpA).height, cfg);
  const ib = contentIndices(B, fpSize(fpB).height, cfg);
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
  /** Feature flags removed by the clock-mismatch rule (empty if it did not apply); the pair is then "needs-a-look". */
  vetoedFlags: FlagKind[];
  verdict: Verdict;
  needsClock: boolean;
}

export interface DecideInput {
  hashDistance: number;
  contentInliers: number;
  stripSpread: number;
  clockEq: boolean;
  clocksKnown: boolean;
  /** Both clocks read with high OCR confidence (>= clockVetoMinConfidence) and different. */
  clockMismatch?: boolean;
  /** A uniform border / re-frame was trimmed from either image (the veto is skipped then). */
  trimmed?: boolean;
}

/**
 * The decision rule from the spike (final rule + strip-spread rule for feature-based flags), plus the
 * clock-mismatch rule: two different status-bar clocks read with high confidence remove the feature-based flags
 * from `flags`/`outcome`, unless the hash flags the pair (near-identical image) or either image was re-framed
 * (its status bar may not be the original one). Since Phase 1 those pairs are NOT cleared: the verdict is
 * "needs-a-look" (a clock is easy to edit on a stolen proof), and the reviewer sees why.
 * Verdict: any surviving flag -> "likely-copy" if the match is very strong (config likely*), else "needs-a-look".
 */
export function decide(m: DecideInput, config?: Partial<EngineConfig>): Decision {
  const cfg = resolveConfig(config);
  const h = m.hashDistance;
  const c = m.contentInliers;
  const spreadOk = m.stripSpread >= cfg.minStripSpread;
  const flags: FlagKind[] = [];
  // A trimmed image's hash can collide with unrelated same-layout screenshots: require feature support then.
  const trimmedHashOk = !m.trimmed || (spreadOk && c >= cfg.trimmedHashMinInliers);
  if (h <= cfg.hashSame && trimmedHashOk) flags.push("hash");
  if (spreadOk) {
    if (c >= cfg.contentMatch) flags.push("content-match");
    if (h <= cfg.hashNear && c >= cfg.hashContentInliers) flags.push("hash+content");
    if (c >= cfg.clockContentInliers && m.clockEq) flags.push("content+clock");
  }
  const hashFlag = flags.includes("hash");
  const vetoApplies = !!m.clockMismatch && !m.trimmed && !hashFlag;
  const vetoedFlags = vetoApplies ? flags.splice(0) : [];
  let outcome: Outcome = "not-duplicate";
  if (hashFlag || (flags.includes("content-match") && h <= cfg.hashNear)) outcome = "same-image";
  else if (flags.length > 0) outcome = "same-screen-details";
  const inClockBand = spreadOk && c >= cfg.clockContentInliers && c < cfg.contentMatch;
  // Clocks matter if they could add a flag (tie-breaker band) or veto a feature flag.
  const vetoPossible = !hashFlag && !m.trimmed && flags.length > 0;
  const needsClock = !m.clocksKnown && (inClockBand || vetoPossible);
  const veryStrong = spreadOk && (c >= cfg.likelyContentInliers || (h <= cfg.likelyHashMax && c >= cfg.likelyHashContentInliers));
  const verdict: Verdict = flags.length > 0 ? (veryStrong ? "likely-copy" : "needs-a-look") : vetoedFlags.length > 0 ? "needs-a-look" : "not-flagged";
  return { outcome, flags, vetoedFlags, verdict, needsClock };
}

export interface EvidenceInput {
  hashDistance: number;
  contentInliers: number;
  stripSpread: number;
  clockA: string | null | undefined;
  clockB: string | null | undefined;
  /** Both clocks read with high OCR confidence and different. */
  clockMismatch: boolean;
  /** Feature flags were downgraded by the clock-mismatch rule. */
  clockDowngraded: boolean;
  trimmedA: boolean;
  trimmedB: boolean;
}

/**
 * Measured evidence for reviewers, strongest first. Only things the engine measured: hash distance, feature
 * matches, strips, clocks read by OCR, border trim. Never how or why a copy was made.
 */
export function evidenceFor(e: EvidenceInput, config?: Partial<EngineConfig>): string[] {
  const cfg = resolveConfig(config);
  const out: string[] = [];
  const h = e.hashDistance;
  if (h <= cfg.hashSame) out.push(`near-identical image hash (distance ${h} of 64)`);
  if (e.contentInliers > 0) {
    out.push(`${e.contentInliers} matching features`);
    out.push(`matching areas: ${e.stripSpread} of ${cfg.strips} strips`);
  }
  if (h > cfg.hashSame && h <= cfg.hashNear) out.push(`similar image hash (distance ${h} of 64)`);
  if (e.clockA && e.clockB) {
    if (e.clockA === e.clockB) out.push(`same status-bar clock ${e.clockA}`);
    else if (e.clockDowngraded) out.push(`different status-bar clocks ${e.clockA} vs ${e.clockB} (feature match kept for review)`);
    else if (e.clockMismatch) out.push(`different status-bar clocks ${e.clockA} vs ${e.clockB}`);
    else out.push(`different status-bar clocks ${e.clockA} vs ${e.clockB} (low OCR confidence)`);
  }
  if (e.trimmedA || e.trimmedB) {
    const which = e.trimmedA && e.trimmedB ? "both images" : e.trimmedA ? "the earlier image" : "the later image";
    out.push(`uniform border trimmed from ${which} before comparing`);
  }
  return out;
}

export interface CompareOptions {
  config?: Partial<EngineConfig>;
  /** Override the clocks stored on the fingerprints (H:MM or null = unreadable). */
  clockA?: string | null;
  clockB?: string | null;
  /** Override the clock OCR confidences (0-100) stored on the fingerprints. */
  clockConfidenceA?: number | null;
  clockConfidenceB?: number | null;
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
  const s = stripSpread(match.a, fpSize(fpA).height, cfg);
  const clockA = options.clockA !== undefined ? options.clockA : fpA.clock;
  const clockB = options.clockB !== undefined ? options.clockB : fpB.clock;
  const confA = options.clockConfidenceA !== undefined ? options.clockConfidenceA : fpA.clockConfidence;
  const confB = options.clockConfidenceB !== undefined ? options.clockConfidenceB : fpB.clockConfidence;
  const clocksKnown = clockA !== undefined && clockB !== undefined;
  const clockEq = !!clockA && !!clockB && clockA === clockB;
  const high = (x: number | null | undefined) => typeof x === "number" && x >= cfg.clockVetoMinConfidence;
  const clockMismatch = !!clockA && !!clockB && clockA !== clockB && high(confA) && high(confB);
  const trimmedA = !!fpA.trim;
  const trimmedB = !!fpB.trim;
  const d = decide({ hashDistance: h, contentInliers: c, stripSpread: s, clockEq, clocksKnown, clockMismatch, trimmed: trimmedA || trimmedB }, cfg);

  const reasons: Reason[] = [];
  const has = (k: FlagKind) => d.flags.includes(k) || d.vetoedFlags.includes(k);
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
        text: `${c} matching visual features, but only in ${s} of ${cfg.strips} screen strips (need ${cfg.minStripSpread})`,
      });
    } else {
      reasons.push({ kind: "info-content", flagged: false, text: `${featureText} (not enough to flag)` });
    }
  }
  if (d.vetoedFlags.length > 0) {
    // the feature reasons above stay for context but are marked as not flagging
    for (const r of reasons) if (d.vetoedFlags.includes(r.kind as FlagKind)) r.flagged = false;
    reasons.push({ kind: "clock-veto", flagged: false, text: `Different status-bar clocks ${clockA} vs ${clockB}: feature match kept for review` });
  } else if (clockA && clockB) {
    reasons.push({
      kind: "info-clock",
      flagged: false,
      text: clockEq ? `Same status-bar clock ${clockA} in both` : `Different status-bar clocks (${clockA} vs ${clockB})`,
    });
  }
  if (trimmedA || trimmedB) {
    const which = trimmedA && trimmedB ? "both images" : trimmedA ? "image A" : "image B";
    reasons.push({ kind: "info-content", flagged: false, text: `A uniform border (re-framed screenshot) was trimmed from ${which} before comparing` });
  }

  // report matches in original-image pixels (keypoints are relative to the trimmed image)
  const offA = fpA.trim ?? { x: 0, y: 0 };
  const offB = fpB.trim ?? { x: 0, y: 0 };
  const shift = (p: Point, o: { x: number; y: number }): Point => ({ x: p.x + o.x, y: p.y + o.y });
  const ptsA = match.a.map((p) => shift(p, offA));
  const ptsB = match.b.map((p) => shift(p, offB));
  const round = (p: Point): Point => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
  const evidence = evidenceFor({ hashDistance: h, contentInliers: c, stripSpread: s, clockA, clockB, clockMismatch, clockDowngraded: d.vetoedFlags.length > 0, trimmedA, trimmedB }, cfg);
  return {
    outcome: d.outcome,
    isDuplicate: d.outcome !== "not-duplicate",
    verdict: d.verdict,
    evidence,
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
      clockConfidenceA: confA,
      clockConfidenceB: confB,
      clockMismatch,
      trimmedA,
      trimmedB,
    },
    vetoedFlags: d.vetoedFlags,
    needsClock: d.needsClock,
    matches: { a: ptsA.map(round), b: ptsB.map(round), regions: clusterRegions(ptsA, ptsB, cfg.maxRegions) },
    imageA: { width: fpA.width, height: fpA.height },
    imageB: { width: fpB.width, height: fpB.height },
  };
}
