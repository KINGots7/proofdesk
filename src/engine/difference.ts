/**
 * Phase 1.5 second stage: the "difference check". TypeScript port of the reviewer's prototype
 * scripts/difference_check_prototype.py. It runs ONLY on pairs the first stage (compare.ts) already flags and sets the
 * verdict level: "likely-copy" when B, aligned onto A, matches A tile by tile (body AND status bar), otherwise
 * "needs-a-look". It never flags or clears a pair.
 *
 * Steps (same as the prototype; thresholds in config.ts, `diff*`):
 *  1. Each proof is kept as a greyscale image resized to 585 px wide (INTER_AREA): greyForDifference().
 *  2. ORB (1500) on both, Hamming kNN + ratio test; >= 20 matches, then a RANSAC similarity transform B -> A
 *     (rotation + uniform scale + shift, threshold 3 px) with >= 20 inliers. opencv.js has no
 *     estimateAffinePartial2D, so the RANSAC + least-squares refit is implemented here.
 *  3. B is warped onto A; both are Gaussian-blurred (sigma 1.2).
 *  4. Tiles fully inside the warped B and not flat in both images are scored with normalised cross-correlation
 *     (OpenCV TM_CCOEFF_NORMED semantics), best over a +-3 px search. Status bar: top 5% of A, 18 px tiles every 9 px.
 *     Body: the rest, 26 px tiles every 26 px.
 *  5. Rule: Likely copy iff >= 25 body tiles, at most 1% of them score < 0.55, AND >= 4 status-bar tiles with none
 *     < 0.80. Fewer than 4 status-bar tiles (cropped off, not visible): never Likely copy.
 *  6. Phase 1.6: other flagged pairs with clear measured differences become "same-post" ("Same post, different
 *     screenshot": not flagged, still shown); see differenceLevel().
 */
import { resolveConfig, type EngineConfig } from "./config";
import { getCV } from "./opencv";
import type { CompareResult, DiffArea, DifferenceReason, DifferenceResult, FracBox, GreyImage, ImageDataLike } from "./types";

