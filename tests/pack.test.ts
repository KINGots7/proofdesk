import { beforeAll, describe, expect, it } from "vitest";
import { compare, fingerprint, init, type Fingerprint } from "../src/engine/index";
import { packFingerprints, unpackFingerprints } from "../src/data/fingerprint-pack";
import { cropCopy, makeScreenshot, reencodeJpeg } from "./fixtures";

let fps: Record<string, Fingerprint>;

beforeAll(async () => {
  await init();
  const a = makeScreenshot({ content: 11, chrome: 1 });
  const b = makeScreenshot({ content: 12, chrome: 1 });
  fps = {
    a: fingerprint(a),
    b: fingerprint(b),
    aJpeg: fingerprint(await reencodeJpeg(a, 60)),
    aCrop: fingerprint(await cropCopy(a, { top: 0.12, bottom: 0.05, left: 0.04 }, { scale: 0.8, quality: 70 })),
  };
  fps.a!.clock = "9:41";
  fps.a!.clockConfidence = 91;
});

describe("demo fingerprint pack", () => {
  it("round-trips every fingerprint exactly when not pruned", () => {
    const back = unpackFingerprints(packFingerprints(fps, { pruneToContentBand: false }));
    expect(back).toEqual(fps);
  });
  it("pruned pack is smaller and gives identical comparison results", () => {
    const json = new TextEncoder().encode(JSON.stringify(fps)).length;
    const bin = packFingerprints(fps);
    expect(bin.length).toBeLessThan(json * 0.75);
    const back = unpackFingerprints(bin.slice().buffer as ArrayBuffer);
    expect(Object.keys(back)).toEqual(Object.keys(fps));
    for (const x of Object.keys(fps))
      for (const y of Object.keys(fps)) {
        if (x === y) continue;
        expect(compare(back[x]!, back[y]!)).toEqual(compare(fps[x]!, fps[y]!));
        expect(compare(back[x]!, fps[y]!)).toEqual(compare(fps[x]!, fps[y]!));
      }
    expect(back.a!.clock).toBe("9:41");
    expect(back.a!.phash).toBe(fps.a!.phash);
    expect(compare(fps.a!, fps.aJpeg!).isDuplicate).toBe(true);
  });
  it("rejects garbage and truncated packs", () => {
    expect(() => unpackFingerprints(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))).toThrow(/not a ProofDesk/);
    const bin = packFingerprints(fps);
    expect(() => unpackFingerprints(bin.subarray(0, bin.length - 10))).toThrow(/truncated/);
  });
});
