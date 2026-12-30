import { beforeAll, describe, expect, it } from "vitest";
import {
  DEFAULT_CONFIG,
  compare,
  compareFingerprintsWithClock,
  cropImage,
  decide,
  detectBorder,
  fingerprint,
  init,
  type ClockReader,
  type Fingerprint,
  type ImageDataLike,
} from "../src/engine/index";
import { cropCopy, makeScreenshot } from "./fixtures";

const cfg = DEFAULT_CONFIG;
const HIGH = cfg.clockVetoMinConfidence + 5;
const LOW = cfg.clockVetoMinConfidence - 20;

/** Metrics of a pair that a feature rule flags (content-match), not near-identical by hash. */
const featurePair = { hashDistance: 20, contentInliers: 300, stripSpread: 9, clockEq: false, clocksKnown: true };

function addBorder(img: ImageDataLike, b: { top: number; bottom: number; left: number; right: number }, rgb: [number, number, number]): ImageDataLike {
  const width = img.width + b.left + b.right;
  const height = img.height + b.top + b.bottom;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
  for (let y = 0; y < img.height; y++) data.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), ((y + b.top) * width + b.left) * 4);
  return { width, height, data };
}

describe("clock-mismatch veto (decide)", () => {
  it("different high-confidence clocks remove the feature flag from the outcome but keep the pair as needs-a-look", () => {
    const d = decide({ ...featurePair, clockMismatch: true });
    expect(d.outcome).toBe("not-duplicate");
    expect(d.flags).toEqual([]);
    expect(d.vetoedFlags).toContain("content-match");
    expect(d.verdict).toBe("needs-a-look");
  });
  it("a very strong feature match with different clocks is still only needs-a-look (an edited clock cannot clear it, nor keep it at likely-copy)", () => {
    const d = decide({ ...featurePair, contentInliers: 900, clockMismatch: true });
    expect(d.verdict).toBe("needs-a-look");
    expect(decide({ ...featurePair, contentInliers: 900, clockMismatch: false }).verdict).toBe("likely-copy");
  });
  it("same clocks: no veto", () => {
    const d = decide({ ...featurePair, clockEq: true, clockMismatch: false });
    expect(d.outcome).toBe("same-screen-details");
    expect(d.vetoedFlags).toEqual([]);
  });
  it("hash flag overrides the veto", () => {
    const d = decide({ ...featurePair, hashDistance: cfg.hashSame, clockMismatch: true });
    expect(d.outcome).toBe("same-image");
    expect(d.flags).toContain("hash");
    expect(d.vetoedFlags).toEqual([]);
  });
  it("a trimmed border skips the veto", () => {
    const d = decide({ ...featurePair, clockMismatch: true, trimmed: true });
    expect(d.outcome).toBe("same-screen-details");
    expect(d.vetoedFlags).toEqual([]);
  });
  it("asks for clocks when a feature flag could be vetoed", () => {
    expect(decide({ ...featurePair, clocksKnown: false }).needsClock).toBe(true);
    expect(decide({ ...featurePair, clocksKnown: false, trimmed: true }).needsClock).toBe(false);
    expect(decide({ ...featurePair, clocksKnown: false, hashDistance: 0 }).needsClock).toBe(false);
  });
});