/** Python's round() (half to even), as used by the prototype for the resized height. */
function roundHalfEven(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/**
 * The 585 px wide greyscale image kept per proof (whole image, no border trim). Same grey weights as
 * cv2.COLOR_BGR2GRAY, resized with INTER_AREA. Requires `await init()`.
 */
export function greyForDifference(img: ImageDataLike, config?: Partial<EngineConfig>): GreyImage {
  const cfg = resolveConfig(config);
  const cv = getCV();
  const rgba = new cv.Mat(img.height, img.width, cv.CV_8UC4);
  const gray = new cv.Mat();
  const small = new cv.Mat();
  try {
    rgba.data.set(img.data);
    cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
    const w = cfg.diffWidth;
    const h = Math.max(1, roundHalfEven((img.height * w) / img.width));
    cv.resize(gray, small, new cv.Size(w, h), 0, 0, cv.INTER_AREA);
    return { width: w, height: h, data: new Uint8Array(small.data.slice(0, w * h)) };
  } finally {
    rgba.delete();
    gray.delete();
    small.delete();
  }
}

// ------------------------------------------------------------------ grey image storage (deflate)

const MAGIC = 0x50444731; // "PDG1"

async function pipeThrough(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/** Compact storage form of a GreyImage: 12-byte header + deflate. Lossless; typically 80-200 KB per proof. */
export async function encodeGrey(g: GreyImage): Promise<Uint8Array> {
  const body = await pipeThrough(g.data, new CompressionStream("deflate"));
  const out = new Uint8Array(12 + body.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC);
  dv.setUint32(4, g.width);
  dv.setUint32(8, g.height);
  out.set(body, 12);
  return out;
}

export async function decodeGrey(bytes: Uint8Array | ArrayBuffer): Promise<GreyImage> {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  if (u.byteLength < 12 || dv.getUint32(0) !== MAGIC) throw new Error("not a ProofDesk grey image");
  const width = dv.getUint32(4);
  const height = dv.getUint32(8);
  const data = await pipeThrough(u.subarray(12), new DecompressionStream("deflate"));
  if (data.length !== width * height) throw new Error("grey image has the wrong size");
  return { width, height, data };
}

// ------------------------------------------------------------------ features + alignment

interface Orb {
  pts: Float32Array;
  desc: Uint8Array;
  count: number;
}
const orbCache = new WeakMap<GreyImage, Orb>();

function greyMat(g: GreyImage) {
  const cv = getCV();
  const m = new cv.Mat(g.height, g.width, cv.CV_8UC1);
  m.data.set(g.data);
  return m;
}

function orbOf(g: GreyImage, cfg: EngineConfig): Orb {
  const hit = orbCache.get(g);
  if (hit) return hit;
  const cv = getCV();
  const m = greyMat(g);
  const orb = new cv.ORB(cfg.diffOrbFeatures);
  const kps = new cv.KeyPointVector();
  const des = new cv.Mat();
  const noMask = new cv.Mat();
  try {
    orb.detectAndCompute(m, noMask, kps, des);
    const n = kps.size();
    const pts = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const kp = kps.get(i);
      pts[i * 2] = kp.pt.x;
      pts[i * 2 + 1] = kp.pt.y;
    }
    const out = { pts, desc: n > 0 ? new Uint8Array(des.data.slice(0, n * 32)) : new Uint8Array(0), count: n };
    orbCache.set(g, out);
    return out;
  } finally {
    m.delete();
    orb.delete();
    kps.delete();
    des.delete();
    noMask.delete();
  }
}

/** Ratio-test matches A (query) -> B (train): pairs of [indexA, indexB]. */
function ratioMatches(A: Orb, B: Orb, cfg: EngineConfig): Array<[number, number]> {
  if (A.count < 2 || B.count < 2) return [];
  const cv = getCV();
  const da = new cv.Mat(A.count, 32, cv.CV_8U);
  const db = new cv.Mat(B.count, 32, cv.CV_8U);
  da.data.set(A.desc);
  db.data.set(B.desc);
  const bf = new cv.BFMatcher(cv.NORM_HAMMING, false);
  const knn = new cv.DMatchVectorVector();
  const out: Array<[number, number]> = [];
  try {
    bf.knnMatch(da, db, knn, 2);
    for (let i = 0; i < knn.size(); i++) {
      const p = knn.get(i);
      if (p.size() === 2) {
        const m0 = p.get(0);
        const m1 = p.get(1);
        if (m0.distance < cfg.diffLoweRatio * m1.distance) out.push([m0.queryIdx, m0.trainIdx]);
      }
      p.delete?.();
    }
  } finally {
    da.delete();
    db.delete();
    bf.delete();
    knn.delete();
  }
  return out;
}

/** Similarity transform [a, -b, tx; b, a, ty] as [a, b, tx, ty]. */
export type Similarity = [number, number, number, number];

function mulberry32(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Least-squares similarity src -> dst over the given indices (closed form). */
function fitSimilarity(src: Float64Array, dst: Float64Array, idx: number[]): Similarity | null {
  const n = idx.length;
  if (n < 2) return null;
  let sx = 0, sy = 0, dx = 0, dy = 0;
  for (const i of idx) { sx += src[2 * i]!; sy += src[2 * i + 1]!; dx += dst[2 * i]!; dy += dst[2 * i + 1]!; }
  sx /= n; sy /= n; dx /= n; dy /= n;
  let den = 0, na = 0, nb = 0;
  for (const i of idx) {
    const xs = src[2 * i]! - sx, ys = src[2 * i + 1]! - sy, xd = dst[2 * i]! - dx, yd = dst[2 * i + 1]! - dy;
    den += xs * xs + ys * ys;
    na += xs * xd + ys * yd;
    nb += xs * yd - ys * xd;
  }
  if (den < 1e-9) return null;
  const a = na / den, b = nb / den;
  return [a, b, dx - (a * sx - b * sy), dy - (b * sx + a * sy)];
}

/**
 * RANSAC similarity src -> dst, like cv2.estimateAffinePartial2D (2-point samples, threshold in px, confidence 0.99,
 * at most 2000 iterations, then a least-squares refit on the inliers). Deterministic (fixed seed).
 * Returns the model and the RANSAC inlier count, or null.
 */
export function estimateSimilarity(src: Float64Array, dst: Float64Array, threshold: number, maxIters = 2000, confidence = 0.99): { model: Similarity; inliers: number } | null {
  const n = src.length / 2;
  if (n < 2) return null;
  const rand = mulberry32(0x5eed1e55);
  const thr2 = threshold * threshold;
  const count = (m: Similarity) => {
    let k = 0;
    const [a, b, tx, ty] = m;
    for (let i = 0; i < n; i++) {
      const x = src[2 * i]!, y = src[2 * i + 1]!;
      const ex = a * x - b * y + tx - dst[2 * i]!;
      const ey = b * x + a * y + ty - dst[2 * i + 1]!;
      if (ex * ex + ey * ey <= thr2) k++;
    }
    return k;
  };
  let best: Similarity | null = null;
  let bestK = 0;
  let niters = maxIters;
  for (let it = 0; it < niters; it++) {
    const i = Math.floor(rand() * n);
    let j = Math.floor(rand() * (n - 1));
    if (j >= i) j++;
    const sxv = src[2 * j]! - src[2 * i]!, syv = src[2 * j + 1]! - src[2 * i + 1]!;
    const dxv = dst[2 * j]! - dst[2 * i]!, dyv = dst[2 * j + 1]! - dst[2 * i + 1]!;
    const d2 = sxv * sxv + syv * syv;
    if (d2 < 1e-6 || dxv * dxv + dyv * dyv < 1e-6) continue;
    const a = (sxv * dxv + syv * dyv) / d2;
    const b = (sxv * dyv - syv * dxv) / d2;
    const m: Similarity = [a, b, dst[2 * i]! - (a * src[2 * i]! - b * src[2 * i + 1]!), dst[2 * i + 1]! - (b * src[2 * i]! + a * src[2 * i + 1]!)];
    const k = count(m);
    if (k > bestK) {
      bestK = k;
      best = m;
      // adaptive iteration count (as cv::RANSACUpdateNumIters, 2-point model)
      const ep = 1 - k / n;
      const num = Math.log(Math.max(1 - confidence, Number.MIN_VALUE));
      const denom = Math.log(Math.max(1 - Math.pow(1 - ep, 2), Number.MIN_VALUE));
      if (denom < 0 && num / denom < niters) niters = Math.max(it + 1, Math.round(num / denom));
    }
  }
  if (!best) return null;
  const idx: number[] = [];
  {
    const [a, b, tx, ty] = best;
    for (let i = 0; i < n; i++) {
      const x = src[2 * i]!, y = src[2 * i + 1]!;
      const ex = a * x - b * y + tx - dst[2 * i]!;
      const ey = b * x + a * y + ty - dst[2 * i + 1]!;
      if (ex * ex + ey * ey <= thr2) idx.push(i);
    }
  }
  const refined = fitSimilarity(src, dst, idx) ?? best;
  return { model: refined, inliers: bestK };
}

// ------------------------------------------------------------------ tile scoring

/** Integral images (sum, sum of squares) with a zero row/column, (w+1) x (h+1). */
function integrals(d: Uint8Array, w: number, h: number) {
  const W = w + 1;
  const s = new Float64Array(W * (h + 1));
  const q = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let rs = 0, rq = 0;
    for (let x = 0; x < w; x++) {
      const v = d[y * w + x]!;
      rs += v;
      rq += v * v;
      s[(y + 1) * W + x + 1] = s[y * W + x + 1]! + rs;
      q[(y + 1) * W + x + 1] = q[y * W + x + 1]! + rq;
    }
  }
  const box = (arr: Float64Array, x: number, y: number, bw: number, bh: number) => arr[(y + bh) * W + x + bw]! - arr[y * W + x + bw]! - arr[(y + bh) * W + x]! + arr[y * W + x]!;
  return { sum: (x: number, y: number, bw: number, bh: number) => box(s, x, y, bw, bh), sq: (x: number, y: number, bw: number, bh: number) => box(q, x, y, bw, bh) };
}

/**
 * Best TM_CCOEFF_NORMED score of the T x T template at (x, y) in A over B's window [x-P, x+T+P) x [y-P, y+T+P).
 * Same special cases as OpenCV (flat window: 0; tiny overshoot: +-1).
 */
function bestNcc(A: Uint8Array, B: Uint8Array, w: number, x: number, y: number, T: number, P: number, bInt: ReturnType<typeof integrals>, tmpl: Float64Array): number {
  const N = T * T;
  let mean = 0;
  for (let r = 0; r < T; r++) for (let c = 0; c < T; c++) mean += A[(y + r) * w + x + c]!;
  mean /= N;
  let tn = 0;
  for (let r = 0; r < T; r++)
    for (let c = 0; c < T; c++) {
      const v = A[(y + r) * w + x + c]! - mean;
      tmpl[r * T + c] = v;
      tn += v * v;
    }
  const templNorm = Math.sqrt(tn);
  let best = -Infinity;
  for (let oy = -P; oy <= P; oy++)
    for (let ox = -P; ox <= P; ox++) {
      const bx = x + ox, by = y + oy;
      let num = 0;
      for (let r = 0; r < T; r++) {
        const row = (by + r) * w + bx;
        const tr = r * T;
        for (let c = 0; c < T; c++) num += tmpl[tr + c]! * B[row + c]!;
      }
      const s = bInt.sum(bx, by, T, T);
      const wv = bInt.sq(bx, by, T, T) - (s * s) / N;
      const t = Math.sqrt(Math.max(wv, 0)) * templNorm;
      let v: number;
      if (Math.abs(num) < t) v = num / t;
      else if (Math.abs(num) < t * 1.125) v = num > 0 ? 1 : -1;
      else v = 0;
      if (v > best) best = v;
    }
  return best;
}

interface Tile { x: number; y: number; T: number; score: number }

function boxToFrac(x0: number, y0: number, x1: number, y1: number, w: number, h: number): FracBox {
  const cx = (v: number, m: number) => Math.min(1, Math.max(0, v / m));
  const r = (v: number) => Math.round(v * 10000) / 10000;
  const X0 = cx(x0, w), Y0 = cx(y0, h), X1 = cx(x1, w), Y1 = cx(y1, h);
  return { x: r(X0), y: r(Y0), w: r(X1 - X0), h: r(Y1 - Y0) };
}

/** Merge differing tiles that touch or overlap into areas (bounding boxes in A's 585-wide space). */
function mergeTiles(tiles: Tile[]): Array<{ x0: number; y0: number; x1: number; y1: number; n: number; min: number }> {
  const n = tiles.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const a = tiles[i]!, b = tiles[j]!;
      if (a.x <= b.x + b.T && b.x <= a.x + a.T && a.y <= b.y + b.T && b.y <= a.y + a.T) parent[find(i)] = find(j);
    }
  const groups = new Map<number, { x0: number; y0: number; x1: number; y1: number; n: number; min: number }>();
  tiles.forEach((t, i) => {
    const r = find(i);
    const g = groups.get(r);
    if (!g) groups.set(r, { x0: t.x, y0: t.y, x1: t.x + t.T, y1: t.y + t.T, n: 1, min: t.score });
    else Object.assign(g, { x0: Math.min(g.x0, t.x), y0: Math.min(g.y0, t.y), x1: Math.max(g.x1, t.x + t.T), y1: Math.max(g.y1, t.y + t.T), n: g.n + 1, min: Math.min(g.min, t.score) });
  });
  return [...groups.values()].sort((p, q) => q.n - p.n);
}

