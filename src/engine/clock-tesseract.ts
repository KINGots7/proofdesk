/**
 * ClockReader backed by tesseract.js (works in the browser and in Node).
 * The worker and English model are loaded lazily on the first read; call terminate() when done.
 */
import { prepareClockCrop, normaliseClock, encodeBmp } from "./clock";
import type { EngineConfig } from "./config";
import type { ClockReader, ImageDataLike } from "./types";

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

  async readClock(image: ImageDataLike): Promise<string | null> {
    const crop = prepareClockCrop(image, this.options.config);
    const bmp = encodeBmp(crop);
    const NodeBuffer = (globalThis as { Buffer?: { from(b: Uint8Array): unknown } }).Buffer;
    const input = typeof window === "undefined" && NodeBuffer ? NodeBuffer.from(bmp) : new Blob([bmp as BlobPart], { type: "image/bmp" });
    const worker = await this.getWorker();
    const { data } = await worker.recognize(input);
    this.lastText = String(data?.text ?? "").trim();
    return normaliseClock(this.lastText);
  }

  async terminate(): Promise<void> {
    if (this.worker) {
      const w = await this.worker.catch(() => null);
      this.worker = null;
      await w?.terminate();
    }
  }
}
