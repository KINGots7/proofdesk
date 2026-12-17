import { fingerprintedImage } from "./border";
import { compare, type CompareOptions } from "./compare";
import { fingerprint } from "./fingerprint";
import type { ClockRead, ClockReader, CompareResult, Fingerprint, ImageDataLike } from "./types";

export interface CompareImagesOptions extends CompareOptions {
  /** Optional OCR. Only called when the clock tie-breaker could change the outcome. */
  clockReader?: ClockReader;
}

/** Normalise a reader result to {clock, confidence}. A bare string has unknown (= low) confidence. */
export function toClockRead(r: string | null | undefined | ClockRead): ClockRead {
  if (r && typeof r === "object") return { clock: r.clock ?? null, confidence: r.clock ? (r.confidence ?? null) : null };
  return { clock: r ?? null, confidence: null };
}

/**
 * Read the status-bar clock of `img` (the original image) for fingerprint `fp`: the reader gets the
 * border-trimmed image, so the clock crop is relative to the screenshot inside a re-frame.
 * Stores clock and confidence on the fingerprint.
 */
export async function readClockInto(reader: ClockReader, img: ImageDataLike, fp: Fingerprint): Promise<void> {
  let r: ClockRead;
  try {
    r = toClockRead(await reader.readClock(fingerprintedImage(img, fp)));
  } catch {
    r = { clock: null, confidence: null };
  }
  fp.clock = r.clock;
  fp.clockConfidence = r.confidence;
}

/**
 * Compare fingerprints, running clock OCR lazily (only when compare() reports needsClock: the pair is
 * in the tie-breaker band 190 <= content inliers < 220 with the spread rule passing, or a feature rule
 * flags it and the clock-mismatch veto could overturn that; and the clocks are not already known). Clocks read here are stored on the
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
    await readClockInto(reader, images.a, fpA);
  }
  if (first.metrics.clockB === undefined) {
    if (!images.b) return first;
    await readClockInto(reader, images.b, fpB);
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
