/**
 * Phase 1 per-person false flags and copier catch, exactly as pre-registered in docs/phase1-pass-marks.md (section 3).
 *   npx tsx scripts/eval-per-person.ts [--report eval/out/report.json] [--samepost eval/out/report-samepost-{level}.json]
 *                                      [--samepost2 eval/out/report-stage2-samepost2-{level}.json]   (Phase 1.5)
 *                                      [--trials 10000] [--out eval/out/per-person.json] [--md eval/out/per-person.md]
 *
 * Reads the per-pair rows written by scripts/eval.ts (it does not run the engine). For every dataset (synthetic, real,
 * samepost), split (tuning, heldout; samepost = test only, one split "all") and compression level:
 *
 * Honest people = originals (kind "original"); honest pairs = original vs original rows of that dataset / split / level.
 *
 * Primary model (independent pairs): a campaign of N people in submit order; person k is compared with the k - 1
 * earlier people, each comparison taking the verdict of an honest pair drawn uniformly with replacement. A uniform draw
 * with replacement from the rows is a categorical draw with the empirical rates pL ("likely-copy") and pN
 * ("needs-a-look"), so for m = k - 1 draws the outcome of person k is sampled exactly from
 *   P(no Likely, no Needs a look)  = (1 - pL - pN)^m
 *   P(Likely, no Needs a look)     = (1 - pN)^m - (1 - pL - pN)^m
 *   P(Needs a look, no Likely)     = (1 - pL)^m - (1 - pL - pN)^m
 *   P(both)                        = 1 - (1 - pL)^m - (1 - pN)^m + (1 - pL - pN)^m
 * which is the same distribution as drawing the m rows one by one (just faster at N = 500).
 * Person k counts as "Likely copy" if any comparison is Likely copy, as "Needs a look" if any is Needs a look and none
 * is Likely copy; "any Needs a look" is reported too.
 *
 * Secondary model (image draw): each person draws an original image uniformly with replacement; a pair of people uses
 * the real pair row of their two images; when both drew the same image the comparison is replaced by a uniformly drawn
 * honest pair row. For the same-post set every campaign is one post (drawn uniformly per campaign) and people draw
 * originals of that post (the set only has within-post rows).
 *
 * Trials: 10,000 campaigns per (dataset, split, level, N), mulberry32 seed 20261230. Reported: mean, 5th-95th
 * percentile, min-max, as counts and % of N. When no honest pair of a kind is flagged, the rule-of-three 95% upper
 * bound on the pair rate (3 / pairs) and the per-person rate it would imply at N = 100 / 500 are reported.
 *
 * Copiers (per person): every copy image is one copier who submits after the person they copied; caught at the
 * strongest verdict among their comparisons with the copied original and with any earlier copy of the same original
 * (copyA before copyB, as in the eval pair order).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { splitOf, type Split } from "./split";

/** Phase 1.6 adds "same-post" (Same post, different screenshot): NOT a flag, so it counts as not caught / not flagged. */
type Verdict = "likely-copy" | "needs-a-look" | "same-post" | "not-flagged";
interface Row { a: string; b: string; kind: string; sub: string; expectDup: boolean; verdict: Verdict }
interface Img { id: string; kind: "original" | "copyA" | "copyB"; src: string; group: string; transform: string | null }
interface Dataset { images: Img[]; levels: Record<string, { rows: Row[] }> }

