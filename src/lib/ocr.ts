/**
 * Lazy, shared status-bar clock reader for the browser: the same tesseract.js + tessdata_fast English model as
 * the eval (scripts/eval.ts). Model, worker and WASM core are all self-hosted under /tesseract (no CDN; the worker and
 * core are copied from node_modules by scripts/copy-tesseract.mjs before dev/build). The worker is only created the first time a
 * pair actually needs the clocks (compare() reports needsClock), so most comparisons never load OCR.
 */
import { compareFingerprintsWithClock } from "@/engine/analyze";
import { TesseractClockReader } from "@/engine/clock-tesseract";
import type { CompareResult, Fingerprint, ImageDataLike } from "@/engine/types";

let reader: TesseractClockReader | null = null;
export function clockReader(): TesseractClockReader {
  reader ??= new TesseractClockReader({
    langPath: "/tesseract",
    gzip: false,
    workerPath: "/tesseract/worker.min.js",
    corePath: "/tesseract",
  });
  return reader;
}

/** compare() plus lazy clock OCR and the clock-mismatch veto, exactly like the eval. Clocks are stored on the fingerprints. */
export async function compareWithClock(
  fpA: Fingerprint,
  fpB: Fingerprint,
  images: { a?: () => Promise<ImageDataLike>; b?: () => Promise<ImageDataLike> },
): Promise<CompareResult> {
  const { compare } = await import("@/engine/compare");
  const first = compare(fpA, fpB);
  if (!first.needsClock) return first;
  const [a, b] = await Promise.all([fpA.clock === undefined ? images.a?.() : undefined, fpB.clock === undefined ? images.b?.() : undefined]);
  return compareFingerprintsWithClock(fpA, fpB, { a, b }, { clockReader: clockReader() });
}
