/**
 * Check that the demo fingerprint pack gives exactly the same comparison results as the original JSON.
 *   npx tsx scripts/verify-demo-pack.ts <old.json> [pack.bin] [--uploads N]
 * 1) every pair of demo fingerprints: compare(old) deep-equals compare(pack) (no clock OCR; the clock fields are
 *    copied unchanged, so the OCR step sees the same input);
 * 2) "new uploads": N synthetic images (plus a re-encoded + cropped variant of each, made in memory) are
 *    fingerprinted and compared against every demo fingerprint, old vs pack, in both directions.
 */
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import sharp from "sharp";
import { compare, fingerprint, init, type Fingerprint, type ImageDataLike } from "../src/engine/index";
import { unpackFingerprints } from "../src/data/fingerprint-pack";

const args = process.argv.slice(2);
const oldPath = args[0];
const packPath = args[1] && !args[1].startsWith("--") ? args[1] : "public/demo/fingerprints.bin";
const nUploads = Number(args[args.indexOf("--uploads") + 1] ?? 0) || (args.includes("--uploads") ? 0 : 6);
if (!oldPath) { console.error("usage: tsx scripts/verify-demo-pack.ts <old.json> [pack.bin] [--uploads N]"); process.exit(1); }

async function load(buf: Buffer): Promise<ImageDataLike> {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8Array(data.buffer, data.byteOffset, data.length) };
}

async function main() {
  await init();
  const oldFps = JSON.parse(readFileSync(oldPath!, "utf8")) as Record<string, Fingerprint>;
  const newFps = unpackFingerprints(readFileSync(packPath));
  const ids = Object.keys(oldFps);
  if (!isDeepStrictEqual(ids.sort(), Object.keys(newFps).sort())) throw new Error("id sets differ");
  let same = 0, diff = 0, flagged = 0;
  const check = (label: string, a: Fingerprint, b: Fingerprint, a2: Fingerprint, b2: Fingerprint) => {
    const r1 = compare(a, b);
    const r2 = compare(a2, b2);
    if (isDeepStrictEqual(r1, r2)) same++;
    else { diff++; console.log(`  DIFFERENT ${label}: ${r1.outcome}/${r1.metrics.contentInliers} vs ${r2.outcome}/${r2.metrics.contentInliers}`); }
    if (r1.isDuplicate) flagged++;
  };
  const t0 = Date.now();
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++) check(`${ids[i]} vs ${ids[j]}`, oldFps[ids[i]!]!, oldFps[ids[j]!]!, newFps[ids[i]!]!, newFps[ids[j]!]!);
  console.log(`demo pairs: ${same + diff} compared, ${same} identical, ${diff} different, ${flagged} flagged (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  const pairSame = same, pairDiff = diff;
  same = diff = flagged = 0;
  const labels = JSON.parse(readFileSync("eval/synthetic/labels.json", "utf8")) as { images: Array<{ id: string; file: string }> };
  const step = Math.max(1, Math.floor(labels.images.length / Math.max(1, nUploads)));
  const picks = labels.images.filter((_, i) => i % step === 0).slice(0, nUploads);
  for (const l of picks) {
    const raw = readFileSync(join("eval/synthetic", l.file));
    const meta = await sharp(raw).metadata();
    const variant = await sharp(raw).extract({ left: 0, top: 40, width: meta.width!, height: meta.height! - 80 }).jpeg({ quality: 70 }).toBuffer();
    for (const [name, buf] of [[l.id, raw], [`${l.id}~recrop`, variant]] as const) {
      const up = fingerprint(await load(buf));
      for (const id of ids) {
        check(`demo ${id} vs upload ${name}`, oldFps[id]!, up, newFps[id]!, up);
        check(`upload ${name} vs demo ${id}`, up, oldFps[id]!, up, newFps[id]!);
      }
    }
  }
  console.log(`new uploads: ${picks.length * 2} images x ${ids.length} demo fingerprints x 2 directions = ${same + diff} compared, ${same} identical, ${diff} different, ${flagged} flagged`);
  if (pairDiff || diff) process.exit(2);
  void pairSame;
}
main().catch((e) => { console.error(e); process.exit(1); });