/** At most `frac` of `total` (exact for the decimal fractions used in config: compares in thousandths). */
const atMost = (part: number, total: number, frac: number) => part * 1000 <= Math.round(frac * 1000) * total;

/**
 * The level from the measured tile counts (the rule, separate so it can be unit-tested).
 * Likely copy: Phase 1.5 rule, unchanged. Phase 1.6: every other pair is "needs-a-look" when not aligned, too few body
 * tiles, or (a) / (b) below hold; otherwise "same-post" ("Same post, different screenshot", not flagged).
 */
export function differenceLevel(
  m: { aligned: boolean; bodyTiles: number; bodyDiffer: number; barTiles: number; barDiffer: number },
  config?: Partial<EngineConfig>,
): { verdict: DifferenceResult["verdict"]; reason: DifferenceReason } {
  const cfg = resolveConfig(config);
  const look = (reason: DifferenceReason) => ({ verdict: "needs-a-look" as const, reason });
  if (!m.aligned) return look("not-aligned");
  if (m.bodyTiles < cfg.diffBodyMinTiles) return look("too-few-body-tiles");
  // Phase 1.5 reason chain (Likely copy unchanged); the reason is kept for Needs a look
  let reason: DifferenceReason;
  if (m.bodyDiffer > cfg.diffBodyMaxDifferFrac * m.bodyTiles) reason = "body-differs";
  else if (m.barTiles < cfg.diffBarMinTiles) reason = "status-bar-missing";
  else if (m.barDiffer > 0) reason = "status-bar-differs";
  else return { verdict: "likely-copy", reason: "match" };
  // Phase 1.6 (off by default since its evaluation: config diffSamePost)
  if (!cfg.diffSamePost) return look(reason);
  const barReadable = m.barTiles >= cfg.diffBarMinTiles;
  const a = atMost(m.bodyDiffer, m.bodyTiles, cfg.diffLookBodyStrictFrac) && (!barReadable || atMost(m.barDiffer, m.barTiles, cfg.diffLookBarLooseFrac));
  const b = barReadable && atMost(m.barDiffer, m.barTiles, cfg.diffLookBarStrictFrac) && atMost(m.bodyDiffer, m.bodyTiles, cfg.diffLookBodyLooseFrac);
  if (a || b) return look(reason);
  return { verdict: "same-post", reason: "same-post" };
}

