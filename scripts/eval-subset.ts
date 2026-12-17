/**
 * Quick re-check of a subset of the eval against eval/out/report.json, using only the cached fingerprints in
 * eval/out/cache (no image decoding, no full 5,000-pair run). Status-bar clocks come from the cache too; a pair
 * that would need a clock that is not cached is counted as "needsOcr" (none in practice after run 4).
 *
 *   npx tsx scripts/eval-subset.ts [--trimmed] [--real]      (default: both)
 *
 * --trimmed: every synthetic pair involving a border-trimmed image (report.json `trimmed`), all 4 levels.
 * --real:    every pair of the private real sets, all 4 levels (needs eval/out/cache/real-*.json).
 * Prints: false flags removed/added, catches lost/gained, real-set changes. Writes eval/out/subset.json (no image data).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compare, init, type Fingerprint } from "../src/engine/index";

const OUT = "eval/out";
const LEVELS = ["delivered", "whatsapp", "telegram", "double"] as const;
type Row = { a: string; b: string; kind: string; expectDup: boolean; outcome: string; flags: string[]; h: number; c: number; s: number };
type Report = { datasets: Record<string, { levels: Record<string, { rows: Row[]; trimmed?: string[] }> }> };

const argv = process.argv.slice(2);
const doTrimmed = argv.includes("--trimmed") || !argv.includes("--real");
const doReal = argv.includes("--real") || !argv.includes("--trimmed");

const report = JSON.parse(readFileSync(join(OUT, "report.json"), "utf8")) as Report;

type Change = { ds: string; level: string; pair: string; kind: string; expectDup: boolean; before: string; after: string; flagsBefore: string[]; flagsAfter: string[]; h: number; c: number; s: number };
const summary = { pairs: 0, falseFlagsRemoved: 0, falseFlagsAdded: 0, catchesLost: 0, catchesGained: 0, realChanges: 0, needsOcr: 0, changes: [] as Change[] };

function run(ds: string, filter: (r: Row, trimmed: Set<string>) => boolean) {
  for (const level of LEVELS) {
    const lv = report.datasets[ds]?.levels[level];
    const cachePath = join(OUT, "cache", `${ds}-${level}.json`);
    if (!lv || !existsSync(cachePath)) {
      console.log(`${ds}/${level}: skipped (no report rows or no cache)`);
      continue;
    }
    const cache = JSON.parse(readFileSync(cachePath, "utf8")) as { entries: Record<string, { fp: Fingerprint }> };
    const trimmed = new Set(lv.trimmed ?? []);
    const rows = lv.rows.filter((r) => filter(r, trimmed));
    let n = 0;
    for (const row of rows) {
      const fa = cache.entries[row.a]?.fp;
      const fb = cache.entries[row.b]?.fp;
      if (!fa || !fb) throw new Error(`${ds}/${level}: no cached fingerprint for ${row.a} or ${row.b}`);
      const r = compare(fa, fb);
      if (r.needsClock) summary.needsOcr++;
      n++;
      const was = row.outcome !== "not-duplicate";
      const now = r.outcome !== "not-duplicate";
      if (was === now && row.outcome === r.outcome && row.flags.join() === r.flags.join()) continue;
      const ch: Change = { ds, level, pair: `${row.a}|${row.b}`, kind: row.kind, expectDup: row.expectDup, before: row.outcome, after: r.outcome, flagsBefore: row.flags, flagsAfter: r.flags, h: r.metrics.hashDistance, c: r.metrics.contentInliers, s: r.metrics.stripSpread };
      summary.changes.push(ch);
      if (ds === "real") summary.realChanges++;
      if (was !== now) {
        if (row.expectDup) now ? summary.catchesGained++ : summary.catchesLost++;
        else now ? summary.falseFlagsAdded++ : summary.falseFlagsRemoved++;
      }
    }
    summary.pairs += n;
    console.log(`${ds}/${level}: ${n} pairs re-checked`);
  }
}

await init();
if (doTrimmed) run("synthetic", (r, t) => t.has(r.a) || t.has(r.b));
if (doReal) run("real", () => true);

for (const c of summary.changes)
  console.log(`  ${c.ds}/${c.level} ${c.pair} (${c.kind}${c.expectDup ? ", copy" : ""}): ${c.before} [${c.flagsBefore.join(",")}] -> ${c.after} [${c.flagsAfter.join(",")}]  h=${c.h} c=${c.c} s=${c.s}`);
const { changes: _c, ...counts } = summary;
console.log(JSON.stringify(counts, null, 2));
writeFileSync(join(OUT, "subset.json"), JSON.stringify(summary, null, 2));
