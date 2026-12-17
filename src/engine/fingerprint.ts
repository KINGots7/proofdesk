import { base64ToBytes, base64ToFloat32, bytesToBase64, float32ToBase64 } from "./base64";
import { resolveConfig, type EngineConfig } from "./config";
import { dhashFromGray, phashFromGray, toGrayPIL } from "./hash";
import { cropImage, detectBorder } from "./border";
import { getCV } from "./opencv";
import type { Fingerprint, ImageDataLike } from "./types";

/** Grayscale cv.Mat (CV_8UC1) from RGBA pixels, same weights as cv2.COLOR_RGB2GRAY. Caller deletes. */
export function grayMat(img: ImageDataLike) {
  const cv = getCV();
  const rgba = new cv.Mat(img.height, img.width, cv.CV_8UC4);
  rgba.data.set(img.data);
  const gray = new cv.Mat();
  cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
  rgba.delete();
  return gray;
}

function checkImage(img: ImageDataLike) {
  if (!img || img.width <= 0 || img.height <= 0 || img.data.length !== img.width * img.height * 4) {
    throw new Error("expected RGBA image data {width, height, data} with width*height*4 bytes");
  }
}

/**
 * Compute pHash, dHash and ORB features. Requires `await init()` first.
 * The result is plain JSON and can be stored and compared later without the image.
 */
export function fingerprint(original: ImageDataLike, config?: Partial<EngineConfig>): Fingerprint {
  checkImage(original);
  const cfg = resolveConfig(config);
  // Trim a uniform border / re-frame first; everything below is relative to the trimmed image.
  const trim = detectBorder(original, cfg);
  const img = trim ? cropImage(original, trim) : original;
  const pilGray = toGrayPIL(img);
  const ph = phashFromGray(pilGray, img.width, img.height);
  const dh = dhashFromGray(pilGray, img.width, img.height);

  const cv = getCV();
  const gray = grayMat(img);
  const orb = new cv.ORB(cfg.orbFeatures);
  const kps = new cv.KeyPointVector();
  const des = new cv.Mat();
  const noMask = new cv.Mat();
  try {
    orb.detectAndCompute(gray, noMask, kps, des);
    const n = kps.size();
    const pts = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const kp = kps.get(i);
      pts[i * 2] = kp.pt.x;
      pts[i * 2 + 1] = kp.pt.y;
    }
    const descBytes = n > 0 ? new Uint8Array(des.data.slice(0, n * 32)) : new Uint8Array(0);
    return {
      v: 2,
      width: original.width,
      height: original.height,
      trim,
      phash: ph,
      dhash: dh,
      orb: { count: n, keypoints: float32ToBase64(pts), descriptors: bytesToBase64(descBytes) },
    };
  } finally {
    gray.delete();
    orb.delete();
    kps.delete();
    des.delete();
    noMask.delete();
  }
}

/** Decoded ORB data of a fingerprint. */
export interface DecodedOrb {
  /** [x0, y0, x1, y1, ...] */
  points: Float32Array;
  /** count * 32 bytes */
  descriptors: Uint8Array;
  count: number;
}

const decodeCache = new WeakMap<Fingerprint, DecodedOrb>();

export function decodeOrb(fp: Fingerprint): DecodedOrb {
  const hit = decodeCache.get(fp);
  if (hit) return hit;
  const points = base64ToFloat32(fp.orb.keypoints);
  const descriptors = base64ToBytes(fp.orb.descriptors);
  const count = Math.min(fp.orb.count, points.length / 2, descriptors.length / 32);
  const out = { points, descriptors, count };
  decodeCache.set(fp, out);
  return out;
}

/** Width/height of the fingerprinted (trimmed) image. */
export function fpSize(fp: Fingerprint): { width: number; height: number } {
  return fp.trim ? { width: fp.trim.width, height: fp.trim.height } : { width: fp.width, height: fp.height };
}

/**
 * Validate an untrusted JSON value (e.g. loaded from a database) as a Fingerprint.
 * v1 fingerprints (before border trimming) are accepted as v2 without a trim.
 */
export function parseFingerprint(value: unknown): Fingerprint {
  const raw = (typeof value === "string" ? JSON.parse(value) : value) as (Omit<Partial<Fingerprint>, "v"> & { v?: number }) | null;
  const v = raw && raw.v === 1 ? { ...raw, v: 2, trim: null } : raw;
  const hex16 = /^[0-9a-f]{16}$/;
  const t = v?.trim;
  const trimOk =
    t === null ||
    (!!t && [t.x, t.y, t.width, t.height].every((n) => Number.isInteger(n) && n >= 0) && t.width > 0 && t.height > 0 && t.x + t.width <= Number(v!.width) && t.y + t.height <= Number(v!.height));
  if (
    !v ||
    v.v !== 2 ||
    !trimOk ||
    !(Number(v.width) > 0) ||
    !(Number(v.height) > 0) ||
    typeof v.phash !== "string" ||
    !hex16.test(v.phash) ||
    typeof v.dhash !== "string" ||
    !hex16.test(v.dhash) ||
    !v.orb ||
    typeof v.orb.keypoints !== "string" ||
    typeof v.orb.descriptors !== "string" ||
    !(Number(v.orb.count) >= 0)
  ) {
    throw new Error("not a valid ProofDesk fingerprint (v2)");
  }
  return v as Fingerprint;
}