/** Raw per-tile scores (for parity checks against the Python prototype). */
export interface DifferenceScores {
  inliers: number;
  model: Similarity | null;
  bar: Tile[];
  body: Tile[];
  overlap: number;
}

/** Align B onto A and score the tiles. Requires `await init()`. */
export function differenceScores(A: GreyImage, B: GreyImage, config?: Partial<EngineConfig>): DifferenceScores {
  const cfg = resolveConfig(config);
  const empty: DifferenceScores = { inliers: 0, model: null, bar: [], body: [], overlap: 0 };
  const oa = orbOf(A, cfg);
  const ob = orbOf(B, cfg);
  const m = ratioMatches(oa, ob, cfg);
  if (m.length < cfg.diffMinMatches) return empty;
  const src = new Float64Array(m.length * 2);
  const dst = new Float64Array(m.length * 2);
  m.forEach(([qa, qb], i) => {
    src[2 * i] = ob.pts[2 * qb]!;
    src[2 * i + 1] = ob.pts[2 * qb + 1]!;
    dst[2 * i] = oa.pts[2 * qa]!;
    dst[2 * i + 1] = oa.pts[2 * qa + 1]!;
  });
  const est = estimateSimilarity(src, dst, cfg.diffRansacThreshold);
  if (!est || est.inliers < cfg.diffMinInliers) return { ...empty, inliers: est?.inliers ?? 0 };
  const [a, b, tx, ty] = est.model;

  const cv = getCV();
  const w = A.width, h = A.height;
  const ma = greyMat(A);
  const mb = greyMat(B);
  const ones = new cv.Mat(B.height, B.width, cv.CV_8UC1, new cv.Scalar(255));
  const M = cv.matFromArray(2, 3, cv.CV_64F, [a, -b, tx, b, a, ty]);
  const wb = new cv.Mat();
  const mk = new cv.Mat();
  const ba = new cv.Mat();
  const bb = new cv.Mat();
  let Ab: Uint8Array, Bb: Uint8Array, Mk: Uint8Array;
  try {
    const size = new cv.Size(w, h);
    cv.warpAffine(mb, wb, M, size, cv.INTER_AREA, cv.BORDER_CONSTANT, new cv.Scalar(0));
    cv.warpAffine(ones, mk, M, size, cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0));
    cv.GaussianBlur(ma, ba, new cv.Size(0, 0), cfg.diffBlurSigma, 0, cv.BORDER_DEFAULT);
    cv.GaussianBlur(wb, bb, new cv.Size(0, 0), cfg.diffBlurSigma, 0, cv.BORDER_DEFAULT);
    Ab = new Uint8Array(ba.data.slice(0, w * h));
    Bb = new Uint8Array(bb.data.slice(0, w * h));
    Mk = new Uint8Array(mk.data.slice(0, w * h));
  } finally {
    for (const x of [ma, mb, ones, M, wb, mk, ba, bb]) x.delete();
  }
  // "outside" count integral: mask pixels below 255 (not fully covered by the warped B)
  const outside = new Uint8Array(w * h);
  let covered = 0;
  for (let i = 0; i < w * h; i++) {
    if (Mk[i]! < 255) outside[i] = 1;
    else covered++;
  }
  const oInt = integrals(outside, w, h);
  const aInt = integrals(Ab, w, h);
  const bInt = integrals(Bb, w, h);
  const P = cfg.diffPad;
  const tmpl = new Float64Array(Math.max(cfg.diffBodyTile, cfg.diffBarTile) ** 2);
  const std = (I: ReturnType<typeof integrals>, x: number, y: number, T: number) => {
    const N = T * T;
    const s = I.sum(x, y, T, T);
    return Math.sqrt(Math.max(0, I.sq(x, y, T, T) / N - (s / N) ** 2));
  };
  // Same loops as the prototype's scan(y0, y1, T, st): Python range(y0, y1 - T - P + 1, st), range(P, w - T - P, st)
  const scan = (y0: number, y1: number, T: number, st: number): Tile[] => {
    const out: Tile[] = [];
    for (let y = y0; y < y1 - T - P + 1; y += st)
      for (let x = P; x < w - T - P; x += st) {
        if (y - P < 0) continue;
        if (oInt.sum(x - P, y - P, T + 2 * P, T + 2 * P) > 0) continue;
        const sa = std(aInt, x, y, T);
        const sb = std(bInt, x, y, T);
        if (Math.max(sa, sb) < cfg.diffFlatStd) continue;
        out.push({ x, y, T, score: sa > cfg.diffTemplStd ? bestNcc(Ab, Bb, w, x, y, T, P, bInt, tmpl) : 0 });
      }
    return out;
  };
  const barEnd = Math.trunc(cfg.diffBarFrac * h);
  return {
    inliers: est.inliers,
    model: est.model,
    bar: scan(P, barEnd, cfg.diffBarTile, cfg.diffBarStep),
    body: scan(barEnd, h, cfg.diffBodyTile, cfg.diffBodyStep),
    overlap: covered / (w * h),
  };
}