describe("clock-mismatch veto (compare)", () => {
  const original = makeScreenshot({ content: 11, chrome: 1 });
  let fpA: Fingerprint;
  let fpB: Fingerprint;
  beforeAll(async () => {
    await init();
    fpA = fingerprint(original);
    // cropped copy: flagged by features, not by the hash
    fpB = fingerprint(await cropCopy(original, { top: 0.12, bottom: 0.05, left: 0.04, right: 0.02 }, { scale: 0.8, quality: 70 }));
  });
  const clocks = (a: string | null, ca: number | null, b: string | null, cb: number | null) => ({ clockA: a, clockConfidenceA: ca, clockB: b, clockConfidenceB: cb });

  it("baseline: the copy is flagged by a feature rule and not by the hash", () => {
    const r = compare(fpA, fpB);
    expect(r.flags).toContain("content-match");
    expect(r.flags).not.toContain("hash");
    expect(r.needsClock).toBe(true); // a veto could overturn it
  });
  it("different clocks, both high confidence: downgraded to needs-a-look (not cleared), with a readable reason", () => {
    const r = compare(fpA, fpB, clocks("9:55", HIGH, "9:57", HIGH));
    expect(r.outcome).toBe("not-duplicate");
    expect(r.isDuplicate).toBe(false);
    expect(r.verdict).toBe("needs-a-look");
    expect(r.metrics.clockMismatch).toBe(true);
    expect(r.vetoedFlags).toContain("content-match");
    expect(r.reasons.find((x) => x.kind === "clock-veto")?.text).toBe("Different status-bar clocks 9:55 vs 9:57: feature match kept for review");
    expect(r.evidence).toContain("different status-bar clocks 9:55 vs 9:57 (feature match kept for review)");
    expect(r.reasons.every((x) => !x.flagged)).toBe(true);
  });
  it("same clocks: no veto", () => {
    const r = compare(fpA, fpB, clocks("9:55", HIGH, "9:55", HIGH));
    expect(r.isDuplicate).toBe(true);
    expect(r.vetoedFlags).toEqual([]);
  });
  it("unread clock: no veto", () => {
    expect(compare(fpA, fpB, clocks("9:55", HIGH, null, null)).isDuplicate).toBe(true);
  });
  it("low confidence on either clock: no veto", () => {
    expect(compare(fpA, fpB, clocks("9:55", HIGH, "9:57", LOW)).isDuplicate).toBe(true);
    expect(compare(fpA, fpB, clocks("9:55", null, "9:57", HIGH)).isDuplicate).toBe(true);
  });
  it("hash flag overrides the veto", () => {
    const same = fingerprint({ ...original, data: original.data.slice() });
    const r = compare(fpA, same, clocks("9:55", HIGH, "9:57", HIGH));
    expect(r.outcome).toBe("same-image");
    expect(r.vetoedFlags).toEqual([]);
  });
  it("border trimmed on either image: no veto", () => {
    const framed = fingerprint(addBorder(original, { top: 40, bottom: 40, left: 30, right: 30 }, [20, 20, 20]));
    expect(framed.trim).not.toBeNull();
    const r = compare(fpA, framed, clocks("9:55", HIGH, "9:57", HIGH));
    expect(r.metrics.trimmedB).toBe(true);
    expect(r.isDuplicate).toBe(true);
    expect(r.vetoedFlags).toEqual([]);
  });
  it("lazy OCR reads clocks (with confidence) on the trimmed image and applies the veto", async () => {
    const seen: number[] = [];
    let n = 0;
    const reader: ClockReader = {
      readClock: (img) => {
        seen.push(img.width);
        return { clock: n++ === 0 ? "9:55" : "9:57", confidence: HIGH };
      },
    };
    const a = { ...fpA };
    const b = { ...fpB };
    const r = await compareFingerprintsWithClock(a, b, { a: original, b: original }, { clockReader: reader });
    expect(seen.length).toBe(2);
    expect(a.clockConfidence).toBe(HIGH);
    expect(r.outcome).toBe("not-duplicate");
  });
});

describe("border detection", () => {
  const original = makeScreenshot({ content: 4, chrome: 0 });
  beforeAll(async () => {
    await init();
  });

  it("an ordinary screenshot is not trimmed", () => {
    expect(detectBorder(original)).toBeNull();
    expect(detectBorder(makeScreenshot({ content: 7, chrome: 1 }))).toBeNull();
    expect(fingerprint(original).trim).toBeNull();
  });
  it("an added uniform border is trimmed back to the original", () => {
    for (const [rgb, b] of [
      [[0, 0, 0], { top: 50, bottom: 60, left: 30, right: 30 }],
      [[225, 225, 225], { top: 35, bottom: 35, left: 24, right: 26 }],
      [[18, 18, 18], { top: 80, bottom: 80, left: 0, right: 0 }], // letterbox
    ] as const) {
      const framed = addBorder(original, b, [...rgb]);
      expect(detectBorder(framed)).toEqual({ x: b.left, y: b.top, width: original.width, height: original.height });
      const fp = fingerprint(framed);
      const plain = fingerprint(original);
      expect(fp.phash).toBe(plain.phash);
      expect(fp.dhash).toBe(plain.dhash);
      expect(fp.width).toBe(framed.width);
      // matches are reported in original-image pixels of the framed image
      const r = compare(plain, fp);
      expect(r.outcome).toBe("same-image");
      expect(r.matches.b[0]!.x - r.matches.a[0]!.x).toBeCloseTo(b.left, 0);
    }
  });
  it("a thin border below borderMinFrac is left alone", () => {
    expect(detectBorder(addBorder(original, { top: 2, bottom: 2, left: 2, right: 2 }, [0, 0, 0]))).toBeNull();
  });
  it("cropImage copies the box", () => {
    const c = cropImage(original, { x: 1, y: 2, width: 3, height: 4 });
    expect(c.width).toBe(3);
    expect(Array.from(c.data.slice(0, 4))).toEqual(Array.from(original.data.slice((2 * original.width + 1) * 4, (2 * original.width + 1) * 4 + 4)));
  });
});
