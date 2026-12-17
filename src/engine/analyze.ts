import { compare, type CompareOptions } from "./compare";
import { fingerprint } from "./fingerprint";
import type { ClockReader, CompareResult, Fingerprint, ImageDataLike } from "./types";

export interface CompareImagesOptions extends CompareOptions {
  /** Optional OCR. Only called when the clock tie-breaker could change the outcome. */
  clockReader?: ClockReader;
}

async function readClock(reader: ClockReader, img: ImageDataLike): Promise<string | null> {
  try {
    return (await reader.readClock(img)) ?? null;
  } catch {
    return null;
  }
}

/**
 * Compare fingerprints, running clock OCR lazily (only when 190 <= content inliers < 220 and the
 * spread rule passes, and the clocks are not already known). Clocks read here are stored on the
 * fingerprints (`fp.clock`) so they can be persisted and reused.
 * Requires the images when OCR may be needed; without a reader or images, behaves like compare().
 */
export async function compareFingerprintsWithClock(
  fpA: Fingerprint,
  fpB: Fingerprint,
  images: { a?: ImageDataLike; b?: ImageDataLike },
  options: CompareImagesOptions = {},
): Promise<CompareResult> {
  const first = compare(fpA, fpB, options);
  const reader = options.clockReader;
  if (!first.needsClock || !reader) return first;
  if (first.metrics.clockA === undefined) {
    if (!images.a) return first;
    fpA.clock = await readClock(reader, images.a);
  }
  if (first.metrics.clockB === undefined) {
    if (!images.b) return first;
    fpB.clock = await readClock(reader, images.b);
  }
  return compare(fpA, fpB, options);
}

/** Fingerprint two images and compare them, with optional lazy clock OCR. Requires `await init()`. */
export async function compareImages(a: ImageDataLike, b: ImageDataLike, options: CompareImagesOptions = {}) {
  const fpA = fingerprint(a, options.config);
  const fpB = fingerprint(b, options.config);
  const result = await compareFingerprintsWithClock(fpA, fpB, { a, b }, options);
  return { result, fingerprintA: fpA, fingerprintB: fpB };
}
