/**
 * Perceptual hashes, ported from python `imagehash` (phash, dhash, hash_size 8) including Pillow's
 * RGB->L conversion and its fixed-point LANCZOS ("ANTIALIAS") resampling, so values line up with the spike.
 */
import type { ImageDataLike } from "./types";

/** Pillow ImagingConvert rgb2l: L = (R*19595 + G*38470 + B*7471 + 0x8000) >> 16 (alpha ignored). */
export function toGrayPIL(img: ImageDataLike): Uint8Array {
  const { width, height, data } = img;
  const out = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    out[i] = (data[p]! * 19595 + data[p + 1]! * 38470 + data[p + 2]! * 7471 + 0x8000) >>> 16;
  }
  return out;
}

const PRECISION_BITS = 32 - 8 - 2;
const FIXED_ONE = 1 << PRECISION_BITS;

function sinc(x: number): number {
  if (x === 0) return 1;
  x *= Math.PI;
  return Math.sin(x) / x;
}

function lanczos(x: number): number {
  return x > -3 && x < 3 ? sinc(x) * sinc(x / 3) : 0;
}

/** Pillow precompute_coeffs + normalize_coeffs_8bpc for one axis. */
function coeffs(inSize: number, outSize: number) {
  const scale = inSize / outSize;
  const filterscale = Math.max(scale, 1);
  const support = 3 * filterscale;
  const ksize = Math.ceil(support) * 2 + 1;
  const bounds = new Int32Array(outSize * 2);
  const kk = new Float64Array(outSize * ksize);
  const ss = 1 / filterscale;
  for (let xx = 0; xx < outSize; xx++) {
    const center = (xx + 0.5) * scale;
    let xmin = Math.trunc(center - support + 0.5);
    if (xmin < 0) xmin = 0;
    let xmax = Math.trunc(center + support + 0.5);
    if (xmax > inSize) xmax = inSize;
    xmax -= xmin;
    let ww = 0;
    const k = new Float64Array(xmax);
    for (let x = 0; x < xmax; x++) {
      const w = lanczos((x + xmin - center + 0.5) * ss);
      k[x] = w;
      ww += w;
    }
    for (let x = 0; x < xmax; x++) {
      const w = ww !== 0 ? k[x]! / ww : k[x]!;
      // C cast to int truncates toward zero after adding +/-0.5
      kk[xx * ksize + x] = Math.trunc(w < 0 ? w * FIXED_ONE - 0.5 : w * FIXED_ONE + 0.5);
    }
    bounds[xx * 2] = xmin;
    bounds[xx * 2 + 1] = xmax;
  }
  return { ksize, bounds, kk };
}

function clip8(v: number): number {
  const s = Math.floor(v / FIXED_ONE); // arithmetic >> PRECISION_BITS
  return s < 0 ? 0 : s > 255 ? 255 : s;
}

function passHorizontal(src: Uint8Array, w: number, h: number, outW: number): Uint8Array {
  const { ksize, bounds, kk } = coeffs(w, outW);
  const out = new Uint8Array(outW * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let xx = 0; xx < outW; xx++) {
      const xmin = bounds[xx * 2]!;
      const xmax = bounds[xx * 2 + 1]!;
      let ss = 1 << (PRECISION_BITS - 1);
      for (let x = 0; x < xmax; x++) ss += src[row + x + xmin]! * kk[xx * ksize + x]!;
      out[y * outW + xx] = clip8(ss);
    }
  }
  return out;
}

function passVertical(src: Uint8Array, w: number, h: number, outH: number): Uint8Array {
  const { ksize, bounds, kk } = coeffs(h, outH);
  const out = new Uint8Array(w * outH);
  for (let yy = 0; yy < outH; yy++) {
    const ymin = bounds[yy * 2]!;
    const ymax = bounds[yy * 2 + 1]!;
    for (let x = 0; x < w; x++) {
      let ss = 1 << (PRECISION_BITS - 1);
      for (let y = 0; y < ymax; y++) ss += src[(y + ymin) * w + x]! * kk[yy * ksize + y]!;
      out[yy * w + x] = clip8(ss);
    }
  }
  return out;
}

