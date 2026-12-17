/**
 * Compact binary container for many fingerprints (used for the static demo: public/demo/fingerprints.bin).
 *
 * A Fingerprint stores its ORB keypoints and descriptors as base64 strings inside JSON (+33% size). This pack
 * stores those bytes raw, and drops keypoints that lie outside the content band: compare() only ever matches
 * keypoints inside the band (src/engine/compare.ts contentIndices), so dropping the others, keeping the order of
 * the rest, gives byte-identical descriptor matrices and identical comparison results. The band the pack was
 * pruned with is stored in the header; `unpackFingerprints` refuses a pack whose band differs from the engine's.
 *
 * Layout (little-endian):
 *   "PDFP" | u32 version (1) | u32 header byte length | header JSON (UTF-8) | zero padding to 4 bytes | payload
 *   header = { band: [top, bottom], entries: [{ id, fp: <Fingerprint without orb strings>, off, count }] }
 *   payload per entry at `off` (relative to payload start): count*8 bytes Float32 [x,y] keypoints, then count*32
 *   bytes of descriptors.
 */
import { base64ToBytes, bytesToBase64 } from "@/engine/base64";
import { resolveConfig } from "@/engine/config";
import { fpSize } from "@/engine/fingerprint";
import type { Fingerprint } from "@/engine/types";

const MAGIC = "PDFP";
const VERSION = 1;

type FpMeta = Omit<Fingerprint, "orb"> & { orb: { count: number } };
interface Header {
  band: [number, number] | null;
  entries: Array<{ id: string; fp: FpMeta; off: number; count: number }>;
}

export interface PackOptions {
  /** Drop keypoints outside the engine's content band (default true). */
  pruneToContentBand?: boolean;
}

/** Indices of keypoints kept by compare(): same test as contentIndices() in src/engine/compare.ts. */
function bandIndices(points: DataView, count: number, height: number, top: number, bottom: number): number[] {
  const lo = top * height;
  const hi = bottom * height;
  const idx: number[] = [];
  for (let i = 0; i < count; i++) {
    const y = points.getFloat32(i * 8 + 4, true);
    if (y >= lo && y <= hi) idx.push(i);
  }
  return idx;
}

export function packFingerprints(fps: Record<string, Fingerprint>, opts: PackOptions = {}): Uint8Array {
  const prune = opts.pruneToContentBand ?? true;
  const cfg = resolveConfig();
  const band: Header["band"] = prune ? [cfg.contentTop, cfg.contentBottom] : null;
  const chunks: Uint8Array[] = [];
  const entries: Header["entries"] = [];
  let off = 0;
  for (const [id, fp] of Object.entries(fps)) {
    const kp = base64ToBytes(fp.orb.keypoints);
    const des = base64ToBytes(fp.orb.descriptors);
    // same clamp as decodeOrb()
    const n = Math.min(fp.orb.count, Math.floor(kp.length / 8), Math.floor(des.length / 32));
    const view = new DataView(kp.buffer, kp.byteOffset, kp.byteLength);
    const idx = band ? bandIndices(view, n, fpSize(fp).height, band[0], band[1]) : [...Array(n).keys()];
    const block = new Uint8Array(idx.length * 40);
    idx.forEach((src, i) => {
      block.set(kp.subarray(src * 8, src * 8 + 8), i * 8);
      block.set(des.subarray(src * 32, src * 32 + 32), idx.length * 8 + i * 32);
    });
    const { orb: _orb, ...rest } = fp;
    entries.push({ id, fp: { ...rest, orb: { count: idx.length } }, off, count: idx.length });
    chunks.push(block);
    off += block.length;
  }
  const header = new TextEncoder().encode(JSON.stringify({ band, entries } satisfies Header));
  const headPad = (4 - ((12 + header.length) % 4)) % 4;
  const start = 12 + header.length + headPad;
  const out = new Uint8Array(start + off);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < 4; i++) out[i] = MAGIC.charCodeAt(i);
  dv.setUint32(4, VERSION, true);
  dv.setUint32(8, header.length, true);
  out.set(header, 12);
  let p = start;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}

export function unpackFingerprints(buf: ArrayBuffer | Uint8Array): Record<string, Fingerprint> {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(...bytes.subarray(0, 4));
  if (magic !== MAGIC || dv.getUint32(4, true) !== VERSION) throw new Error("not a ProofDesk fingerprint pack (v1)");
  const hlen = dv.getUint32(8, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + hlen))) as Header;
  if (header.band) {
    const cfg = resolveConfig();
    if (header.band[0] !== cfg.contentTop || header.band[1] !== cfg.contentBottom)
      throw new Error(`fingerprint pack was pruned to content band ${header.band} but the engine uses ${cfg.contentTop},${cfg.contentBottom}; rebuild it`);
  }
  const start = 12 + hlen + ((4 - ((12 + hlen) % 4)) % 4);
  const out: Record<string, Fingerprint> = {};
  for (const e of header.entries) {
    const base = start + e.off;
    if (base + e.count * 40 > bytes.length) throw new Error(`fingerprint pack is truncated (${e.id})`);
    const kp = bytes.subarray(base, base + e.count * 8);
    const des = bytes.subarray(base + e.count * 8, base + e.count * 40);
    out[e.id] = { ...e.fp, orb: { count: e.count, keypoints: bytesToBase64(kp), descriptors: bytesToBase64(des) } };
  }
  return out;
}
