import type { MatchRegion, Point } from "./types";

/**
 * Group matched points into up to `k` regions (deterministic k-means on image A positions,
 * farthest-point initialisation) and describe each region in both images.
 */
export function clusterRegions(a: Point[], b: Point[], k: number): MatchRegion[] {
  const n = a.length;
  if (n === 0 || k <= 0) return [];
  k = Math.min(k, n);
  // farthest-point init starting from the point nearest the centroid
  const cx = a.reduce((s, p) => s + p.x, 0) / n;
  const cy = a.reduce((s, p) => s + p.y, 0) / n;
  let first = 0;
  let best = Infinity;
  for (let i = 0; i < n; i++) {
    const d = (a[i]!.x - cx) ** 2 + (a[i]!.y - cy) ** 2;
    if (d < best) {
      best = d;
      first = i;
    }
  }
  const centers: Point[] = [{ ...a[first]! }];
  const minD = a.map((p) => (p.x - centers[0]!.x) ** 2 + (p.y - centers[0]!.y) ** 2);
  while (centers.length < k) {
    let far = -1;
    let farD = 0;
    for (let i = 0; i < n; i++) {
      if (minD[i]! > farD) {
        farD = minD[i]!;
        far = i;
      }
    }
    if (far < 0) break; // all remaining points coincide with a centre
    const c = { ...a[far]! };
    centers.push(c);
    for (let i = 0; i < n; i++) minD[i] = Math.min(minD[i]!, (a[i]!.x - c.x) ** 2 + (a[i]!.y - c.y) ** 2);
  }
  const assign = new Int32Array(n);
  for (let iter = 0; iter < 20; iter++) {
    let changed = false;
    for (let i = 0; i < n; i++) {
      let bi = 0;
      let bd = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const d = (a[i]!.x - centers[c]!.x) ** 2 + (a[i]!.y - centers[c]!.y) ** 2;
        if (d < bd) {
          bd = d;
          bi = c;
        }
      }
      if (assign[i] !== bi) changed = true;
      assign[i] = bi;
    }
    for (let c = 0; c < centers.length; c++) {
      let sx = 0;
      let sy = 0;
      let m = 0;
      for (let i = 0; i < n; i++) {
        if (assign[i] === c) {
          sx += a[i]!.x;
          sy += a[i]!.y;
          m++;
        }
      }
      if (m) centers[c] = { x: sx / m, y: sy / m };
    }
    if (!changed && iter > 0) break;
  }
  const regions: MatchRegion[] = [];
  const minSize = Math.max(2, Math.round(n * 0.03));
  for (let c = 0; c < centers.length; c++) {
    const idx: number[] = [];
    for (let i = 0; i < n; i++) if (assign[i] === c) idx.push(i);
    if (idx.length === 0 || idx.length < minSize) continue;
    regions.push({ count: idx.length, a: describe(idx.map((i) => a[i]!)), b: describe(idx.map((i) => b[i]!)) });
  }
  if (regions.length === 0) regions.push({ count: n, a: describe(a), b: describe(b) });
  regions.sort((p, q) => q.count - p.count);
  return regions;
}

function describe(pts: Point[]): MatchRegion["a"] {
  const n = pts.length;
  const cx = pts.reduce((s, p) => s + p.x, 0) / n;
  const cy = pts.reduce((s, p) => s + p.y, 0) / n;
  const dists = pts.map((p) => Math.hypot(p.x - cx, p.y - cy)).sort((p, q) => p - q);
  // 90th percentile distance, so one stray point does not blow up the circle; small padding for visibility
  const r = dists[Math.min(n - 1, Math.floor(n * 0.9))] ?? 0;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  const round = (v: number) => Math.round(v * 10) / 10;
  return {
    center: { x: round(cx), y: round(cy) },
    radius: round(r + 12),
    box: { x: round(x0), y: round(y0), width: round(x1 - x0), height: round(y1 - y0) },
  };
}