/** The second stage for one pair: scores, level and differing areas (A and B coordinates as fractions). */
export function differenceCheck(A: GreyImage, B: GreyImage, config?: Partial<EngineConfig>): DifferenceResult {
  const cfg = resolveConfig(config);
  const s = differenceScores(A, B, cfg);
  const aligned = s.model !== null;
  const barBad = s.bar.filter((t) => t.score < cfg.diffBarScore);
  const bodyBad = s.body.filter((t) => t.score < cfg.diffBodyScore);
  const lvl = differenceLevel({ aligned, bodyTiles: s.body.length, bodyDiffer: bodyBad.length, barTiles: s.bar.length, barDiffer: barBad.length }, cfg);
  const areas: DiffArea[] = [];
  if (s.model) {
    // A -> B through the inverse similarity (the model maps B onto A)
    const [a, b, tx, ty] = s.model;
    const det = a * a + b * b;
    const toB = (x: number, y: number) => {
      const u = x - tx, v = y - ty;
      return { x: (a * u + b * v) / det, y: (-b * u + a * v) / det };
    };
    const add = (part: DiffArea["part"], tiles: Tile[]) => {
      for (const g of mergeTiles(tiles)) {
        const cs = [toB(g.x0, g.y0), toB(g.x1, g.y0), toB(g.x0, g.y1), toB(g.x1, g.y1)];
        areas.push({
          part,
          tiles: g.n,
          minScore: Math.round(g.min * 1000) / 1000,
          a: boxToFrac(g.x0, g.y0, g.x1, g.y1, A.width, A.height),
          b: boxToFrac(Math.min(...cs.map((c) => c.x)), Math.min(...cs.map((c) => c.y)), Math.max(...cs.map((c) => c.x)), Math.max(...cs.map((c) => c.y)), B.width, B.height),
        });
      }
    };
    add("status-bar", barBad);
    add("body", bodyBad);
  }
  areas.sort((p, q) => (p.part === q.part ? q.tiles - p.tiles : p.part === "status-bar" ? -1 : 1));
  const barMin = s.bar.length ? Math.round(Math.min(...s.bar.map((t) => t.score)) * 1000) / 1000 : null;
  return {
    v: 1,
    verdict: lvl.verdict,
    reason: lvl.reason,
    aligned,
    inliers: s.inliers,
    body: { tiles: s.body.length, differ: bodyBad.length },
    bar: { tiles: s.bar.length, differ: barBad.length, minScore: barMin },
    areas: areas.slice(0, cfg.diffMaxAreas),
    overlap: Math.round(s.overlap * 1000) / 1000,
  };
}

