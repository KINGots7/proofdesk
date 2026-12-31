/**
 * Phase 1.6: re-apply the second-stage rule (src/engine/difference.ts, differenceLevel) to second-stage rows written
 * before Phase 1.6 (scripts/eval-stage2.ts output). The rule only uses the stored tile counts (aligned, body tiles /
 * differing, status-bar tiles / differing), which Phase 1.6 does not change, so the result is the same as rerunning
 * the difference check on the images (checked by scripts/apply-phase16.ts --verify on a sample of pairs).
 *
 *   npx tsx scripts/apply-phase16.ts --in eval/out/report-stage2-{level}.json --out eval/out/report-stage16-{level}.json
 *                                    [--verify 40 --datasets synthetic]
 *
 * Rows the first stage did not flag are copied unchanged. For flagged rows `verdict15` keeps the Phase 1.5 level and
 * `verdict` becomes the Phase 1.6 level ("likely-copy", "needs-a-look" or "same-post").
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { differenceCheck, differenceLevel, greyForDifference, init } from "../src/engine/index";
import { loadImageFile } from "../src/engine/node";
import { applyLevel, datasetItems, LEVELS, type Level } from "./eval";

type Diff = { reason: string; inliers: number; body: { tiles: number; differ: number }; bar: { tiles: number; differ: number } };
type Row = { a: string; b: string; verdict: string; verdict1?: string; verdict15?: string; diff?: Diff; [k: string]: unknown };

/** Phase 1.6 level of a stored second-stage row (rows without `diff` were not flagged by the first stage). */
export function phase16Verdict(r: Row): string {
  if (!r.verdict1 || r.verdict1 === "not-flagged" || !r.diff) return r.verdict;
  const d = r.diff;
  return differenceLevel({ aligned: d.reason !== "not-aligned", bodyTiles: d.body.tiles, bodyDiffer: d.body.differ, barTiles: d.bar.tiles, barDiffer: d.bar.differ }, { diffSamePost: true }).verdict;
}

async function main() {
  const argv = process.argv.slice(2);
  const arg = (k: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };
  const IN = arg("in") ?? "eval/out/report-stage2-{level}.json";
  const OUT = arg("out") ?? "eval/out/report-stage16-{level}.json";
  const verifyN = Number(arg("verify") ?? 0);
  const verifyDs = (arg("datasets") ?? "synthetic").split(",");
  if (verifyN) await init();
  for (const level of LEVELS as readonly Level[]) {
    const f = IN.replace("{level}", level);
    if (!existsSync(f)) { console.warn(`${f} missing, skipped`); continue; }
    const src = JSON.parse(readFileSync(f, "utf8")) as { datasets: Record<string, { images: unknown[]; levels: Record<string, { rows: Row[] }> }> } & Record<string, unknown>;
    for (const [ds, d] of Object.entries(src.datasets)) {
      const rows = d.levels[level]!.rows;
      const out = rows.map((r) => (r.verdict1 && r.verdict1 !== "not-flagged" ? { ...r, verdict15: r.verdict, verdict: phase16Verdict(r) } : r));
      d.levels[level]!.rows = out;
      const n = (v: string) => out.filter((r) => r.verdict === v).length;
      console.log(`${ds}/${level}: ${n("likely-copy")} Likely copy, ${n("needs-a-look")} Needs a look, ${n("same-post")} Same post, ${n("not-flagged")} not flagged`);
      if (verifyN && verifyDs.includes(ds)) {
        const items = new Map(datasetItems(ds).map((i) => [i.id, i]));
        const flagged = out.filter((r) => r.diff);
        const step = Math.max(1, Math.floor(flagged.length / verifyN));
        let same = 0, k = 0;
        for (let i = 0; i < flagged.length && k < verifyN; i += step, k++) {
          const r = flagged[i]!;
          const g = async (id: string) => greyForDifference(await loadImageFile(await applyLevel(items.get(id)!.file, level)));
          const fresh = differenceCheck(await g(r.a), await g(r.b), { diffSamePost: true });
          if (fresh.verdict === r.verdict && fresh.body.differ === r.diff!.body.differ && fresh.bar.differ === r.diff!.bar.differ) same++;
          else console.log(`  verify mismatch ${r.a}|${r.b}: stored ${r.verdict} ${JSON.stringify(r.diff)} fresh ${fresh.verdict} ${JSON.stringify({ body: fresh.body, bar: fresh.bar })}`);
        }
        console.log(`  verify ${ds}/${level}: ${same}/${k} rerun pairs identical to the re-applied rule`);
      }
    }
    src.phase16 = { from: f, appliedAt: new Date().toISOString() };
    writeFileSync(OUT.replace("{level}", level), JSON.stringify(src));
  }
}
if (process.argv[1]?.endsWith("apply-phase16.ts")) main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
