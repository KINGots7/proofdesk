import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, decide, evidenceFor } from "../src/engine/index";

const cfg = DEFAULT_CONFIG;
const base = { hashDistance: 20, contentInliers: 0, stripSpread: 9, clockEq: false, clocksKnown: true };

describe("Phase 1 verdict levels (decide)", () => {
  it("no flag -> not-flagged", () => {
    expect(decide({ ...base, contentInliers: 150 }).verdict).toBe("not-flagged");
  });
  it("feature flag below the likely threshold -> needs-a-look", () => {
    expect(decide({ ...base, contentInliers: cfg.contentMatch }).verdict).toBe("needs-a-look");
    expect(decide({ ...base, contentInliers: cfg.likelyContentInliers - 1 }).verdict).toBe("needs-a-look");
  });
  it("content inliers >= likelyContentInliers with spread ok -> likely-copy", () => {
    expect(decide({ ...base, contentInliers: cfg.likelyContentInliers }).verdict).toBe("likely-copy");
  });
  it("very many inliers but too few strips -> not flagged at all (spread rule unchanged)", () => {
    expect(decide({ ...base, contentInliers: 900, stripSpread: cfg.minStripSpread - 1 }).verdict).toBe("not-flagged");
  });
  it("hash <= likelyHashMax with enough inliers -> likely-copy; hash flag with few inliers -> needs-a-look", () => {
    expect(decide({ ...base, hashDistance: cfg.likelyHashMax, contentInliers: cfg.likelyHashContentInliers }).verdict).toBe("likely-copy");
    expect(decide({ ...base, hashDistance: cfg.likelyHashMax, contentInliers: cfg.likelyHashContentInliers - 1 }).verdict).toBe("needs-a-look");
    expect(decide({ ...base, hashDistance: 0, contentInliers: 40 }).verdict).toBe("needs-a-look");
  });
  it("hash 3 (flagged, but not used for likely-copy) with 400 inliers -> needs-a-look", () => {
    const d = decide({ ...base, hashDistance: 3, contentInliers: 400 });
    expect(d.flags).toContain("hash");
    expect(d.verdict).toBe("needs-a-look");
  });
  it("hash flag + clock mismatch: the hash still wins (no downgrade)", () => {
    expect(decide({ ...base, hashDistance: 0, contentInliers: 600, clockMismatch: true }).verdict).toBe("likely-copy");
  });
});

describe("evidence wording (measured only)", () => {
  const e = { hashDistance: 2, contentInliers: 640, stripSpread: 8, clockA: "2:14", clockB: "2:14", clockMismatch: false, clockDowngraded: false, trimmedA: false, trimmedB: false };
  it("lists hash, features, strips and the same clock", () => {
    expect(evidenceFor(e)).toEqual(["near-identical image hash (distance 2 of 64)", "640 matching features", "matching areas: 8 of 10 strips", "same status-bar clock 2:14"]);
  });
  it("similar hash and different clocks", () => {
    expect(evidenceFor({ ...e, hashDistance: 6, clockB: "9:10", clockMismatch: true, clockDowngraded: true })).toEqual([
      "640 matching features", "matching areas: 8 of 10 strips", "similar image hash (distance 6 of 64)", "different status-bar clocks 2:14 vs 9:10 (feature match kept for review)",
    ]);
    expect(evidenceFor({ ...e, hashDistance: 30, clockB: "9:10" })).toContain("different status-bar clocks 2:14 vs 9:10 (low OCR confidence)");
  });
  it("border trim and unread clocks", () => {
    const ev = evidenceFor({ ...e, clockA: null, trimmedB: true });
    expect(ev).toContain("uniform border trimmed from the later image before comparing");
    expect(ev.some((x) => x.includes("clock"))).toBe(false);
  });
  it("never claims provenance", () => {
    const all = [evidenceFor(e), evidenceFor({ ...e, clockB: "9:10", clockMismatch: true, clockDowngraded: true, trimmedA: true })].flat().join(" ");
    expect(all).not.toMatch(/edited|stolen|copied|fake|fraud/i);
  });
});
