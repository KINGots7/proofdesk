/**
 * Phase 3C summary (docs/phase3c-pass-marks.md): honest people flagged (Likely copy or Needs a look) at N = 100,
 * before vs after the rescue rule, per set / split / level (independent-pairs model), the P3C-2 mark, and copies caught.
 *   npx tsx scripts/p3c-summary.ts --before eval/out/per-person-p3c-before.json --after eval/out/per-person-p3c-after.json
 */
import { readFileSync, writeFileSync } from "node:fs";

type Stat = { mean: number };
type Cell = {
  dataset: string; split: string; level: string; honestPairs: number; honestLikely: number; honestLook: number;
  perPerson: Record<string, { independent: { likely: Stat; lookOnly: Stat } }>;
  copyPairs: { n: number; likely: number; look: number }; copyTypes: Record<string, { n: number; likely: number; look: number }>;
};
const argv = process.argv.slice(2);
const arg = (k: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };
const load = (f: string) => (JSON.parse(readFileSync(f, "utf8")) as { cells: Cell[] }).cells;
const before = load(arg("before")!);
const after = load(arg("after")!);
const key = (c: Cell) => `${c.dataset}|${c.split}|${c.level}`;
const B = new Map(before.map((c) => [key(c), c]));
const flagged = (c: Cell, n = "100") => c.perPerson[n]!.independent.likely.mean + c.perPerson[n]!.independent.lookOnly.mean;
const L: string[] = [];
L.push("| Set | Level | honest pairs flagged before -> after | honest people flagged at N=100, before | after | delta (points) | P3C-2 (<= 2) | N=500 before -> after | copies caught (pairs) before -> after |");
L.push("|---|---|---|---|---|---|---|---|---|");
let pass = true;
for (const a of after) {
  const b = B.get(key(a));
  if (!b) continue;
  const fb = flagged(b), fa = flagged(a), d = fa - fb;
  const ok = d <= 2 + 1e-9;
  pass &&= ok;
  const cc = (c: Cell) => c.copyPairs.likely + c.copyPairs.look;
  L.push(`| ${a.dataset}${a.split === "all" ? "" : ` ${a.split}`} | ${a.level} | ${b.honestLikely + b.honestLook} -> ${a.honestLikely + a.honestLook} of ${a.honestPairs} | ${fb.toFixed(2)}% | ${fa.toFixed(2)}% | ${d >= 0 ? "+" : ""}${d.toFixed(2)} | ${ok ? "met" : "**missed**"} | ${(flagged(b, "500") / 5).toFixed(1)}% -> ${(flagged(a, "500") / 5).toFixed(1)}% | ${cc(b)} -> ${cc(a)} of ${a.copyPairs.n} |`);
}
L.push("");
L.push(`P3C-2 over all rows above: **${pass ? "met" : "missed"}**`);
const md = L.join("\n");
console.log(md);
if (arg("md")) writeFileSync(arg("md")!, md + "\n");