const LEVELS = ["delivered", "whatsapp", "telegram", "double"] as const;
const SEED = 20261230;
const NS = [100, 500] as const;
const argv = process.argv.slice(2);
const arg = (k: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };
const TRIALS = Number(arg("trials") ?? 10000);
const REPORT = arg("report") ?? "eval/out/report.json";
const SAMEPOST = arg("samepost") ?? "eval/out/report-samepost-{level}.json";
/** Phase 1.5 fresh same-post test set (optional): per-level reports with dataset "samepost2". */
const SAMEPOST2 = arg("samepost2");
/** Phase 1.6 new same-post test set (optional): per-level reports with dataset "samepost3". */
const SAMEPOST3 = arg("samepost3");
/** Phase 3C crop test set (optional): per-level reports with dataset "samepost4". */
const SAMEPOST4 = arg("samepost4");
/** Phase 3D gated crop set (optional): per-level reports with dataset "samepost5". */
const SAMEPOST5 = arg("samepost5");
const OUT = arg("out") ?? "eval/out/per-person.json";
const MD = arg("md") ?? "eval/out/per-person.md";

export function mulberry32(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Outcome of m independent comparisons with rates pL / pN: 0 none, 1 Likely only, 2 Needs a look only, 3 both. */
export function personOutcome(m: number, pL: number, pN: number, u: number): 0 | 1 | 2 | 3 {
  if (m <= 0) return 0;
  const q0 = Math.pow(Math.max(0, 1 - pL - pN), m);
  const noN = Math.pow(1 - pN, m);
  const noL = Math.pow(1 - pL, m);
  const pLonly = noN - q0;
  const pNonly = noL - q0;
  if (u < q0) return 0;
  if (u < q0 + pLonly) return 1;
  if (u < q0 + pLonly + pNonly) return 2;
  return 3;
}

interface Stat { mean: number; p5: number; p95: number; min: number; max: number }
function stat(xs: number[]): Stat {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]!;
  return { mean: s.reduce((a, b) => a + b, 0) / s.length, p5: q(0.05), p95: q(0.95), min: s[0]!, max: s[s.length - 1]! };
}
interface PersonStats { likely: Stat; lookOnly: Stat; anyLook: Stat }

/** Primary model: independent honest pair draws. */
export function simulateIndependent(pL: number, pN: number, n: number, trials: number, rand: () => number): PersonStats {
  const L: number[] = [], N: number[] = [], A: number[] = [];
  for (let t = 0; t < trials; t++) {
    let l = 0, look = 0, any = 0;
    for (let k = 2; k <= n; k++) {
      const o = personOutcome(k - 1, pL, pN, rand());
      if (o === 1 || o === 3) l++;
      if (o === 2) look++;
      if (o === 2 || o === 3) any++;
    }
    L.push(l); N.push(look); A.push(any);
  }
  return { likely: stat(L), lookOnly: stat(N), anyLook: stat(A) };
}

/** Secondary model: people draw images; real pair rows between different images, honest-row draws for the same image. */
function simulateImageDraw(groups: string[][], verdictOfPair: (a: string, b: string) => Verdict | undefined, pL: number, pN: number, n: number, trials: number, rand: () => number): PersonStats {
  const L: number[] = [], N: number[] = [], A: number[] = [];
  for (let t = 0; t < trials; t++) {
    const pool = groups[Math.floor(rand() * groups.length)]!;
    const count = new Map<string, number>();
    let l = 0, look = 0, any = 0;
    for (let k = 1; k <= n; k++) {
      const me = pool[Math.floor(rand() * pool.length)]!;
      let hasL = false, hasN = false;
      for (const [img, c] of count) {
        if (img === me) {
          const o = personOutcome(c, pL, pN, rand());
          if (o === 1 || o === 3) hasL = true;
          if (o === 2 || o === 3) hasN = true;
        } else {
          const v = verdictOfPair(img, me);
          if (v === "likely-copy") hasL = true;
          else if (v === "needs-a-look") hasN = true;
        }
      }
      count.set(me, (count.get(me) ?? 0) + 1);
      if (hasL) l++;
      else if (hasN) look++;
      if (hasN) any++;
    }
    L.push(l); N.push(look); A.push(any);
  }
  return { likely: stat(L), lookOnly: stat(N), anyLook: stat(A) };
}