/** Measured evidence line(s) for the second stage, shown first in the evidence list. */
export function differenceEvidence(d: DifferenceResult, config?: Partial<EngineConfig>): string[] {
  const cfg = resolveConfig(config);
  if (!d.aligned) return ["difference check: could not line the two images up (too few matching features after resizing)"];
  const pct = d.body.tiles ? ((100 * d.body.differ) / d.body.tiles).toFixed(1) : "0";
  const body = `difference check: ${d.body.differ} of ${d.body.tiles} content areas differ (${pct}%)`;
  const bar =
    d.bar.tiles < cfg.diffBarMinTiles
      ? "status bar not visible in both images (cannot be Likely copy)"
      : d.bar.differ > 0
        ? `status bar differs (${d.bar.differ} of ${d.bar.tiles} status-bar areas)`
        : `status bar matches (${d.bar.tiles} status-bar areas)`;
  return [body, bar];
}

/**
 * Apply the second stage to a first-stage result: only for flagged pairs (verdict != "not-flagged"); the level becomes
 * the difference check's ("likely-copy", "needs-a-look" or, Phase 1.6, "same-post").
 * `diff` undefined (grey images unavailable) -> "needs-a-look", never "likely-copy" or "same-post".
 */
export function applyDifference(r: CompareResult, diff: DifferenceResult | undefined): CompareResult {
  if (r.verdict === "not-flagged") return r;
  const stage1Verdict = r.stage1Verdict ?? r.verdict;
  if (!diff) return { ...r, stage1Verdict, verdict: "needs-a-look", difference: undefined, evidence: ["difference check not run (image not available): kept for review", ...r.evidence] };
  return { ...r, stage1Verdict, verdict: diff.verdict, difference: diff, evidence: [...differenceEvidence(diff), ...r.evidence] };
}

