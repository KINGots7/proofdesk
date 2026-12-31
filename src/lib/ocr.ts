/**
 * Lazy, shared status-bar clock reader for the browser: the same tesseract.js + tessdata_fast English model as
 * the eval (scripts/eval.ts). Model, worker and WASM core are all self-hosted under /tesseract (no CDN; the worker and
 * core are copied from node_modules by scripts/copy-tesseract.mjs before dev/build). The worker is only created the first time a
 * pair actually needs the clocks (compare() reports needsClock), so most comparisons never load OCR.
 */
import { compareFingerprintsWithClock } from "@/engine/analyze";
import { TesseractClockReader } from "@/engine/clock-tesseract";
import type { CompareResult, Fingerprint, GreyImage, ImageDataLike } from "@/engine/types";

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

/** 585 px grey images computed from decoded images, cached per image object (the engine caches its ORB per grey). */
const greyCache = new WeakMap<object, GreyImage>();
export async function greyOfImage(img: ImageDataLike): Promise<GreyImage> {
  let g = greyCache.get(img);
  if (!g) {
    const { greyForDifference } = await import("@/engine/difference");
    g = greyForDifference(img);
    greyCache.set(img, g);
  }
  return g;
}

/**
 * The full Phase 1.5 check: first stage (compareWithClock) and, only for pairs it flags, the second-stage difference
 * check, which sets the level. Grey images come from `greys` (stored per proof) or are computed from `images`.
 * When neither is available the flagged pair stays "needs-a-look" (never "likely-copy").
 */
export async function compareTwoStage(
  fpA: Fingerprint,
  fpB: Fingerprint,
  images: { a?: () => Promise<ImageDataLike>; b?: () => Promise<ImageDataLike> },
  greys: { a?: () => Promise<GreyImage | undefined>; b?: () => Promise<GreyImage | undefined> } = {},
): Promise<CompareResult> {
  const first = await compareWithClock(fpA, fpB, images);
  const { applyDifference, applyRescue, differenceCheck, isRescueCandidate } = await import("@/engine/difference");
  // Phase 3C: a not-flagged pair with many matching features (e.g. a crop around a large blurry image) also gets the
  // difference check; it can only become "needs-a-look".
  if (first.verdict === "not-flagged" && !isRescueCandidate(first)) return first;
  const get = async (g?: () => Promise<GreyImage | undefined>, im?: () => Promise<ImageDataLike>) => {
    const stored = g ? await g().catch(() => undefined) : undefined;
    if (stored) return stored;
    return im ? greyOfImage(await im()) : undefined;
  };
  const [ga, gb] = await Promise.all([get(greys.a, images.a), get(greys.b, images.b)]);
  const diff = ga && gb ? differenceCheck(ga, gb) : undefined;
  if (first.verdict === "not-flagged") return applyRescue(first, diff);
  return applyDifference(first, diff);
}
