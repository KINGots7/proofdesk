/** Synthetic phone-screenshot generator for tests (no real images needed). */
import sharp from "sharp";
import type { ImageDataLike } from "../src/engine/types";
import { loadImageFile } from "../src/engine/node";

export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    // mulberry32
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type RGB = [number, number, number];

export class Canvas {
  data: Uint8ClampedArray;
  constructor(public width: number, public height: number, bg: RGB) {
    this.data = new Uint8ClampedArray(width * height * 4);
    this.rect(0, 0, width, height, bg);
  }
  rect(x: number, y: number, w: number, h: number, c: RGB) {
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.width, Math.round(x + w));
    const y1 = Math.min(this.height, Math.round(y + h));
    for (let yy = y0; yy < y1; yy++) {
      for (let xx = x0; xx < x1; xx++) {
        const p = (yy * this.width + xx) * 4;
        this.data[p] = c[0];
        this.data[p + 1] = c[1];
        this.data[p + 2] = c[2];
        this.data[p + 3] = 255;
      }
    }
  }
  circle(cx: number, cy: number, r: number, c: RGB) {
    for (let y = Math.floor(cy - r); y <= cy + r; y++) {
      for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) this.rect(x, y, 1, 1, c);
      }
    }
  }
  /** A line of pseudo-text: random 5x7 glyph bitmaps, grouped into words. */
  text(x: number, y: number, maxW: number, scale: number, c: RGB, rand: () => number) {
    let cx = x;
    while (cx < x + maxW - 6 * scale) {
      const wordLen = 2 + Math.floor(rand() * 7);
      for (let i = 0; i < wordLen && cx < x + maxW - 6 * scale; i++) {
        for (let gy = 0; gy < 7; gy++) for (let gx = 0; gx < 5; gx++) if (rand() < 0.45) this.rect(cx + gx * scale, y + gy * scale, scale, scale, c);
        cx += 6 * scale;
      }
      cx += 5 * scale;
    }
  }
  image(): ImageDataLike {
    return { width: this.width, height: this.height, data: this.data };
  }
}

export interface ScreenOptions {
  /** Seed for the post content (what is in the content band). */
  content: number;
  /** Seed for status bar / chrome (clock, icons). */
  chrome?: number;
  width?: number;
  height?: number;
  dark?: boolean;
}

/** A phone-like screenshot: status bar, app header, feed of posts with text and media, nav bar. */
export function makeScreenshot(o: ScreenOptions): ImageDataLike {
  const W = o.width ?? 540;
  const H = o.height ?? 1170;
  const bg: RGB = o.dark ? [12, 12, 14] : [250, 250, 250];
  const fg: RGB = o.dark ? [235, 235, 235] : [20, 20, 25];
  const muted: RGB = o.dark ? [130, 130, 140] : [110, 110, 120];
  const c = new Canvas(W, H, bg);
  // status bar + header (chrome)
  const rc = rng(o.chrome ?? 1);
  c.text(24, 14, 70, 2, fg, rc); // clock
  c.rect(W - 70, 16, 40, 14, fg); // battery
  c.rect(W - 28, 20, 4, 6, fg);
  c.circle(W / 2, 90, 18, [29, 155, 240]); // app logo
  c.rect(0, 140, W, 2, muted);
  // content band
  const r = rng(o.content);
  let y = 165;
  while (y < H * 0.86) {
    c.circle(44, y + 22, 20, [Math.floor(r() * 200), Math.floor(r() * 200), Math.floor(r() * 200)]);
    c.text(78, y + 4, 260, 2, fg, r);
    c.text(78, y + 26, 160, 2, muted, r);
    y += 52;
    const lines = 1 + Math.floor(r() * 3);
    for (let i = 0; i < lines; i++, y += 22) c.text(78, y, W - 110, 2, fg, r);
    if (r() < 0.6) {
      const mh = 120 + Math.floor(r() * 100);
      const col: RGB = [Math.floor(r() * 255), Math.floor(r() * 255), Math.floor(r() * 255)];
      c.rect(78, y + 6, W - 110, mh, col);
      for (let k = 0; k < 6; k++) {
        const s = 10 + r() * 40;
        c.rect(78 + r() * (W - 160), y + 6 + r() * (mh - s), s, s * (0.5 + r()), [Math.floor(r() * 255), Math.floor(r() * 255), Math.floor(r() * 255)]);
      }
      y += mh + 12;
    }
    c.text(78, y + 4, 200, 1, muted, r);
    y += 30;
    c.rect(0, y, W, 1, muted);
    y += 12;
  }
  // nav bar
  c.rect(0, H * 0.9, W, H * 0.1, bg);
  c.rect(0, H * 0.9, W, 1, muted);
  for (let i = 0; i < 5; i++) c.circle(W * (0.1 + i * 0.2), H * 0.94, 12, fg);
  return c.image();
}

function sharpOf(img: ImageDataLike) {
  return sharp(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength), {
    raw: { width: img.width, height: img.height, channels: 4 },
  });
}

export async function reencodeJpeg(img: ImageDataLike, quality: number): Promise<ImageDataLike> {
  return loadImageFile(await sharpOf(img).jpeg({ quality }).toBuffer());
}

/** Crop a fraction off each side (top/bottom/left/right), then optionally rescale and JPEG. */
export async function cropCopy(
  img: ImageDataLike,
  crop: { top?: number; bottom?: number; left?: number; right?: number },
  opts: { scale?: number; quality?: number } = {},
): Promise<ImageDataLike> {
  const left = Math.round(img.width * (crop.left ?? 0));
  const top = Math.round(img.height * (crop.top ?? 0));
  const width = img.width - left - Math.round(img.width * (crop.right ?? 0));
  const height = img.height - top - Math.round(img.height * (crop.bottom ?? 0));
  let s = sharp(await sharpOf(img).extract({ left, top, width, height }).png().toBuffer());
  if (opts.scale) s = s.resize(Math.round(width * opts.scale));
  const buf = opts.quality ? await s.jpeg({ quality: opts.quality }).toBuffer() : await s.png().toBuffer();
  return loadImageFile(buf);
}
