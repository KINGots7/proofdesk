/**
 * In-browser edits for the "Try to fool it" demo step: what a copier might do to someone else's proof before
 * submitting it. Everything runs on a canvas in the browser; the result is re-encoded as a JPEG, like a re-saved file.
 */

export interface Edits {
  /** Crop from each side, % of that dimension (0-40). */
  cropTop: number;
  cropBottom: number;
  cropLeft: number;
  cropRight: number;
  /** Resize to this % of the (cropped) size (20-100). */
  scale: number;
  /** JPEG quality of the re-saved file (10-100). */
  quality: number;
  /** Uniform border on every side, % of the width (0-20): a "screenshot of a screenshot" / re-framed proof. */
  border: number;
  borderColor: string;
  /** New status-bar clock text (e.g. "9:41"); empty = keep the original clock. */
  clock: string;
}

export const NO_EDITS: Edits = { cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0, scale: 100, quality: 92, border: 0, borderColor: "#ffffff", clock: "" };

export interface Preset { id: string; label: string; note: string; edits: Partial<Edits> }

export const PRESETS: Preset[] = [
  { id: "cropped", label: "Cropped", note: "8% off the top, 6% off the bottom", edits: { cropTop: 8, cropBottom: 6 } },
  { id: "recompressed", label: "Recompressed", note: "resized to 60%, JPEG quality 45", edits: { scale: 60, quality: 45 } },
  { id: "border", label: "Screenshot of a screenshot", note: "white frame around it, resized to 80%", edits: { border: 9, borderColor: "#ffffff", scale: 80, quality: 80 } },
  { id: "clock", label: "Clock edited", note: "status-bar clock painted over with 9:41", edits: { clock: "9:41" } },
  { id: "clock-crop", label: "Clock edited + cropped + recompressed", note: "9:41, 5% off the bottom, 85% size, quality 70", edits: { clock: "9:41", cropBottom: 5, scale: 85, quality: 70 } },
];

export function withPreset(p: Preset): Edits {
  return { ...NO_EDITS, ...p.edits };
}

type Ctx = CanvasRenderingContext2D;

function canvas(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2D canvas not available");
  return [c, ctx];
}

/**
 * Paint over the status-bar clock and write `text` in its place. The clock is found as the bounding box of the
 * pixels that differ from the status-bar background in the top-left corner (the same area the engine's clock OCR
 * reads: top 5% x left 32%).
 */
export function editClock(ctx: Ctx, w: number, h: number, text: string): boolean {
  const rw = Math.round(w * 0.32), rh = Math.max(8, Math.round(h * 0.05));
  const px = ctx.getImageData(0, 0, rw, rh).data;
  const bg = [px[0]!, px[1]!, px[2]!];
  let x0 = rw, y0 = rh, x1 = -1, y1 = -1, far = 0, fg = [255, 255, 255];
  for (let y = 0; y < rh; y++)
    for (let x = 0; x < rw; x++) {
      const i = (y * rw + x) * 4;
      const d = Math.abs(px[i]! - bg[0]!) + Math.abs(px[i + 1]! - bg[1]!) + Math.abs(px[i + 2]! - bg[2]!);
      if (d > 120) {
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
        if (d > far) { far = d; fg = [px[i]!, px[i + 1]!, px[i + 2]!]; }
      }
    }
  if (x1 < 0) return false;
  const pad = Math.max(2, Math.round((y1 - y0) * 0.25));
  ctx.fillStyle = `rgb(${bg.join(",")})`;
  ctx.fillRect(x0 - pad, y0 - pad, x1 - x0 + 2 * pad + Math.round(w * 0.04), y1 - y0 + 2 * pad);
  const capH = y1 - y0 + 1;
  ctx.fillStyle = `rgb(${fg.join(",")})`;
  ctx.font = `600 ${Math.round(capH / 0.72)}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(text, x0, y1 + 1);
  return true;
}

/** Apply the edits (clock, crop, resize, border) and re-save as JPEG. */
export async function applyEdits(img: CanvasImageSource & { width: number; height: number }, e: Edits): Promise<Blob> {
  const W = img.width, H = img.height;
  const [base, bctx] = canvas(W, H);
  bctx.drawImage(img, 0, 0);
  if (e.clock.trim()) editClock(bctx, W, H, e.clock.trim());
  const sx = Math.round((W * e.cropLeft) / 100), sy = Math.round((H * e.cropTop) / 100);
  const sw = Math.max(16, W - sx - Math.round((W * e.cropRight) / 100)), sh = Math.max(16, H - sy - Math.round((H * e.cropBottom) / 100));
  const dw = Math.round((sw * e.scale) / 100), dh = Math.round((sh * e.scale) / 100);
  const b = Math.round((dw * e.border) / 100);
  const [out, ctx] = canvas(dw + 2 * b, dh + 2 * b);
  ctx.fillStyle = e.borderColor;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(base, sx, sy, sw, sh, b, b, dw, dh);
  return new Promise((resolve, reject) => out.toBlob((x) => (x ? resolve(x) : reject(new Error("Could not encode the image"))), "image/jpeg", e.quality / 100));
}

/** Short human description of the edits, for the result panel. */
export function describeEdits(e: Edits): string[] {
  const out: string[] = [];
  const crop = [["top", e.cropTop], ["bottom", e.cropBottom], ["left", e.cropLeft], ["right", e.cropRight]].filter(([, v]) => Number(v) > 0);
  if (crop.length) out.push(`cropped ${crop.map(([k, v]) => `${v}% ${k}`).join(", ")}`);
  if (e.scale !== 100) out.push(`resized to ${e.scale}%`);
  if (e.border > 0) out.push(`${e.border}% border (${e.borderColor})`);
  if (e.clock.trim()) out.push(`status-bar clock edited to ${e.clock.trim()}`);
  out.push(`re-saved as JPEG quality ${e.quality}`);
  return out;
}