/**
 * Phase 3C rule from the measured counts: a first-stage "not-flagged" pair with contentInliers >= rescueMinInliers is
 * "needs-a-look" when aligned, >= diffBodyMinTiles body tiles and <= diffBodyMaxDifferFrac of them differ (status bar
 * ignored: crops often remove it). Never "likely-copy".
 */
export function rescueApplies(
  contentInliers: number,
  m: { aligned: boolean; bodyTiles: number; bodyDiffer: number } | undefined,
  config?: Partial<EngineConfig>,
): boolean {
  const cfg = resolveConfig(config);
  if (contentInliers < cfg.rescueMinInliers || !m) return false;
  return m.aligned && m.bodyTiles >= cfg.diffBodyMinTiles && m.bodyDiffer <= cfg.diffBodyMaxDifferFrac * m.bodyTiles;
}

/** Whether a first-stage result is a Phase 3C candidate (not flagged, enough content inliers to run the difference check). */
export function isRescueCandidate(r: CompareResult, config?: Partial<EngineConfig>): boolean {
  return r.verdict === "not-flagged" && r.metrics.contentInliers >= resolveConfig(config).rescueMinInliers;
}

/** Apply the Phase 3C rule to a not-flagged first-stage result. Unchanged unless the rule holds. */
export function applyRescue(r: CompareResult, diff: DifferenceResult | undefined, config?: Partial<EngineConfig>): CompareResult {
  if (r.verdict !== "not-flagged" || !diff) return r;
  if (!rescueApplies(r.metrics.contentInliers, { aligned: diff.aligned, bodyTiles: diff.body.tiles, bodyDiffer: diff.body.differ }, config)) return r;
  const pct = diff.body.tiles ? ((100 * diff.body.differ) / diff.body.tiles).toFixed(1) : "0";
  return {
    ...r,
    stage1Verdict: "not-flagged",
    verdict: "needs-a-look",
    rescued: true,
    difference: { ...diff, verdict: "needs-a-look" },
    evidence: [
      `difference check: ${diff.body.differ} of ${diff.body.tiles} content areas differ (${pct}%) after lining the images up`,
      `${r.metrics.contentInliers} matching features but only in ${r.metrics.stripSpread} of ${resolveConfig(config).strips} strips (cropped or partly blank screenshot?): kept for review, never Likely copy`,
      ...r.evidence,
    ],
  };
}
