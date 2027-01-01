/**
 * "Try to fool it" speed-up (no engine change): run the 100 comparisons cheapest-likely-match first and keep the
 * final pick identical to checking them in submission order.
 *
 * - Order: by the cheap hash distance (min of pHash and dHash Hamming distance, the same number the engine reports as
 *   metrics.hashDistance), ties by submission order. Only the ORDER changes; every pair still gets the full check.
 * - Pick: the final result is chosen exactly as before: strongest verdict, then most content inliers, ties broken by
 *   submission order (the old code sorted the submission-ordered list with a stable sort).
 */
import { hammingHex } from "@/engine/hash";
import type { CompareResult, Fingerprint } from "@/engine/types";
import { VERDICT_RANK } from "@/data/logic";

export function cheapHashDistance(a: Pick<Fingerprint, "phash" | "dhash">, b: Pick<Fingerprint, "phash" | "dhash">): number {
  return Math.min(hammingHex(a.phash, b.phash), hammingHex(a.dhash, b.dhash));
}

/** Indices 0..n-1 ordered by `dist` ascending, ties by index (submission order). Missing distances go last. */
export function checkOrder(n: number, dist: (i: number) => number | undefined): number[] {
  const d = Array.from({ length: n }, (_, i) => dist(i) ?? Number.POSITIVE_INFINITY);
  return Array.from({ length: n }, (_, i) => i).sort((x, y) => d[x]! - d[y]! || x - y);
}

/** The old ranking key: verdict level first, then matching features. */
export const strength = (r: Pick<CompareResult, "verdict" | "metrics">) => VERDICT_RANK[r.verdict] * 1e6 + r.metrics.contentInliers;

/** A comparison result with its position in submission order (`order`). */
export interface Ranked { order: number; r: Pick<CompareResult, "verdict" | "metrics"> }

/** Strongest first, ties by submission order: the same order the old stable sort produced. Does not mutate. */
export function rank<T extends Ranked>(hits: readonly T[]): T[] {
  return [...hits].sort((a, b) => strength(b.r) - strength(a.r) || a.order - b.order);
}

/** The strongest hit so far (same rule as rank()[0]), or undefined for an empty list. */
export function strongest<T extends Ranked>(hits: readonly T[]): T | undefined {
  let best: T | undefined;
  for (const h of hits) if (!best || strength(h.r) > strength(best.r) || (strength(h.r) === strength(best.r) && h.order < best.order)) best = h;
  return best;
}
