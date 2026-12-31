/**
 * Parity check: the TypeScript second stage (src/engine/difference.ts) vs the reviewer's Python prototype
 * (scripts/difference_check_prototype.py) on the same pairs.
 *   python scripts/difference_check_prototype.py <set> delivered      # writes <set>-delivered.json
 *   npx tsx scripts/parity-stage2.ts <set> <set>-delivered.json
 * Prints per-pair tile counts / differing tiles / level for both, and a summary of level agreement.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_CONFIG as C, differenceLevel, differenceScores, greyForDifference, init } from "../src/engine/index";
import { loadImageFile } from "../src/engine/node";

type PyRow = [string, string, string, number, number[], number[]];
const [set, pyFile] = process.argv.slice(2) as [string, string];
const labels = JSON.parse(readFileSync(join(set, "labels.json"), "utf8")) as { images: Array<{ id: string; file: string }> };
const file = new Map(labels.images.map((l) => [l.id, join(set, l.file)]));
const py = JSON.parse(readFileSync(pyFile, "utf8")) as PyRow[];

const level = (aligned: boolean, body: number[], bar: number[]) =>
  differenceLevel({ aligned, bodyTiles: body.length, bodyDiffer: body.filter((s) => s < C.diffBodyScore).length, barTiles: bar.length, barDiffer: bar.filter((s) => s < C.diffBarScore).length }).verdict;

async function main() {
  await init();
  const greys = new Map<string, ReturnType<typeof greyForDifference>>();
  const grey = async (id: string) => {
    if (!greys.has(id)) greys.set(id, greyForDifference(await loadImageFile(file.get(id)!)));
    return greys.get(id)!;
  };
  let agree = 0;
  let ms = 0;
  const diffs: string[] = [];
  for (const [a, b, t, n, bar, body] of py) {
    const t0 = performance.now();
    const s = differenceScores(await grey(a), await grey(b));
    ms += performance.now() - t0;
    const pyAligned = n >= C.diffMinInliers;
    const pyL = level(pyAligned, pyAligned ? body : [], bar);
    const tsL = level(s.model !== null, s.body.map((x) => x.score), s.bar.map((x) => x.score));
    if (pyL === tsL) agree++;
    const line = `${a}|${b} ${t.padEnd(6)} inl py ${n} ts ${s.inliers} | body py ${body.length}/${body.filter((x) => x < C.diffBodyScore).length} ts ${s.body.length}/${s.body.filter((x) => x.score < C.diffBodyScore).length} | bar py ${bar.length}/${bar.filter((x) => x < C.diffBarScore).length} ts ${s.bar.length}/${s.bar.filter((x) => x.score < C.diffBarScore).length} | ${pyL} vs ${tsL}`;
    if (pyL !== tsL) diffs.push(line);
    if (process.argv.includes("--all")) console.log(line);
  }
  console.log(diffs.join("\n"));
  console.log(`level agreement: ${agree}/${py.length}; TS ${(ms / py.length).toFixed(0)} ms/pair`);
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
