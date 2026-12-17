/**
 * Status-bar clock helpers: crop/preprocess (as in the spike's read_statusbar, "gray" mode) and
 * normalise OCR text to H:MM. The OCR engine itself is pluggable (see ClockReader and clock-tesseract.ts).
 */
import { resolveConfig, type EngineConfig } from "./config";
import { getCV } from "./opencv";
import type { ImageDataLike } from "./types";
import { grayMat } from "./fingerprint";

export interface GrayImage {
  width: number;
  height: number;
  /** 8-bit grayscale, row-major. */
  data: Uint8Array;
}

/**
 * Top `clockCropTop` of the image, left `clockCropLeft`, grayscale, cubic upscale x`clockUpscale`,
 * inverted when dark (dark mode -> dark text on light), white border. Requires init().
 */
export function prepareClockCrop(img: ImageDataLike, config?: Partial<EngineConfig>): GrayImage {
  const cfg = resolveConfig(config);
  const cv = getCV();
  const h = Math.max(8, Math.round(img.height * cfg.clockCropTop));
  const w = Math.max(1, Math.trunc(img.width * cfg.clockCropLeft));
  const cropH = Math.min(h, img.height);
  const cropW = Math.min(w, img.width);
  const sub = new Uint8Array(cropW * cropH * 4);
  for (let y = 0; y < cropH; y++) {
    sub.set(img.data.subarray(y * img.width * 4, y * img.width * 4 + cropW * 4), y * cropW * 4);
  }
  const gray = grayMat({ width: cropW, height: cropH, data: sub });
  const big = new cv.Mat();
  const bordered = new cv.Mat();
  try {
    cv.resize(gray, big, new cv.Size(0, 0), cfg.clockUpscale, cfg.clockUpscale, cv.INTER_CUBIC);
    const mean = cv.mean(big)[0] as number;
    if (mean < 127) cv.bitwise_not(big, big);
    const b = cfg.clockBorder;
    cv.copyMakeBorder(big, bordered, b, b, b, b, cv.BORDER_CONSTANT, new cv.Scalar(255, 255, 255, 255));
    return { width: bordered.cols, height: bordered.rows, data: new Uint8Array(bordered.data) };
  } finally {
    gray.delete();
    big.delete();
    bordered.delete();
  }
}

function normClock(h: string, m: string): string | null {
  const hh = parseInt(h, 10);
  const mm = parseInt(m, 10);
  if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) return `${hh}:${String(mm).padStart(2, "0")}`;
  return null;
}

/** Turn raw OCR text of the status-bar crop into "H:MM", or null. Port of the spike's _clock_candidates. */
export function normaliseClock(text: string): string | null {
  const sepRe = /(?<!\d)(\d{1,2})[:;.](\d{2})(?!\d)/g;
  for (const m of text.matchAll(sepRe)) {
    const c = normClock(m[1]!, m[2]!);
    if (c) return c;
  }
  // colon lost ("7:11" -> "711"): only trust the first digit run on the line
  const first = /\d[\d:;.]*(?:\s?\d{2}(?!\d))?/.exec(text.trim());
  if (first) {
    const tok = first[0];
    if (!/(?<!\d)(\d{1,2})[:;.](\d{2})(?!\d)/.test(tok)) {
      const d = tok.replace(/\D/g, "");
      if (d.length === 3 || d.length === 4) return normClock(d.slice(0, -2), d.slice(-2));
    }
  }
  return null;
}

/** Encode a grayscale image as an uncompressed 24-bit BMP (readable by Tesseract/Leptonica everywhere). */
export function encodeBmp(img: GrayImage): Uint8Array {
  const rowSize = Math.ceil((img.width * 3) / 4) * 4;
  const size = 54 + rowSize * img.height;
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  out[0] = 0x42;
  out[1] = 0x4d;
  v.setUint32(2, size, true);
  v.setUint32(10, 54, true);
  v.setUint32(14, 40, true);
  v.setInt32(18, img.width, true);
  v.setInt32(22, img.height, true);
  v.setUint16(26, 1, true);
  v.setUint16(28, 24, true);
  v.setUint32(34, rowSize * img.height, true);
  v.setInt32(38, 2835, true);
  v.setInt32(42, 2835, true);
  for (let y = 0; y < img.height; y++) {
    const row = 54 + (img.height - 1 - y) * rowSize; // bottom-up
    for (let x = 0; x < img.width; x++) {
      const g = img.data[y * img.width + x]!;
      out[row + x * 3] = g;
      out[row + x * 3 + 1] = g;
      out[row + x * 3 + 2] = g;
    }
  }
  return out;
}
