import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG as cfg, decide } from "../src/engine/index";

const base = { clockEq: false, clocksKnown: true };

describe("trimmed hash-only flag needs feature support (milestone 2)", () => {
  it("drops a hash collision on a trimmed pair with few content inliers (p08v07_a vs p02v11 in run 4)", () => {
    const d = decide({ ...base, hashDistance: 0, contentInliers: 35, stripSpread: 6, trimmed: true });
    expect(d.flags).toEqual([]);
    expect(d.outcome).toBe("not-duplicate");
  });
  it("keeps the hash flag on a trimmed pair with enough inliers and spread (weakest real trimmed copy: 166 inliers)", () => {
    const d = decide({ ...base, hashDistance: 2, contentInliers: 166, stripSpread: 7, trimmed: true });
    expect(d.flags).toContain("hash");
    expect(d.outcome).toBe("same-image");
  });
  it("needs the strip spread too", () => {
    const d = decide({ ...base, hashDistance: 0, contentInliers: cfg.trimmedHashMinInliers + 50, stripSpread: cfg.minStripSpread - 1, trimmed: true });
    expect(d.flags).not.toContain("hash");
  });
  it("untrimmed pairs keep the plain hash rule", () => {
    const d = decide({ ...base, hashDistance: 0, contentInliers: 0, stripSpread: 0, trimmed: false });
    expect(d.flags).toEqual(["hash"]);
  });
});
