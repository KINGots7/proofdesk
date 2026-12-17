/**
 * ClockReader backed by tesseract.js (works in the browser and in Node).
 * The worker and English model are loaded lazily on the first read; call terminate() when done.
 */
import { prepareClockCrop, normaliseClock, encodeBmp } from "./clock";
import type { EngineConfig } from "./config";
import type { ClockRead, ClockReader, ImageDataLike } from "./types";

/**
 * Default model: tessdata_fast English, the same model as the Debian/Ubuntu tesseract package the
 * Python spike used. tesseract.js's own default (4.0.0_best_int) misreads the iOS status-bar "9" as "0".
 * Uncompressed .traineddata (~4 MB), CORS-enabled. Self-host it (e.g. S3/CloudFront) for production.
 */
export const TESSDATA_FAST_URL = "https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main";

export interface TesseractClockReaderOptions {
  /** Folder/URL containing eng.traineddata (uncompressed unless `gzip` is true). Default: TESSDATA_FAST_URL. */
  langPath?: string;
  /** Whether `${langPath}/eng.traineddata.gz` is gzipped. Default false. */
  gzip?: boolean;
  /** Browser: URL of tesseract.js's worker.min.js (default: jsDelivr CDN). */
  workerPath?: string;
  /** Browser: folder/URL of the tesseract.js-core WASM files (default: jsDelivr CDN). */
  corePath?: string;
  /** Node only: where tesseract.js caches the downloaded model. */
  cachePath?: string;
  config?: Partial<EngineConfig>;
}

export class TesseractClockReader implements ClockReader {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private worker: Promise<any> | null = null;
  /** Raw OCR text of the last read, for debugging. */
  lastText = "";

  constructor(private readonly options: TesseractClockReaderOptions = {}) {}

  private getWorker() {
    if (!this.worker) {
      this.worker = (async () => {
        const T = await import("tesseract.js");
        const { createWorker, PSM } = (T as unknown as { default?: typeof T }).default ?? T;
        const opts: Record<string, unknown> = {
          langPath: this.options.langPath ?? TESSDATA_FAST_URL,
          gzip: this.options.gzip ?? false,
        };
        if (this.options.cachePath) opts.cachePath = this.options.cachePath;
        if (this.options.workerPath) opts.workerPath = this.options.workerPath;
        if (this.options.corePath) opts.corePath = this.options.corePath;
        const worker = await createWorker("eng", 1, opts);
        await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE });
        return worker;
      })();
      this.worker.catch(() => {
        this.worker = null;
      });
    }
    return this.worker;
  }

  /**
   * Read the clock with its confidence: the lowest tesseract word confidence (0-100) among the words
   * containing digits (the clock token), falling back to the line confidence. See clockVetoMinConfidence.
   */
  async readClock(image: ImageDataLike): Promise<ClockRead> {
    const crop = prepareClockCrop(image, this.options.config);
    const bmp = encodeBmp(crop);
    const NodeBuffer = (globalThis as { Buffer?: { from(b: Uint8Array): unknown } }).Buffer;
    const input = typeof window === "undefined" && NodeBuffer ? NodeBuffer.from(bmp) : new Blob([bmp as BlobPart], { type: "image/bmp" });
    const worker = await this.getWorker();
    const { data } = await worker.recognize(input, {}, { text: true, blocks: true });
    this.lastText = String(data?.text ?? "").trim();
    const clock = normaliseClock(this.lastText);
    if (!clock) return { clock: null, confidence: null };
    return { clock, confidence: clockConfidence(data) };
  }

  async terminate(): Promise<void> {
    if (this.worker) {
      const w = await this.worker.catch(() => null);
      this.worker = null;
      await w?.terminate();
    }
  }
}

type OcrWord = { text?: string; confidence?: number };
type OcrPage = { confidence?: number; blocks?: Array<{ paragraphs?: Array<{ lines?: Array<{ words?: OcrWord[] }> }> }> | null };

/** Min confidence of the words with digits (the clock); page confidence if no word data. */
export function clockConfidence(page: OcrPage): number | null {
  const words: OcrWord[] = [];
  for (const b of page.blocks ?? []) for (const p of b.paragraphs ?? []) for (const l of p.lines ?? []) words.push(...(l.words ?? []));
  const digitWords = words.filter((w) => /\d/.test(w.text ?? "") && typeof w.confidence === "number");
  if (digitWords.length) return Math.min(...digitWords.map((w) => w.confidence!));
  return typeof page.confidence === "number" ? page.confidence : null;
}
