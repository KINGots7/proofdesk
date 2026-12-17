import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CONFIG,
  compare,
  compareFingerprintsWithClock,
  compareImages,
  decide,
  fingerprint,
  init,
  normaliseClock,
  parseFingerprint,
  type ClockReader,
  type Fingerprint,
} from "../src/engine/index";
import { cropCopy, makeScreenshot, reencodeJpeg } from "./fixtures";

const original = makeScreenshot({ content: 11, chrome: 1 });
let fpOrig: Fingerprint;

beforeAll(async () => {
  await init();
  fpOrig = fingerprint(original);
});

describe("fingerprint", () => {
  it("has hashes and ORB features and survives a JSON round trip", () => {
    expect(fpOrig.orb.count).toBeGreaterThan(500);
    expect(fpOrig.orb.count).toBeLessThanOrEqual(DEFAULT_CONFIG.orbFeatures);
    const restored = parseFingerprint(JSON.stringify(fpOrig));
    const copy = fingerprint(reencodeSync());
    const r1 = compare(fpOrig, copy);
    const r2 = compare(restored, copy);
    expect(r2.metrics).toEqual(r1.metrics);
    expect(r2.outcome).toBe(r1.outcome);
  });

  it("rejects invalid fingerprints", () => {
    expect(() => parseFingerprint({ v: 1 })).toThrow();
    expect(() => parseFingerprint("{}")).toThrow();
  });
});

// identical pixels, new buffer (a byte-for-byte copy)
function reencodeSync() {
  return { ...original, data: original.data.slice() };
}

describe("compare", () => {
  it("flags an exact copy as same-image (hash)", () => {
    const r = compare(fpOrig, fingerprint(reencodeSync()));
    expect(r.outcome).toBe("same-image");
    expect(r.flags).toContain("hash");
    expect(r.metrics.hashDistance).toBe(0);
    expect(r.reasons[0]!.text).toBe("Images are near-identical (perceptual hash distance 0/64)");
  });

  it("flags a re-encoded JPEG", async () => {
    const r = compare(fpOrig, fingerprint(await reencodeJpeg(original, 55)));
    expect(r.isDuplicate).toBe(true);
    expect(r.outcome).toBe("same-image");
  });

  it("flags a cropped + rescaled + re-encoded copy via content features", async () => {
    const copy = await cropCopy(original, { top: 0.12, bottom: 0.05, left: 0.04, right: 0.02 }, { scale: 0.8, quality: 70 });
    const r = compare(fpOrig, fingerprint(copy));
    expect(r.metrics.hashDistance).toBeGreaterThan(DEFAULT_CONFIG.hashSame); // hashes alone miss crops
    expect(r.isDuplicate).toBe(true);
    expect(r.flags).toContain("content-match");
    expect(r.metrics.stripSpread).toBeGreaterThanOrEqual(DEFAULT_CONFIG.minStripSpread);
    expect(r.reasons.some((x) => /matching visual features spread across \d+ of 10 screen strips/.test(x.text))).toBe(true);

    // matched regions: corresponding points and up to 4 regions within both images
    expect(r.matches.a.length).toBe(r.metrics.contentInliers);
    expect(r.matches.b.length).toBe(r.matches.a.length);
    expect(r.matches.regions.length).toBeGreaterThan(0);
    expect(r.matches.regions.length).toBeLessThanOrEqual(DEFAULT_CONFIG.maxRegions);
    for (const g of r.matches.regions) {
      expect(g.a.center.x).toBeGreaterThanOrEqual(0);
      expect(g.a.center.y).toBeLessThanOrEqual(original.height);
      expect(g.b.center.x).toBeLessThanOrEqual(copy.width);
      expect(g.b.center.y).toBeLessThanOrEqual(copy.height);
      expect(g.a.radius).toBeGreaterThan(0);
    }
    // the copy's points are the original's, shifted by the crop and scaled by 0.8
    const p = r.matches.a[0]!;
    const q = r.matches.b[0]!;
    expect(Math.abs((p.x - original.width * 0.04) * 0.8 - q.x)).toBeLessThan(6);
    expect(Math.abs((p.y - original.height * 0.12) * 0.8 - q.y)).toBeLessThan(6);
  });

  it("does not flag a different screenshot", () => {
    const r = compare(fpOrig, fingerprint(makeScreenshot({ content: 99, chrome: 2 })));
    expect(r.outcome).toBe("not-duplicate");
    expect(r.flags).toEqual([]);
    expect(r.metrics.contentInliers).toBeLessThan(DEFAULT_CONFIG.hashContentInliers);
  });

  it("ignores the identical status bar/header/nav bar of the same app (content band only)", () => {
    // same chrome seed => identical top and bottom UI, different content
    const r = compare(fpOrig, fingerprint(makeScreenshot({ content: 12, chrome: 1 })));
    expect(r.outcome).toBe("not-duplicate");
    expect(r.metrics.contentInliers).toBeLessThan(DEFAULT_CONFIG.hashContentInliers);
  });
});

