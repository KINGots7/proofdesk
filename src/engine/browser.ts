/** Browser helpers: get RGBA pixels from a File/Blob or an <img> via canvas. */
import type { ImageDataLike } from "./types";

export async function loadImageFromBlob(blob: Blob): Promise<ImageDataLike> {
  // Raw decoded pixels, like the Node loader and the Python spike: no EXIF rotation, no ICC colour conversion.
  // Fingerprints then do not depend on the browser's display colour management.
  const bitmap = await createImageBitmap(blob, { imageOrientation: "none", colorSpaceConversion: "none" } as ImageBitmapOptions);
  try {
    return imageDataFromSource(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

/** Pixels of an already-decoded source. Note: <img> elements are colour-managed by the browser; prefer loadImageFromBlob. */
export function imageDataFromSource(source: CanvasImageSource, width: number, height: number): ImageDataLike {
  const canvas: OffscreenCanvas | HTMLCanvasElement =
    typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(width, height) : Object.assign(document.createElement("canvas"), { width, height });
  const ctx = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error("2D canvas not available");
  ctx.drawImage(source, 0, 0);
  return ctx.getImageData(0, 0, width, height);
}