/** Expected fraction of the N people with at least one positive comparison, for a pair rate p (independent model). */
export function impliedPersonRate(p: number, n: number): number {
  let s = 0;
  for (let k = 2; k <= n; k++) s += 1 - Math.pow(1 - p, k - 1);
  return s / n;
}

interface Cell {
  dataset: string; split: Split | "all"; level: string;
  originals: number; honestPairs: number; honestLikely: number; honestLook: number;
  /** Phase 1.6: honest pairs "Same post, different screenshot" (not flagged). */
  honestSame: number;
  ruleOfThree?: { pairRateBound: number; personRateAt: Record<number, number> };
  ruleOfThreeLook?: { pairRateBound: number; personRateAt: Record<number, number> };
  perPerson: Record<number, { independent: PersonStats; imageDraw: PersonStats }>;
  copyPairs: { n: number; likely: number; look: number; same: number; missed: string[] };
  /** Phase 1.6: copy pairs by type (file edit / re-render / clock-only edit): Likely, Needs a look, Same post, not flagged by stage 1. */
  copyTypes: Record<string, { n: number; likely: number; look: number; same: string[]; notFlagged: string[] }>;
  siblingPairs: { n: number; likely: number; look: number };
  copiers: { n: number; likely: number; look: number; missed: string[] };
  /** same-post set only: re-rendered copies with only the status-bar clock edited (ids ending _c). */
  clockEdited?: { n: number; likely: number; look: number; missed: string[] };
}

const RANK: Record<Verdict, number> = { "likely-copy": 3, "needs-a-look": 2, "same-post": 1, "not-flagged": 0 };
/** Copy type of a copy image: "file edit" (copyA), "clock-only edit" (re-rendered, only the clock changed: ids *_c), "re-render" (other copyB). */
export const copyType = (img: { id: string; kind: string }) => (img.kind === "copyA" ? "file edit" : img.id.endsWith("_c") ? "clock-only edit" : "re-render");
const caught = (v: Verdict | undefined) => v === "likely-copy" || v === "needs-a-look";

