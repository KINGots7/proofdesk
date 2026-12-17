/**
 * Check public/demo/demo.json against eval/synthetic/labels.json and the shipping engine.
 *   npx tsx scripts/check-demo.ts
 * For every flagged match: is it a true copy (same original per labels) or an honest pair, and does re-running
 * the engine now (compare + lazy clock OCR veto + trimmed-hash rule) give the same decision?
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compare, compareFingerprintsWithClock, init, type Fingerprint } from "../src/engine/index";
import { TesseractClockReader } from "../src/engine/clock-tesseract";
import { loadImageFile } from "../src/engine/node";
import { DEFAULT_CONFIG } from "../src/engine/config";
import type { Submission } from "../src/data/types";
import { unpackFingerprints } from "../src/data/fingerprint-pack";

const labels = JSON.parse(readFileSync("eval/synthetic/labels.json", "utf8")) as { images: Array<{ id: string; file: string; source: string | null }> };
const byId = new Map(labels.images.map((l) => [l.id, l]));
const root = (id: string) => byId.get(id)?.source ?? id;
const demo = JSON.parse(readFileSync("public/demo/demo.json", "utf8")) as { submissions: Submission[] };
const fps: Record<string, Fingerprint> = unpackFingerprints(readFileSync("public/demo/fingerprints.bin"));

async function main() {
  await init();
  const reader = new TesseractClockReader({ cachePath: "eval/out/tesseract" });
  const flaggedSubs = demo.submissions.filter((s) => s.status === "flagged");
  let pairTrue = 0, pairHonest = 0, itemTrue = 0, itemHonest = 0, agree = 0, disagree = 0, ocrRuns = 0, vetoed = 0;
  for (const s of flaggedSubs) {
    let anyTrue = false;
    for (const m of s.matches) {
      const isCopy = root(m.otherId) === root(s.id);
      if (isCopy) pairTrue++; else { pairHonest++; console.log(`  honest pair flagged: ${m.otherId} vs ${s.id} flags=${m.result.flags}`); }
      anyTrue ||= isCopy;
      let r = compare(fps[m.otherId]!, fps[s.id]!);
      if (r.needsClock) {
        ocrRuns++;
        r = await compareFingerprintsWithClock(fps[m.otherId]!, fps[s.id]!, {
          a: await loadImageFile(join("eval/synthetic", byId.get(m.otherId)!.file)),
          b: await loadImageFile(join("eval/synthetic", byId.get(s.id)!.file)),
        }, { clockReader: reader });
      }
      if (r.isDuplicate === m.result.isDuplicate && String(r.flags) === String(m.result.flags)) agree++;
      else { disagree++; console.log(`  MISMATCH ${m.otherId} vs ${s.id}: stored ${m.result.flags} now ${r.flags}`); }
    }
    if (anyTrue) itemTrue++; else itemHonest++;
  }
  // every pair whose clocks were read and vetoed is not flagged; count them across all submissions for the record
  for (const s of demo.submissions) for (const m of s.matches) if ((m.result as { vetoed?: unknown[] }).vetoed?.length) vetoed++;
  await reader.terminate();
  const trimmed = Object.values(fps).filter((f) => (f as { trim?: unknown }).trim).length;
  console.log(`config: hashSame=${DEFAULT_CONFIG.hashSame} trimmedHashMinInliers=${DEFAULT_CONFIG.trimmedHashMinInliers} minStripSpread=${DEFAULT_CONFIG.minStripSpread}`);
  console.log(`fingerprints with a border trim: ${trimmed}/${Object.keys(fps).length}`);
  console.log(`flagged items: ${flaggedSubs.length} (true copies ${itemTrue}, honest-only ${itemHonest})`);
  console.log(`flagged pairs: ${pairTrue + pairHonest} (true copies ${pairTrue}, honest ${pairHonest})`);
  console.log(`re-run with engine: ${agree} agree, ${disagree} differ; ${ocrRuns} pairs needed clock OCR; stored matches with veto info: ${vetoed}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
