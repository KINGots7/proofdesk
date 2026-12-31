/**
 * Phase 1.5 evaluation of the second stage (difference check, src/engine/difference.ts).
 *
 *   npx tsx scripts/eval-stage2.ts --report <first-stage report.json> --datasets synthetic,real --levels delivered,whatsapp
 *                                  --out eval/out/report-stage2-{level}.json
 *
 * Phase 1.6: with --phase16 the level comes from the Phase 1.6 rule, so it can also be "same-post" (Same post,
 * different screenshot: not flagged). The Phase 1.6 same-post run (samepost3) used it; the app ships with it off. scripts/apply-phase16.ts re-applies the rule to rows written before Phase 1.6.
 * Reads the per-pair rows written by scripts/eval.ts (first stage, unchanged since Phase 1: its rows carry the first
 * stage's verdict, OCR included). For every row the first stage flagged (verdict != "not-flagged") it runs the second
 * stage on the 585 px greyscale images of the two proofs at that compression level and replaces the verdict with the
 * second stage's level; `verdict1` keeps the first stage's level and `diff` the measured tile counts. Rows the first
 * stage did not flag are copied unchanged (the second stage never flags or clears a pair).
 * The output has the same shape as the input report, so scripts/eval-per-person.ts reads it unchanged.
 * `{level}` in --report / --out is replaced by each level (one file per level).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { DEFAULT_CONFIG, differenceCheck, greyForDifference, init, type GreyImage } from "../src/engine/index";
import { loadImageFile } from "../src/engine/node";
import { applyLevel, datasetItems, LEVELS, type Level } from "./eval";

const argv = process.argv.slice(2);
const arg = (k: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };
const REPORT = arg("report") ?? "eval/out/report.json";
const OUT = arg("out") ?? "eval/out/report-stage2-{level}.json";
const datasets = (arg("datasets") ?? "synthetic,real").split(",");
/** Phase 1.6 rule ("same-post" level). The app ships with it off (fallback); the Phase 1.6 eval ran with it on. */
const phase16 = argv.includes("--phase16");
const levels = (arg("levels")?.split(",") ?? [...LEVELS]) as Level[];

type Row = { a: string; b: string; verdict?: string; verdict1?: string; diff?: unknown; [k: string]: unknown };
const t0 = Date.now();
const log = (m: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(5)}s] ${m}`);

async function main() {
  await init();
  for (const level of levels) {
    const src = JSON.parse(readFileSync(REPORT.replace("{level}", level), "utf8")) as { generatedAt: string; datasets: Record<string, { images: unknown[]; levels: Record<string, { rows: Row[] }> }> };
    const out: Record<string, unknown> = {
      generatedAt: new Date().toISOString(),
      stage1Report: { file: REPORT.replace("{level}", level), generatedAt: src.generatedAt },
      stage2Config: Object.fromEntries(Object.entries(DEFAULT_CONFIG).filter(([k]) => k.startsWith("diff"))),
      datasets: {},
    };
    for (const ds of datasets) {
      const d = src.datasets[ds];
      if (!d?.levels[level]) { log(`${ds}/${level}: not in the first-stage report, skipped`); continue; }
      const items = new Map(datasetItems(ds).map((i) => [i.id, i]));
      const greys = new Map<string, GreyImage>();
      const grey = async (id: string) => {
        let g = greys.get(id);
        if (!g) {
          const it = items.get(id);
          if (!it) throw new Error(`${ds}: no image for ${id}`);
          g = greyForDifference(await loadImageFile(await applyLevel(it.file, level)));
          greys.set(id, g);
        }
        return g;
      };
      const rows = d.levels[level]!.rows;
      const flagged = rows.filter((r) => r.verdict && r.verdict !== "not-flagged");
      let k = 0;
      const t = Date.now();
      const outRows: Row[] = [];
      for (const r of rows) {
        if (!r.verdict || r.verdict === "not-flagged") { outRows.push(r); continue; }
        const diff = differenceCheck(await grey(r.a), await grey(r.b), phase16 ? { diffSamePost: true } : undefined);
        outRows.push({ ...r, verdict1: r.verdict, verdict: diff.verdict, diff: { reason: diff.reason, inliers: diff.inliers, body: diff.body, bar: diff.bar, overlap: diff.overlap } });
        if (++k % 250 === 0) log(`${ds}/${level}: ${k}/${flagged.length} flagged pairs (${((Date.now() - t) / k).toFixed(0)} ms/pair)`);
      }
      const n = (v: string) => outRows.filter((r) => r.verdict === v).length;
      log(`${ds}/${level}: ${flagged.length} flagged pairs checked in ${((Date.now() - t) / 1000).toFixed(0)} s; now ${n("likely-copy")} Likely copy, ${n("needs-a-look")} Needs a look, ${n("same-post")} Same post`);
      (out.datasets as Record<string, unknown>)[ds] = { images: d.images, levels: { [level]: { rows: outRows } } };
    }
    const f = OUT.replace("{level}", level);
    writeFileSync(f, JSON.stringify(out));
    log(`wrote ${f}`);
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