describe("decision rule", () => {
  const base = { hashDistance: 30, contentInliers: 0, stripSpread: 0, clockEq: false, clocksKnown: true };
  it("hash flag ignores the spread rule", () => {
    expect(decide({ ...base, hashDistance: 3 })).toMatchObject({ outcome: "same-image", flags: ["hash"] });
    expect(decide({ ...base, hashDistance: 4 }).outcome).toBe("not-duplicate");
  });
  it("feature flags need spread >= 6", () => {
    expect(decide({ ...base, contentInliers: 400, stripSpread: 5 }).outcome).toBe("not-duplicate");
    expect(decide({ ...base, contentInliers: 220, stripSpread: 6 })).toMatchObject({ outcome: "same-screen-details", flags: ["content-match"] });
    expect(decide({ ...base, contentInliers: 219, stripSpread: 10 }).outcome).toBe("not-duplicate");
  });
  it("content-match with hash <= 8 is same-image", () => {
    expect(decide({ ...base, hashDistance: 8, contentInliers: 220, stripSpread: 6 }).outcome).toBe("same-image");
  });
  it("hash+content", () => {
    expect(decide({ ...base, hashDistance: 8, contentInliers: 170, stripSpread: 6 })).toMatchObject({ outcome: "same-screen-details", flags: ["hash+content"] });
    expect(decide({ ...base, hashDistance: 9, contentInliers: 170, stripSpread: 6 }).outcome).toBe("not-duplicate");
  });
  it("clock tie-breaker and lazy OCR signal", () => {
    expect(decide({ ...base, contentInliers: 190, stripSpread: 6, clockEq: true }).flags).toEqual(["content+clock"]);
    expect(decide({ ...base, contentInliers: 190, stripSpread: 6, clockEq: false }).outcome).toBe("not-duplicate");
    expect(decide({ ...base, contentInliers: 200, stripSpread: 6, clocksKnown: false }).needsClock).toBe(true);
    // since milestone 1.5 a flagged pair also needs clocks (the clock-mismatch veto could overturn it)
    expect(decide({ ...base, contentInliers: 220, stripSpread: 6, clocksKnown: false }).needsClock).toBe(true);
    expect(decide({ ...base, contentInliers: 220, stripSpread: 6, clocksKnown: false, trimmed: true }).needsClock).toBe(false);
    expect(decide({ ...base, contentInliers: 200, stripSpread: 5, clocksKnown: false }).needsClock).toBe(false);
    expect(decide({ ...base, contentInliers: 189, stripSpread: 9, clocksKnown: false }).needsClock).toBe(false);
  });
});

describe("clock tie-breaker", () => {
  it("normalises OCR text to H:MM", () => {
    expect(normaliseClock("9:56")).toBe("9:56");
    expect(normaliseClock("09:56 ")).toBe("9:56");
    expect(normaliseClock("12.07 <")).toBe("12:07");
    expect(normaliseClock("956")).toBe("9:56");
    expect(normaliseClock("29:99")).toBeNull();
    expect(normaliseClock("hello")).toBeNull();
  });

  it("is lazy: the reader is not called when the outcome does not depend on it", async () => {
    const reader: ClockReader = { readClock: vi.fn(() => "9:56") };
    const { result } = await compareImages(original, makeScreenshot({ content: 99 }), { clockReader: reader });
    expect(result.outcome).toBe("not-duplicate");
    expect(reader.readClock).not.toHaveBeenCalled();
  });

  it("reads clocks only in the borderline band and uses them as a tie-breaker", async () => {
    const copy = await cropCopy(original, { top: 0.12, bottom: 0.05, left: 0.04, right: 0.02 }, { scale: 0.8, quality: 70 });
    const fpCopy = fingerprint(copy);
    const c = compare(fpOrig, fpCopy).metrics.contentInliers;
    // move the thresholds so this pair sits in the borderline band [clockContentInliers, contentMatch)
    const config = { contentMatch: c + 1, clockContentInliers: c - 1, hashNear: -1 };
    expect(compare(fpOrig, fpCopy, { config }).outcome).toBe("not-duplicate");

    const same: ClockReader = { readClock: vi.fn(() => "9:56") };
    const a = { ...fpOrig, clock: undefined };
    const b = { ...fpCopy, clock: undefined };
    const r = await compareFingerprintsWithClock(a, b, { a: original, b: copy }, { config, clockReader: same });
    expect(same.readClock).toHaveBeenCalledTimes(2);
    expect(r.flags).toEqual(["content+clock"]);
    expect(r.outcome).toBe("same-screen-details");
    expect(r.reasons.some((x) => x.text === "Same status-bar clock 9:56 in both")).toBe(true);
    expect(a.clock).toBe("9:56"); // stored on the fingerprint for reuse

    let n = 0;
    const differ: ClockReader = { readClock: () => (n++ ? "9:54" : "9:56") };
    const r2 = await compareFingerprintsWithClock({ ...fpOrig }, { ...fpCopy }, { a: original, b: copy }, { config, clockReader: differ });
    expect(r2.outcome).toBe("not-duplicate");
    expect(r2.metrics.clockEq).toBe(false);
  });

  it("works without a clock reader (clockEq = false)", async () => {
    const { result } = await compareImages(original, reencodeSync());
    expect(result.metrics.clockEq).toBe(false);
    expect(result.outcome).toBe("same-image");
  });
});
