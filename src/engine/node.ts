/** Node-only helpers (tests, CLI, eval). Not for browser bundles: uses `sharp`. */
import type { ImageDataLike } from "./types";

/**
 * Decode an image file or buffer to RGBA pixels, matching Pillow (and the Python spike):
 * EXIF orientation is not applied and embedded ICC profiles (e.g. iPhone Display P3) are ignored,
 * so pixels are the raw decoded values. The browser loader does the same (colorSpaceConversion "none").
 */
export async function loadImageFile(input: string | Buffer | Uint8Array): Promise<ImageDataLike> {
  const { default: sharp } = await import("sharp");
  const { data, info } = await sharp(input, { ignoreIcc: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 4) throw new Error(`expected 4 channels, got ${info.channels}`);
  return { width: info.width, height: info.height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
}
