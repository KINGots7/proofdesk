import { describe, expect, it } from "vitest";
import { dhash, hammingHex, phash, resizeLanczosPIL } from "../src/engine/hash";
import { makeScreenshot, reencodeJpeg } from "./fixtures";
import type { ImageDataLike } from "../src/engine/types";

/** Deterministic RGB pattern, also generated in Python to get reference imagehash values. */
function pattern(w: number, h: number): ImageDataLike {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      data[p] = (x * 7 + y * 3) % 256;
      data[p + 1] = (x * x + y * 5) % 256;
      data[p + 2] = ((x ^ y) * 11) % 256;
      data[p + 3] = 255;
    }
  return { width: w, height: h, data };
}

describe("perceptual hashes", () => {
  it("match python imagehash (Pillow 13) on reference patterns", () => {
    // values from: imagehash.phash / dhash of the same pattern built with numpy + PIL
    expect(phash(pattern(97, 203))).toBe("fb68abacab02fe00");
    expect(dhash(pattern(97, 203))).toBe("d93264c99326cd9b");
    expect(phash(pattern(240, 61))).toBe("a20024bd7a6efba6");
    expect(dhash(pattern(240, 61))).toBe("acae4a517153adad");
  });

  it("are 64-bit hex strings and 0 apart for identical images", () => {
    const img = makeScreenshot({ content: 1 });
    const copy = { ...img, data: img.data.slice() };
    expect(phash(img)).toMatch(/^[0-9a-f]{16}$/);
    expect(dhash(img)).toMatch(/^[0-9a-f]{16}$/);
    expect(hammingHex(phash(img), phash(copy))).toBe(0);
    expect(hammingHex(dhash(img), dhash(copy))).toBe(0);
  });

  it("stay small for a re-saved JPEG", async () => {
    const img = makeScreenshot({ content: 2 });
    const jpg = await reencodeJpeg(img, 60);
    expect(hammingHex(phash(img), phash(jpg))).toBeLessThanOrEqual(4);
    expect(hammingHex(dhash(img), dhash(jpg))).toBeLessThanOrEqual(4);
  });

  it("are far apart for different screenshots", () => {
    const a = makeScreenshot({ content: 3 });
    const b = makeScreenshot({ content: 4, dark: true });
    expect(Math.min(hammingHex(phash(a), phash(b)), hammingHex(dhash(a), dhash(b)))).toBeGreaterThan(8);
  });

  it("hamming distance counts differing bits", () => {
    expect(hammingHex("0000000000000000", "ffffffffffffffff")).toBe(64);
    expect(hammingHex("0000000000000001", "0000000000000003")).toBe(1);
  });

  it("resize keeps a constant image constant", () => {
    const g = new Uint8Array(50 * 80).fill(77);
    expect(Array.from(resizeLanczosPIL(g, 50, 80, 9, 8)).every((v) => v === 77)).toBe(true);
  });
});
