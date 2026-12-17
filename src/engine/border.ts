/**
 * Uniform-border / re-frame detection (milestone 1.5).
 *
 * A screenshot of a screenshot (photo viewer, letterbox, pillarbox) adds a near-uniform frame around the
 * original screen. It shifts the content band and the status-bar clock crop and moves the hashes, so the
 * engine trims it before fingerprinting. Pure TypeScript on RGBA pixels: identical in Node and the browser.
 *
 * Conservative by design (thresholds in config.ts):
 * - the four corners must share one colour (the border colour);
 * - a side counts only if >= borderMinFrac of that dimension is uniform lines of that colour, and
 *   <= borderMaxFrac (a mostly blank image is not a frame);
 * - the first non-uniform line must be a frame edge: most of its pixels differ from the border colour.
 *   Ordinary screenshots with plain margins fail this (their first non-uniform line is a few glyphs);
 * - at least one opposite pair of sides (top+bottom or left+right) must be framed;
 * - only uniform lines are removed, and never more than (1 - borderMinKeep) of a dimension.
 */
import { resolveConfig, type EngineConfig } from "./config";
import type { ImageDataLike, TrimBox } from "./types";

type RGB = [number, number, number];

function cornerColor(img: ImageDataLike, x0: number, y0: number, n: number): RGB {
  const s: RGB = [0, 0, 0];
  let k = 0;
  for (let y = y0; y < y0 + n; y++)
    for (let x = x0; x < x0 + n; x++) {
      const p = (y * img.width + x) * 4;
      s[0] += img.data[p]!;
      s[1] += img.data[p + 1]!;
      s[2] += img.data[p + 2]!;
      k++;
    }
  return [s[0] / k, s[1] / k, s[2] / k];
}

const close = (a: RGB, b: RGB, tol: number) => Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol && Math.abs(a[2] - b[2]) <= tol;

/** Fraction of pixels of a row (horizontal) or column (vertical) that match colour c. */
function lineMatch(img: ImageDataLike, horizontal: boolean, index: number, c: RGB, tol: number): number {
  const n = horizontal ? img.width : img.height;
  let ok = 0;
  for (let i = 0; i < n; i++) {
    const p = horizontal ? (index * img.width + i) * 4 : (i * img.width + index) * 4;
    const d = img.data;
    if (Math.abs(d[p]! - c[0]) <= tol && Math.abs(d[p + 1]! - c[1]) <= tol && Math.abs(d[p + 2]! - c[2]) <= tol) ok++;
  }
  return ok / n;
}

/**
 * Detect a uniform frame. Returns the content box to keep, or null when nothing should be trimmed.
 */
export function detectBorder(img: ImageDataLike, config?: Partial<EngineConfig>): TrimBox | null {
  const cfg = resolveConfig(config);
  const { width: W, height: H } = img;
  if (W < 32 || H < 32) return null;
  const n = Math.max(2, Math.min(6, Math.floor(Math.min(W, H) / 100)));
  const corners = [cornerColor(img, 0, 0, n), cornerColor(img, W - n, 0, n), cornerColor(img, 0, H - n, n), cornerColor(img, W - n, H - n, n)];
  const tol = cfg.borderTolerance;
  if (!corners.every((c) => close(c, corners[0]!, tol))) return null;
  const c: RGB = [0, 1, 2].map((i) => corners.reduce((s, x) => s + x[i]!, 0) / 4) as RGB;

  // side: [horizontal lines?, start index, step, dimension]
  const side = (horizontal: boolean, start: number, step: number, dim: number): number => {
    const max = Math.floor(dim * cfg.borderMaxFrac);
    let run = 0;
    while (run <= max && lineMatch(img, horizontal, start + step * run, c, tol) >= cfg.borderLineUniform) run++;
    if (run > max || run < Math.max(2, Math.ceil(dim * cfg.borderMinFrac))) return 0;
    // frame edge: one of the next two lines (resampling can blend one line) mostly differs from the border
    for (let k = 0; k < 2; k++) {
      const idx = start + step * (run + k);
      if (idx < 0 || idx >= dim) break;
      if (1 - lineMatch(img, horizontal, idx, c, tol) >= cfg.borderEdgeFrac) return run;
    }
    return 0;
  };
  const top = side(true, 0, 1, H);
  const bottom = side(true, H - 1, -1, H);
  const left = side(false, 0, 1, W);
  const right = side(false, W - 1, -1, W);
  const vertPair = top > 0 && bottom > 0;
  const horizPair = left > 0 && right > 0;
  if (!vertPair && !horizPair) return null;
  const t = vertPair ? top : 0;
  const b = vertPair ? bottom : 0;
  const l = horizPair ? left : 0;
  const r = horizPair ? right : 0;
  const box = { x: l, y: t, width: W - l - r, height: H - t - b };
  if (box.width < W * cfg.borderMinKeep || box.height < H * cfg.borderMinKeep) return null;
  return box;
}

/** Crop RGBA pixels to a box (copy). */
export function cropImage(img: ImageDataLike, box: TrimBox): ImageDataLike {
  const out = new Uint8ClampedArray(box.width * box.height * 4);
  for (let y = 0; y < box.height; y++) {
    const from = ((box.y + y) * img.width + box.x) * 4;
    out.set(img.data.subarray(from, from + box.width * 4), y * box.width * 4);
  }
  return { width: box.width, height: box.height, data: out };
}

/** The part of `img` that a fingerprint was computed on (the trimmed image, or `img` itself). */
export function fingerprintedImage(img: ImageDataLike, fp: { trim?: TrimBox | null }): ImageDataLike {
  return fp.trim ? cropImage(img, fp.trim) : img;
}
