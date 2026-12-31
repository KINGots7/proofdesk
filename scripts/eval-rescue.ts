/**
 * Phase 3C evaluation of the rescue rule (docs/phase3c-pass-marks.md; src/engine/difference.ts, rescueApplies).
 *
 *   npx tsx scripts/eval-rescue.ts --in eval/out/report-stage2-samepost-{level}.json --datasets samepost
 *                                  --before eval/out/report-p3c-before-samepost-{level}.json
 *                                  --after eval/out/report-p3c-after-samepost-{level}.json
 *   npx tsx scripts/eval-rescue.ts --demo        (demo campaign: fingerprints pack + demo.json, no first-stage report)
 *
 * Reads second-stage rows (scripts/eval-stage2.ts output; first stage unchanged). "Before" = the app as shipped before
 * Phase 3C: a stored Phase 1.6 "same-post" level is shown as "needs-a-look" (diffSamePost is off in the app).
 * "After" = before + the rescue rule: every row the first stage did not flag with content inliers c >= rescueMinInliers
 * gets the difference check on the two 585 px grey images at that level; it becomes "needs-a-look" when the rule holds.
 * Both files have the input's shape, so scripts/eval-per-person.ts reads them unchanged.
 *
 * Phase 3D (docs/phase3d-pass-marks.md): --base-rescue 150 makes "before" the app as shipped in Phase 3C (the rescue
 * rule at 150 inliers) and "after" the rule at rescueMinInliers (40). Without it "before" has no rescue (Phase 3C).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { compare, DEFAULT_CONFIG, differenceCheck, greyForDifference, init, rescueApplies, type Fingerprint } from "../src/engine/index";
import { loadImageFile } from "../src/engine/node";
import { unpackFingerprints } from "../src/data/fingerprint-pack";
import { applyLevel, datasetItems, LEVELS, type Level } from "./eval";

type Row = { a: string; b: string; verdict: string; c: number; rescue?: unknown; [k: string]: unknown };
const argv = process.argv.slice(2);
const arg = (k: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };
const t0 = Date.now();
const BASE = arg("base-rescue") !== undefined ? Number(arg("base-rescue")) : undefined;
const MIN = DEFAULT_CONFIG.rescueMinInliers;
const LOW = Math.min(MIN, BASE ?? MIN);
const log = (m: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(5)}s] ${m}`);

async function reports() {
  const IN = arg("in")!;
  const BEFORE = arg("before")!;
  const AFTER = arg("after")!;
  const datasets = (arg("datasets") ?? "synthetic,real").split(",");
  const levels = (arg("levels")?.split(",") ?? [...LEVELS]) as Level[];
  for (const level of levels) {
    const f = IN.replace("{level}", level);
    if (!existsSync(f)) { log(`${f} missing, skipped`); continue; }
    const src = JSON.parse(readFileSync(f, "utf8")) as { datasets: Record<string, { images: unknown[]; levels: Record<string, { rows: Row[] }> }> } & Record<string, unknown>;
    const before = structuredClone(src);
    const after = structuredClone(src);
    for (const ds of datasets) {
      const d = src.datasets[ds];
      if (!d?.levels[level]) { log(`${ds}/${level}: not in ${f}`); continue; }
      const items = new Map(datasetItems(ds).map((i) => [i.id, i]));
      const greys = new Map<string, ReturnType<typeof greyForDifference>>();
      const grey = async (id: string) => {
        let g = greys.get(id);
        if (!g) { g = greyForDifference(await loadImageFile(await applyLevel(items.get(id)!.file, level))); greys.set(id, g); }
        return g;
      };
      const app = (v: string) => (v === "same-post" ? "needs-a-look" : v);
      const rows0 = d.levels[level]!.rows.map((r) => ({ ...r, verdict: app(r.verdict) }));
      const rowsB: Row[] = [];
      const rowsA: Row[] = [];
      let cand = 0, rescued = 0, rescuedB = 0;
      for (const r of rows0) {
        if (r.verdict !== "not-flagged" || r.c < LOW) { rowsA.push(r); rowsB.push(r); continue; }
        const diff = differenceCheck(await grey(r.a), await grey(r.b));
        const m = { aligned: diff.aligned, bodyTiles: diff.body.tiles, bodyDiffer: diff.body.differ };
        const rescue = { aligned: diff.aligned, body: diff.body, bar: diff.bar };
        const okA = r.c >= MIN && rescueApplies(r.c, m, { rescueMinInliers: MIN });
        const okB = BASE !== undefined && r.c >= BASE && rescueApplies(r.c, m, { rescueMinInliers: BASE });
        if (r.c >= MIN) cand++;
        if (okA) rescued++;
        if (okB) rescuedB++;
        rowsA.push({ ...r, verdict: okA ? "needs-a-look" : "not-flagged", rescue: { applied: okA, ...rescue } });
        rowsB.push(BASE === undefined ? r : { ...r, verdict: okB ? "needs-a-look" : "not-flagged", rescue: { applied: okB, ...rescue } });
      }
      before.datasets[ds]!.levels[level]!.rows = rowsB;
      after.datasets[ds]!.levels[level]!.rows = rowsA;
      const res = rowsA.filter((r) => (r.rescue as { applied?: boolean } | undefined)?.applied);
      log(`${ds}/${level}: ${cand} candidates (not flagged, c >= ${MIN}), ${rescued} now Needs a look${BASE !== undefined ? ` (at ${BASE}: ${rescuedB})` : ""}: ${res.map((r) => `${r.a}|${r.b}${r.expectDup ? "*" : ""}`).join(" ")}`);
    }
    before.phase3c = { from: f, side: "before" };
    after.phase3c = { from: f, side: "after", appliedAt: new Date().toISOString() };
    writeFileSync(BEFORE.replace("{level}", level), JSON.stringify(before));
    writeFileSync(AFTER.replace("{level}", level), JSON.stringify(after));
  }
}

/** Demo campaign (100 proofs, files as delivered): every pair, first stage from the fingerprint pack (no OCR). */
async function demo() {
  const fps = unpackFingerprints(new Uint8Array(readFileSync("public/demo/fingerprints.bin"))) as Record<string, Fingerprint>;
  const data = JSON.parse(readFileSync("public/demo/demo.json", "utf8")) as { submissions: Array<{ id: string; submittedAt: string; matches: Array<{ otherId: string; result: { verdict: string } }> }> };
  const labels = JSON.parse(readFileSync("eval/demoset/labels.json", "utf8")) as { images: Array<{ id: string; file: string; kind: string; source: string | null }> };
  const kind = new Map(labels.images.map((i) => [i.id, i]));
  const subs = [...data.submissions].sort((x, y) => x.submittedAt.localeCompare(y.submittedAt));
  const flaggedBefore = new Set(subs.filter((s) => s.matches.length > 0).map((s) => s.id));
  const flaggedAfter = new Set(flaggedBefore);
  const flaggedBase = new Set(flaggedBefore); // with --base-rescue: the Phase 3C app (rule at BASE)
  const rescued: string[] = [];
  const rescuedBase: string[] = [];
  let cand = 0;
  for (let j = 0; j < subs.length; j++) {
    for (let i = 0; i < j; i++) {
      const a = subs[i]!.id, b = subs[j]!.id;
      if (subs[j]!.matches.some((m) => m.otherId === a)) continue; // already flagged (needs-a-look / likely-copy)
      const r = compare(fps[a]!, fps[b]!);
      const c = r.metrics.contentInliers;
      if (r.verdict !== "not-flagged" || c < LOW) continue;
      if (c >= MIN) cand++;
      const g = async (id: string) => greyForDifference(await loadImageFile(`eval/demoset/${kind.get(id)!.file}`));
      const diff = differenceCheck(await g(a), await g(b));
      const m = { aligned: diff.aligned, bodyTiles: diff.body.tiles, bodyDiffer: diff.body.differ };
      if (c >= MIN && rescueApplies(c, m, { rescueMinInliers: MIN })) { rescued.push(`${a}|${b}`); flaggedAfter.add(b); }
      if (BASE !== undefined && c >= BASE && rescueApplies(c, m, { rescueMinInliers: BASE })) { rescuedBase.push(`${a}|${b}`); flaggedBase.add(b); }
    }
  }
  const honest = subs.filter((s) => kind.get(s.id)?.kind === "original").map((s) => s.id);
  const copies = subs.filter((s) => kind.get(s.id)?.kind !== "original").map((s) => s.id);
  const cnt = (set: Set<string>, ids: string[]) => ids.filter((id) => set.has(id)).length;
  const fB = BASE !== undefined ? flaggedBase : flaggedBefore;
  const out = { minInliers: MIN, baseRescue: BASE ?? null, candidates: cand, rescued, rescuedBase, honest: { n: honest.length, before: cnt(fB, honest), after: cnt(flaggedAfter, honest) }, copies: { n: copies.length, before: cnt(fB, copies), after: cnt(flaggedAfter, copies) } };
  writeFileSync(arg("demo-out") ?? "eval/out/p3c-demo.json", JSON.stringify(out, null, 1));
  log(`demo: ${JSON.stringify(out)}`);
}

async function main() {
  await init();
  if (argv.includes("--demo")) await demo();
  else await reports();
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