function analyse(dataset: string, split: Split | "all", level: string, images: Img[], rows: Row[], rand: () => number): Cell {
  const inSplit = (id: string) => split === "all" || splitOf(dataset, id) === split;
  const imgs = images.filter((i) => inSplit(i.id));
  const kind = new Map(images.map((i) => [i.id, i]));
  const rs = rows.filter((r) => inSplit(r.a) && inSplit(r.b));
  const honest = rs.filter((r) => kind.get(r.a)?.kind === "original" && kind.get(r.b)?.kind === "original");
  const honestLikely = honest.filter((r) => r.verdict === "likely-copy").length;
  const honestLook = honest.filter((r) => r.verdict === "needs-a-look").length;
  const honestSame = honest.filter((r) => r.verdict === "same-post").length;
  const pL = honest.length ? honestLikely / honest.length : 0;
  const pN = honest.length ? honestLook / honest.length : 0;
  const pairV = new Map<string, Verdict>();
  for (const r of honest) { pairV.set(`${r.a}|${r.b}`, r.verdict); pairV.set(`${r.b}|${r.a}`, r.verdict); }
  const originals = imgs.filter((i) => i.kind === "original");
  // same-post set: one post per campaign; otherwise all originals of the split
  const groups = dataset.startsWith("samepost") ? [...new Set(originals.map((o) => o.group))].map((g) => originals.filter((o) => o.group === g).map((o) => o.id)) : [originals.map((o) => o.id)];
  const perPerson: Cell["perPerson"] = {};
  for (const n of NS)
    perPerson[n] = {
      independent: simulateIndependent(pL, pN, n, TRIALS, rand),
      imageDraw: simulateImageDraw(groups, (a, b) => pairV.get(`${a}|${b}`), pL, pN, n, TRIALS, rand),
    };
  const r3 = (cnt: number) => (cnt === 0 && honest.length ? { pairRateBound: 3 / honest.length, personRateAt: Object.fromEntries(NS.map((n) => [n, impliedPersonRate(3 / honest.length, n)])) } : undefined);

  const copyRows = rs.filter((r) => r.kind === "copyA" || r.kind === "copyB");
  const sib = rs.filter((r) => r.kind === "sibling");
  // copiers: strongest verdict vs own original and vs an earlier copy of the same original (copyA before copyB)
  const copies = imgs.filter((i) => i.kind !== "original");
  const best = new Map<string, Verdict>();
  for (const c of copies) best.set(c.id, "not-flagged");
  const bump = (id: string, v: Verdict) => { if (best.has(id) && RANK[v] > RANK[best.get(id)!]) best.set(id, v); };
  for (const r of copyRows) bump(kind.get(r.a)!.kind === "original" ? r.b : r.a, r.verdict);
  // eval pair order: image A is the earlier one (copyA before copyB), so the later copier of a sibling pair is B
  for (const r of sib) bump(r.b, r.verdict);
  const tally = (ids: string[]) => ({
    n: ids.length,
    likely: ids.filter((i) => best.get(i) === "likely-copy").length,
    look: ids.filter((i) => best.get(i) === "needs-a-look").length,
    missed: ids.filter((i) => !caught(best.get(i))),
  });
  const copyTypes: Cell["copyTypes"] = {};
  for (const r of copyRows) {
    const copy = kind.get(r.a)!.kind === "original" ? kind.get(r.b)! : kind.get(r.a)!;
    const t = (copyTypes[copyType(copy)] ??= { n: 0, likely: 0, look: 0, same: [], notFlagged: [] });
    t.n++;
    if (r.verdict === "likely-copy") t.likely++;
    else if (r.verdict === "needs-a-look") t.look++;
    else if (r.verdict === "same-post") t.same.push(copy.id);
    else t.notFlagged.push(copy.id);
  }
  const cell: Cell = {
    dataset, split, level,
    originals: originals.length, honestPairs: honest.length, honestLikely, honestLook, honestSame, copyTypes,
    ruleOfThree: r3(honestLikely), ruleOfThreeLook: r3(honestLook),
    perPerson,
    copyPairs: { n: copyRows.length, likely: copyRows.filter((r) => r.verdict === "likely-copy").length, look: copyRows.filter((r) => r.verdict === "needs-a-look").length,
      same: copyRows.filter((r) => r.verdict === "same-post").length,
      missed: copyRows.filter((r) => !caught(r.verdict)).map((r) => `${r.a}|${r.b}${r.verdict === "same-post" ? " (same post)" : ""}`) },
    siblingPairs: { n: sib.length, likely: sib.filter((r) => r.verdict === "likely-copy").length, look: sib.filter((r) => r.verdict === "needs-a-look").length },
    copiers: tally(copies.map((c) => c.id)),
  };
  if (dataset.startsWith("samepost")) cell.clockEdited = tally(copies.filter((c) => c.id.endsWith("_c")).map((c) => c.id));
  return cell;
}

function mergeLevels(pattern: string): { generatedAt: string; datasets: Record<string, Dataset> } {
  const out: { generatedAt: string; datasets: Record<string, Dataset> } = { generatedAt: "", datasets: {} };
  for (const level of LEVELS) {
    const f = pattern.replace("{level}", level);
    if (!existsSync(f)) { console.warn(`${f} missing`); continue; }
    const r = JSON.parse(readFileSync(f, "utf8")) as { generatedAt: string; datasets: Record<string, Dataset> };
    out.generatedAt ||= r.generatedAt;
    for (const [ds, d] of Object.entries(r.datasets)) {
      out.datasets[ds] ??= { images: d.images, levels: {} };
      Object.assign(out.datasets[ds]!.levels, d.levels);
    }
  }
  return out;
}

