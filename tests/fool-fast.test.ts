import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { compare, init, type Fingerprint, type Verdict } from "../src/engine/index";
import { unpackFingerprints } from "../src/data/fingerprint-pack";
import { VERDICT_RANK } from "../src/data/logic";
import { cheapHashDistance, checkOrder, rank, strength, strongest, type Ranked } from "../src/lib/fool-order";

const VERDICTS: Verdict[] = ["likely-copy", "needs-a-look", "same-post", "not-flagged"];

/** Small deterministic PRNG so the permutation tests are reproducible. */
function rng(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0) / 2 ** 32);
}
function shuffle<T>(a: T[], r: () => number): T[] {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [b[i], b[j]] = [b[j]!, b[i]!]; }
  return b;
}
/** The pre-change pick: hits in submission order, then a stable sort on strength (FoolClient before this change). */
function oldPick<T extends Ranked>(inSubmissionOrder: T[]): T[] {
  const rk = (h: T) => VERDICT_RANK[h.r.verdict] * 1e6 + h.r.metrics.contentInliers;
  return [...inSubmissionOrder].sort((a, b) => rk(b) - rk(a));
}

describe("fool-fast: check order", () => {
  it("orders by distance, ties by submission order, missing fingerprints last", () => {
    const d = [5, 2, undefined, 2, 0, 5];
    expect(checkOrder(d.length, (i) => d[i])).toEqual([4, 1, 3, 0, 5, 2]);
  });
  it("is a permutation: every demo proof is still compared exactly once", () => {
    const r = rng(7);
    const d = Array.from({ length: 100 }, () => Math.floor(r() * 40));
    const o = checkOrder(100, (i) => d[i]);
    expect([...o].sort((a, b) => a - b)).toEqual(Array.from({ length: 100 }, (_, i) => i));
  });
});

describe("fool-fast: the final pick does not depend on the order", () => {
  it("rank() of any check order equals the old stable sort of the submission-ordered list (2,000 random cases, many ties)", () => {
    const r = rng(42);
    for (let t = 0; t < 2000; t++) {
      const n = 1 + Math.floor(r() * 100);
      const hits = Array.from({ length: n }, (_, order) => ({
        order,
        id: `d${order}`,
        r: { verdict: VERDICTS[Math.floor(r() * 4)]!, metrics: { contentInliers: Math.floor(r() * 6) * 50 } as never },
      }));
      const expected = oldPick(hits).map((h) => h.id);
      const got = rank(shuffle(hits, r)).map((h) => h.id);
      expect(got).toEqual(expected);
      // the early "strongest so far" after the last comparison is the final pick
      expect(strongest(shuffle(hits, r))!.id).toBe(expected[0]);
      // the flagged list ("Also matched") keeps the same order too
      const flag = (x: { r: { verdict: Verdict } }) => x.r.verdict !== "not-flagged";
      expect(rank(shuffle(hits, r)).filter(flag).map((h) => h.id)).toEqual(oldPick(hits).filter(flag).map((h) => h.id));
    }
  });
  it("strength() is the old key", () => {
    expect(strength({ verdict: "needs-a-look", metrics: { contentInliers: 240 } as never })).toBe(2e6 + 240);
    expect(strongest([])).toBeUndefined();
  });
});

describe("fool-fast: on the real demo fingerprints (first stage, engine unchanged)", () => {
  let fps: Record<string, Fingerprint>;
  let ids: string[];
  beforeAll(async () => {
    await init();
    fps = unpackFingerprints(readFileSync("public/demo/fingerprints.bin"));
    const demo = JSON.parse(readFileSync("public/demo/demo.json", "utf8")) as { submissions: { id: string; submittedAt: string }[] };
    ids = [...demo.submissions].sort((a, b) => a.submittedAt.localeCompare(b.submittedAt)).map((s) => s.id);
  });
  it("the cheap distance is exactly the engine's metrics.hashDistance", () => {
    for (const [a, b] of <[string, string][]>[["d002", "d025"], ["d003", "d041"], ["d006", "d017"], ["d001", "d004"], ["d010", "d011"]]) {
      expect(cheapHashDistance(fps[a]!, fps[b]!)).toBe(compare(fps[a]!, fps[b]!).metrics.hashDistance);
    }
  });
  it("hash order and submission order give the same pick for each sample proof against the other 99", () => {
    for (const up of ["d002", "d006", "d003", "d004", "d001", "d017"]) {
      const fpB = fps[up]!;
      const others = ids.filter((id) => id !== up);
      const res = new Map(others.map((id, order) => [id, { id, order, r: compare(fps[id]!, fpB) }]));
      const inOrder = others.map((id) => res.get(id)!);
      const hashOrder = checkOrder(others.length, (i) => cheapHashDistance(fps[others[i]!]!, fpB)).map((i) => res.get(others[i]!)!);
      expect(rank(hashOrder).map((h) => h.id)).toEqual(oldPick(inOrder).map((h) => h.id));
    }
  }, 120_000);
});

describe("fool-fast: page wiring", () => {
  const src = readFileSync("src/app/demo/fool/FoolClient.tsx", "utf8");
  it("shows the early match with 'Still checking the rest…' under its own test id, never as the final result", () => {
    expect(src).toContain('data-testid="fool-early"');
    expect(src).toContain("Still checking the rest…");
    expect(src.match(/data-testid="fool-result"/g)).toHaveLength(1);
  });
  it("the early panel is only rendered while there is no final result, and is cleared before the final result and on error", () => {
    expect(src).toContain("{!out && early && (");
    expect(src).toMatch(/setEarly\(null\);\s*setOut\(\{ best: ranked\[0\]!/);
    expect(src).toMatch(/catch \(e\) \{\s*setEarly\(null\);/);
  });
  it("compares every demo proof in cheap-hash order and picks with rank()", () => {
    expect(src).toContain("checkOrder(others.length");
    expect(src).toContain("const ranked = rank(hits);");
  });
});