/**
 * Resize an 8-bit gray image with Pillow's LANCZOS filter. Pass order follows Pillow >= 11
 * (ImagingResampleInner): vertical first when the height shrinks more than twice as much as the width.
 * (Skipping rows the vertical filter never reads, as Pillow does, does not change the result.)
 */
export function resizeLanczosPIL(gray: Uint8Array, w: number, h: number, outW: number, outH: number): Uint8Array {
  const needH = outW !== w;
  const needV = outH !== h;
  const horizontalFirst = !(h - outH > 0 && h - outH > (w - outW) * 2);
  let img = gray;
  if (horizontalFirst) {
    if (needH) img = passHorizontal(img, w, h, outW);
    if (needV) img = passVertical(img, outW, h, outH);
  } else {
    if (needV) img = passVertical(img, w, h, outH);
    if (needH) img = passHorizontal(img, w, outH, outW);
  }
  return img === gray ? gray.slice() : img;
}

/** Pack a row-major bit array into hex the same way imagehash does (first bit = most significant). */
function bitsToHex(bits: boolean[]): string {
  let hex = "";
  for (let i = 0; i < bits.length; i += 4) {
    let nib = 0;
    for (let j = 0; j < 4; j++) nib = (nib << 1) | (bits[i + j] ? 1 : 0);
    hex += nib.toString(16);
  }
  return hex;
}

/** Unnormalised DCT-II along one axis, as scipy.fftpack.dct(type=2, norm=None). */
function dct1d(input: Float64Array, n: number, cosTable: Float64Array): Float64Array {
  const out = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += input[i]! * cosTable[k * n + i]!;
    out[k] = 2 * s;
  }
  return out;
}

export function phashFromGray(gray: Uint8Array, w: number, h: number, hashSize = 8, highfreqFactor = 4): string {
  const n = hashSize * highfreqFactor;
  const px = resizeLanczosPIL(gray, w, h, n, n);
  const cos = new Float64Array(n * n);
  for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) cos[k * n + i] = Math.cos((Math.PI * k * (2 * i + 1)) / (2 * n));
  // dct along axis 0 (columns), then axis 1 (rows)
  const a = new Float64Array(n * n);
  const col = new Float64Array(n);
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) col[y] = px[y * n + x]!;
    const d = dct1d(col, n, cos);
    for (let y = 0; y < n; y++) a[y * n + x] = d[y]!;
  }
  const low: number[] = [];
  const row = new Float64Array(n);
  for (let y = 0; y < hashSize; y++) {
    for (let x = 0; x < n; x++) row[x] = a[y * n + x]!;
    const d = dct1d(row, n, cos);
    for (let x = 0; x < hashSize; x++) low.push(d[x]!);
  }
  const sorted = [...low].sort((p, q) => p - q);
  const mid = sorted.length / 2;
  const med = sorted.length % 2 ? sorted[Math.floor(mid)]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return bitsToHex(low.map((v) => v > med));
}

export function dhashFromGray(gray: Uint8Array, w: number, h: number, hashSize = 8): string {
  const px = resizeLanczosPIL(gray, w, h, hashSize + 1, hashSize);
  const bits: boolean[] = [];
  for (let y = 0; y < hashSize; y++) {
    for (let x = 0; x < hashSize; x++) bits.push(px[y * (hashSize + 1) + x + 1]! > px[y * (hashSize + 1) + x]!);
  }
  return bitsToHex(bits);
}

export function phash(img: ImageDataLike): string {
  return phashFromGray(toGrayPIL(img), img.width, img.height);
}

export function dhash(img: ImageDataLike): string {
  return dhashFromGray(toGrayPIL(img), img.width, img.height);
}

/** Hamming distance between two equal-length hex hashes. */
export function hammingHex(a: string, b: string): number {
  if (a.length !== b.length) throw new Error(`hash length mismatch: ${a.length} vs ${b.length}`);
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16);
    while (x) {
      d += x & 1;
      x >>= 1;
    }
  }
  return d;
}