function main() {
  const rand = mulberry32(SEED);
  const cells: Cell[] = [];
  // `{level}` in --report: one file per level (e.g. scripts/eval-stage2.ts output), merged here
  const rep = REPORT.includes("{level}") ? mergeLevels(REPORT) : (JSON.parse(readFileSync(REPORT, "utf8")) as { generatedAt: string; datasets: Record<string, Dataset> });
  for (const ds of ["synthetic", "real"] as const) {
    const d = rep.datasets[ds];
    if (!d) { console.warn(`${ds}: not in ${REPORT}`); continue; }
    for (const split of ["tuning", "heldout"] as const)
      for (const level of LEVELS) if (d.levels[level]) cells.push(analyse(ds, split, level, d.images, d.levels[level]!.rows, rand));
  }
  const sources: Record<string, string> = { [REPORT]: rep.generatedAt };
  for (const [ds, pattern] of [["samepost", SAMEPOST], ["samepost2", SAMEPOST2], ["samepost3", SAMEPOST3], ["samepost4", SAMEPOST4], ["samepost5", SAMEPOST5]] as const) {
    if (!pattern) continue;
    for (const level of LEVELS) {
      const f = pattern.replace("{level}", level);
      if (!existsSync(f)) { console.warn(`${ds} ${level}: ${f} missing`); continue; }
      const r = JSON.parse(readFileSync(f, "utf8")) as { generatedAt: string; datasets: Record<string, Dataset> };
      const d = r.datasets[ds]!;
      sources[f] = r.generatedAt;
      cells.push(analyse(ds, "all", level, d.images, d.levels[level]!.rows, rand));
    }
  }
  writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), seed: SEED, trials: TRIALS, sources, cells }, null, 1));
  writeFileSync(MD, markdown(cells));
  console.log(markdown(cells));
  console.log(`wrote ${OUT} and ${MD}`);
}

const pc = (x: number, n: number) => (n ? `${((100 * x) / n).toFixed(1)}%` : "-");
const frac = (x: number, n: number) => `${x}/${n} (${pc(x, n)})`;
const fmtStat = (s: Stat, n: number) => `${s.mean.toFixed(2)} (${pc(s.mean, n)}) [${s.p5}-${s.p95}; ${s.min}-${s.max}]`;

export function markdown(cells: Cell[]): string {
  const L: string[] = [];
  const name = (c: Cell) => `${c.dataset} ${c.split === "heldout" ? "held-out" : c.split === "tuning" ? "tuning" : "(test)"}`;
  L.push("Per-person cells: mean count of people (mean % of N) [5th-95th percentile; min-max] over the simulated campaigns.");
  L.push("");
  L.push("#### Honest people, primary model (independent pairs)");
  L.push("");
  L.push("| Set | Level | honest pairs: Likely / Needs a look / Same post | N=100: Likely copy | N=100: Needs a look (no Likely) | N=500: Likely copy | N=500: Needs a look (no Likely) |");
  L.push("|---|---|---|---|---|---|---|");
  for (const c of cells) {
    const p = c.perPerson;
    L.push(`| ${name(c)} | ${c.level} | ${c.honestLikely} / ${c.honestLook} / ${c.honestSame ?? 0} of ${c.honestPairs} | ${fmtStat(p[100]!.independent.likely, 100)} | ${fmtStat(p[100]!.independent.lookOnly, 100)} | ${fmtStat(p[500]!.independent.likely, 500)} | ${fmtStat(p[500]!.independent.lookOnly, 500)} |`);
  }
  L.push("");
  L.push("#### Honest people, secondary model (image draw)");
  L.push("");
  L.push("| Set | Level | N=100: Likely copy | N=100: Needs a look (no Likely) | N=500: Likely copy | N=500: Needs a look (no Likely) |");
  L.push("|---|---|---|---|---|---|");
  for (const c of cells) {
    const p = c.perPerson;
    L.push(`| ${name(c)} | ${c.level} | ${fmtStat(p[100]!.imageDraw.likely, 100)} | ${fmtStat(p[100]!.imageDraw.lookOnly, 100)} | ${fmtStat(p[500]!.imageDraw.likely, 500)} | ${fmtStat(p[500]!.imageDraw.lookOnly, 500)} |`);
  }
  L.push("");
  L.push("#### Zero counts: rule-of-three 95% upper bounds");
  L.push("");
  L.push("When no honest pair got a verdict, the data can only say 0. Bound = 3 / honest pairs; implied = expected % of people with at least one such pair at that bound (independent model).");
  L.push("");
  L.push("| Set | Level | Likely copy: pair-rate bound | implied N=100 | implied N=500 | Needs a look: pair-rate bound | implied N=100 | implied N=500 |");
  L.push("|---|---|---|---|---|---|---|---|");
  const b = (r?: Cell["ruleOfThree"]) => (r ? `${(100 * r.pairRateBound).toFixed(2)}% | ${(100 * r.personRateAt[100]!).toFixed(1)}% | ${(100 * r.personRateAt[500]!).toFixed(1)}%` : "(not zero) | | ");
  for (const c of cells) if (c.ruleOfThree || c.ruleOfThreeLook) L.push(`| ${name(c)} | ${c.level} | ${b(c.ruleOfThree)} | ${b(c.ruleOfThreeLook)} |`);
  L.push("");
  L.push("#### Copies");
  L.push("");
  L.push("Per pair: copyA + copyB vs their own original. Siblings: copy vs copy of the same original. Per copier: strongest verdict vs own original and any earlier copy of it.");
  L.push("");
  L.push("| Set | Level | pairs: Likely copy | pairs: Needs a look | pairs caught (both levels) | siblings caught | copiers: Likely copy | copiers: Needs a look | copiers missed | missed pairs |");
  L.push("|---|---|---|---|---|---|---|---|---|---|");
  for (const c of cells) {
    const k = c.copyPairs, s = c.siblingPairs, p = c.copiers;
    L.push(`| ${name(c)} | ${c.level} | ${frac(k.likely, k.n)} | ${frac(k.look, k.n)} | ${frac(k.likely + k.look, k.n)} | ${s.n ? frac(s.likely + s.look, s.n) : "-"} | ${frac(p.likely, p.n)} | ${frac(p.look, p.n)} | ${frac(p.missed.length, p.n)} | ${k.missed.join(", ") || "none"} |`);
  }
  L.push("");
  L.push("#### Copies by type (per pair vs own original): Likely copy / Needs a look / Same post (missed) / not flagged by the first stage (missed)");
  L.push("");
  L.push("| Set | Level | type | n | Likely copy | Needs a look | caught | missed as Same post | missed, not flagged |");
  L.push("|---|---|---|---|---|---|---|---|---|");
  for (const c of cells)
    for (const [t, v] of Object.entries(c.copyTypes ?? {}).sort())
      L.push(`| ${name(c)} | ${c.level} | ${t} | ${v.n} | ${v.likely} | ${v.look} | ${v.likely + v.look}/${v.n} | ${v.same.length}${v.same.length ? ` (${v.same.join(", ")})` : ""} | ${v.notFlagged.length}${v.notFlagged.length ? ` (${v.notFlagged.join(", ")})` : ""} |`);
  const ce = cells.filter((c) => c.clockEdited);
  if (ce.length) {
    L.push("");
    L.push("Same-post set, copies with ONLY the status-bar clock edited (re-rendered, ids `*_c`):");
    L.push("");
    L.push("| Level | Likely copy | Needs a look | missed |");
    L.push("|---|---|---|---|");
    for (const c of ce) L.push(`| ${c.level} | ${frac(c.clockEdited!.likely, c.clockEdited!.n)} | ${frac(c.clockEdited!.look, c.clockEdited!.n)} | ${c.clockEdited!.missed.join(", ") || "none"} |`);
  }
  return L.join("\n") + "\n";
}

if (process.argv[1]?.endsWith("eval-per-person.ts")) main();
