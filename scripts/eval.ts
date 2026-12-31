/**
 * ProofDesk evaluation harness: synthetic dataset (eval/synthetic, committed) + private real screenshots
 * (eval/private, never committed), at four compression levels, using the shipping engine (src/engine).
 *
 *   npm run eval:all [-- --levels delivered,double] [--datasets synthetic,real,samepost] [--no-ocr] [--out file.json]
 *
 * Datasets: synthetic (eval/synthetic), real (eval/private), samepost (eval/samepost, Phase 1 test set: many people
 * screenshotting the same post; only pairs within the same post are compared), samepost2 (eval/samepost2, Phase 1.5
 * fresh same-post test set, same pairing).
 *
 * - Each level is applied to every image with sharp, each image is fingerprinted ONCE per level and the
 *   fingerprints (plus lazily read status-bar clocks) are cached in eval/out/cache/ so reruns are fast.
 * - Pairs: all pairs among the images of a dataset (falls back to labelled pairs + a fixed-seed sample of
 *   1500 unrelated pairs if the measured compare() time would push a level over ~25 minutes).
 * - Clock OCR (tesseract.js, tessdata_fast, cached in eval/out/tesseract/) runs lazily, exactly like
 *   compareFingerprintsWithClock(): only when the engine reports needsClock.
 * - The spread rule is evaluated by also deciding every pair with minStripSpread = 0 (same metrics).
 * Writes eval/out/report.json (per-pair rows, no image data) and docs/eval-results.md.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import sharp from "sharp";
import {
  compare,
  compareFingerprintsWithClock,
  decide,
  DEFAULT_CONFIG,
  fingerprint,
  init,
  readClockInto,
  type CompareResult,
  type Fingerprint,
  type ImageDataLike,
} from "../src/engine/index";
import { TesseractClockReader } from "../src/engine/clock-tesseract";
import { loadImageFile } from "../src/engine/node";

const OUT = "eval/out";
const CACHE = join(OUT, "cache");
const DOC = "docs/eval-results.md";
const MANUAL_MARK = "<!-- manual notes below this line are kept when the report is regenerated -->";
const BUDGET_MS_PER_LEVEL = 25 * 60 * 1000;
const SAMPLE_UNRELATED = 1500;

export const LEVELS = ["delivered", "whatsapp", "telegram", "double"] as const;
export type Level = (typeof LEVELS)[number];

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const levels = (arg("levels")?.split(",") ?? [...LEVELS]) as Level[];
const datasets = arg("datasets")?.split(",") ?? ["synthetic", "real"];
/** Where to write the per-pair report (default eval/out/report.json). */
const outFile = arg("out") ?? join(OUT, "report.json");
const useOcr = !process.argv.includes("--no-ocr");
/** Rebuild summaries and docs/eval-results.md from the rows in eval/out/report.json without comparing again. */
const fromReport = process.argv.includes("--from-report");

const t0 = Date.now();
function log(msg: string) {
  const s = ((Date.now() - t0) / 1000).toFixed(0).padStart(5);
  console.log(`[${s}s] ${msg}`);
}

// ---------------------------------------------------------------- compression levels
async function jpegLongEdge(buf: Buffer, longEdge: number, quality: number): Promise<Buffer> {
  return sharp(buf, { ignoreIcc: true })
    .resize({ width: longEdge, height: longEdge, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality })
    .toBuffer();
}

export async function applyLevel(file: string, level: Level): Promise<Buffer> {
  const raw = readFileSync(file);
  switch (level) {
    case "delivered":
      return raw;
    case "whatsapp":
      return jpegLongEdge(raw, 1600, 65);
    case "telegram":
      return jpegLongEdge(raw, 1280, 80);
    case "double":
      return jpegLongEdge(await jpegLongEdge(raw, 1600, 65), 1280, 80);
  }
}

// ---------------------------------------------------------------- datasets
export type Item = {
  id: string;
  file: string;
  kind: "original" | "copyA" | "copyB";
  /** Id of the original screen this image shows (itself for originals). */
  src: string;
  /** Synthetic: post id. Real: set name (twitter | whatsapp). */
  group: string;
  transform?: string | null;
};

type PairKind = "copyA" | "copyB" | "sibling" | "samePost" | "wrongOriginal" | "unrelated";
const POSITIVE: PairKind[] = ["copyA", "copyB", "sibling"];

function syntheticItems(root = "eval/synthetic"): Item[] {
  const labels = JSON.parse(readFileSync(join(root, "labels.json"), "utf8")) as {
    images: Array<{ id: string; file: string; kind: Item["kind"]; post: string; source: string | null; transform: string | null }>;
  };
  return labels.images.map((l) => ({
    id: l.id,
    file: join(root, l.file),
    kind: l.kind,
    src: l.source ?? l.id,
    group: l.post,
    transform: l.transform,
  }));
}

function realItems(): Item[] {
  const ROOT = "eval/private";
  if (!existsSync(ROOT)) return [];
  const list = (d: string) =>
    existsSync(join(ROOT, d)) ? readdirSync(join(ROOT, d)).filter((f) => /\.(jpe?g|png)$/i.test(f)).sort().map((f) => join(ROOT, d, f)) : [];
  const items: Item[] = [];
  const sets = [
    ["twitter", "derived"],
    ["whatsapp", "whatsapp_derived"],
  ] as const;
  for (const [set] of sets) {
    for (const f of list(set)) {
      const pre = basename(f).slice(0, 8);
      items.push({ id: pre, file: f, kind: "original", src: pre, group: set });
    }
  }
  for (const [set, dir] of sets) {
    const csv = join(ROOT, dir, "copies.csv");
    if (!existsSync(csv)) continue;
    const files = list(dir);
    for (const line of readFileSync(csv, "utf8").trim().split("\n").slice(1)) {
      const [copy, source, transform] = line.trim().split(",");
      const file = files.find((f) => basename(f).startsWith(copy + "."));
      const orig = items.find((it) => it.group === set && it.kind === "original" && basename(it.file).startsWith(source!));
      if (!file || !orig) continue;
      // Refer to copies only by source file prefix + transform name.
      items.push({ id: `${orig.id}~${transform}`, file, kind: "copyA", src: orig.id, group: set, transform });
    }
  }
  return items;
}

/** Items of a dataset: synthetic, real, samepost (Phase 1 test set), samepost2 (Phase 1.5 fresh test set), samepost3 (Phase 1.6 new test set). */
export function datasetItems(ds: string): Item[] {
  if (ds === "synthetic") return syntheticItems();
  if (ds === "real") return realItems();
  if (ds === "samepost" || ds === "samepost2" || ds === "samepost3" || ds === "samepost4" || ds === "samepost5") return existsSync(`eval/${ds}/labels.json`) ? syntheticItems(`eval/${ds}`) : [];
  throw new Error(`unknown dataset ${ds}`);
}

function pairKind(a: Item, b: Item): PairKind {
  if (a.src === b.src) {
    if (a.kind === "original") return b.kind as "copyA" | "copyB";
    if (b.kind === "original") return a.kind as "copyA" | "copyB";
    return "sibling";
  }
  if (a.group === b.group) return a.kind === "original" && b.kind === "original" ? "samePost" : "wrongOriginal";
  return "unrelated";
}

function subKind(ds: string, a: Item, b: Item, k: PairKind): string {
  if (ds === "real") {
    if (k === "samePost") return a.group === "twitter" ? "honest twitter" : "honest whatsapp";
    if (k === "unrelated") return a.kind === "original" && b.kind === "original" ? "honest cross-device" : "copy vs other device";
    if (k === "wrongOriginal") return a.kind === "original" || b.kind === "original" ? "copy vs wrong original" : "copy vs copy of other original";
    return k;
  }
  if (k === "wrongOriginal") return a.kind === "original" || b.kind === "original" ? "copy vs other viewer's original" : "copy vs other viewer's copy";
  return k;
}

// ---------------------------------------------------------------- fingerprint cache
type CacheEntry = { key: string; fp: Fingerprint };
type CacheFile = { engine: string; entries: Record<string, CacheEntry> };
const ENGINE_KEY = JSON.stringify({
  v: 2,
  orb: DEFAULT_CONFIG.orbFeatures,
  border: [DEFAULT_CONFIG.borderTolerance, DEFAULT_CONFIG.borderLineUniform, DEFAULT_CONFIG.borderMinFrac, DEFAULT_CONFIG.borderMaxFrac, DEFAULT_CONFIG.borderEdgeFrac, DEFAULT_CONFIG.borderMinKeep],
  clock: [DEFAULT_CONFIG.clockCropTop, DEFAULT_CONFIG.clockCropLeft, DEFAULT_CONFIG.clockUpscale, DEFAULT_CONFIG.clockBorder] });

class FpStore {
  private path: string;
  private data: CacheFile;
  private dirty = false;
  constructor(ds: string, level: Level) {
    this.path = join(CACHE, `${ds}-${level}.json`);
    let d: CacheFile | null = null;
    if (existsSync(this.path)) {
      try {
        d = JSON.parse(readFileSync(this.path, "utf8"));
      } catch {
        d = null;
      }
    }
    this.data = d && d.engine === ENGINE_KEY ? d : { engine: ENGINE_KEY, entries: {} };
  }
  static fileKey(file: string) {
    const st = statSync(file);
    return `${st.size}:${Math.round(st.mtimeMs)}`;
  }
  get(id: string, file: string): Fingerprint | undefined {
    const e = this.data.entries[id];
    return e && e.key === FpStore.fileKey(file) ? e.fp : undefined;
  }
  set(id: string, file: string, fp: Fingerprint) {
    this.data.entries[id] = { key: FpStore.fileKey(file), fp };
    this.dirty = true;
  }
  markDirty() {
    this.dirty = true;
  }
  save() {
    if (!this.dirty) return;
    mkdirSync(CACHE, { recursive: true });
    writeFileSync(this.path, JSON.stringify(this.data));
    this.dirty = false;
  }
}

// ---------------------------------------------------------------- deterministic sampling
function mulberry32(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- evaluation
type Row = {
  a: string;
  b: string;
  kind: PairKind;
  sub: string;
  expectDup: boolean;
  outcome: CompareResult["outcome"];
  flags: string[];
  h: number;
  c: number;
  s: number;
  clockA?: string | null;
  clockB?: string | null;
  clockEq: boolean;
  ocr: boolean;
  /** Feature flags dropped by the clock-mismatch veto (milestone 1.5). */
  vetoed?: string[];
  /** Phase 1 verdict: likely-copy | needs-a-look | not-flagged. */
  verdict?: CompareResult["verdict"];
  /** Whether a uniform border was trimmed from image A / B. */
  trimA?: boolean;
  trimB?: boolean;
  /** Decision with minStripSpread = 0 (spread rule disabled). */
  ns: { outcome: CompareResult["outcome"]; flags: string[] };
};

type LevelResult = { level: Level; mode: string; pairs: number; seconds: number; msPerCompare: number; rows: Row[]; trimmed?: string[] };

const featureFlags = new Set(["content-match", "hash+content", "content+clock"]);

async function evalLevel(ds: string, items: Item[], level: Level, reader?: TesseractClockReader): Promise<LevelResult> {
  const start = Date.now();
  const store = new FpStore(ds, level);
  const fps = new Map<string, Fingerprint>();
  let computed = 0;
  for (const it of items) {
    let fp = store.get(it.id, it.file);
    if (!fp) {
      fp = fingerprint(await loadImageFile(await applyLevel(it.file, level)));
      store.set(it.id, it.file, fp);
      computed++;
    }
    fps.set(it.id, fp);
  }
  store.save();
  log(`${ds}/${level}: ${items.length} fingerprints (${computed} computed, ${items.length - computed} cached)`);

  const imgCache = new Map<string, ImageDataLike>();
  const image = async (it: Item) => {
    let img = imgCache.get(it.id);
    if (!img) {
      img = await loadImageFile(await applyLevel(it.file, level));
      imgCache.set(it.id, img);
    }
    return img;
  };
  const readClock = async (it: Item) => {
    const fp = fps.get(it.id)!;
    if (fp.clock === undefined && reader) {
      await readClockInto(reader, await image(it), fp);
      store.markDirty();
    }
  };

  // pair list (the same-post set only compares images of the same post)
  const all: Array<[Item, Item]> = [];
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++) if (!ds.startsWith("samepost") || items[i]!.group === items[j]!.group) all.push([items[i]!, items[j]!]);
  let pairs = all;
  let mode = "all pairs";
  const rows: Row[] = [];
  let compareMs = 0;
  let nCompared = 0;

  async function run(a: Item, b: Item) {
    const fa = fps.get(a.id)!;
    const fb = fps.get(b.id)!;
    const t = performance.now();
    let r = compare(fa, fb);
    let ocr = false;
    if (r.needsClock && reader) {
      ocr = true;
      r = await compareFingerprintsWithClock(fa, fb, { a: await image(a), b: await image(b) }, { clockReader: reader });
      store.markDirty();
    }
    const m = r.metrics;
    const nsCfg = { minStripSpread: 0 };
    const trimmed = m.trimmedA || m.trimmedB;
    let ns = decide({ hashDistance: m.hashDistance, contentInliers: m.contentInliers, stripSpread: m.stripSpread, clockEq: m.clockEq, clocksKnown: fa.clock !== undefined && fb.clock !== undefined, clockMismatch: m.clockMismatch, trimmed }, nsCfg);
    if (ns.needsClock && reader) {
      await readClock(a);
      await readClock(b);
      const r2 = compare(fa, fb); // same metrics, now with both clocks and confidences
      ns = decide({ hashDistance: m.hashDistance, contentInliers: m.contentInliers, stripSpread: m.stripSpread, clockEq: r2.metrics.clockEq, clocksKnown: true, clockMismatch: r2.metrics.clockMismatch, trimmed }, nsCfg);
    }
    compareMs += performance.now() - t;
    nCompared++;
    const kind = pairKind(a, b);
    rows.push({
      a: a.id,
      b: b.id,
      kind,
      sub: subKind(ds, a, b, kind),
      expectDup: POSITIVE.includes(kind),
      outcome: r.outcome,
      flags: r.flags,
      h: m.hashDistance,
      c: m.contentInliers,
      s: m.stripSpread,
      clockA: fa.clock,
      clockB: fb.clock,
      clockEq: m.clockEq,
      ocr,
      vetoed: r.vetoedFlags,
      verdict: r.verdict,
      trimA: m.trimmedA,
      trimB: m.trimmedB,
      ns: { outcome: ns.outcome, flags: ns.flags },
    });
  }

  // measure on the first 40 pairs, then decide between all pairs and the sampled fallback
  const probe = Math.min(40, pairs.length);
  for (let k = 0; k < probe; k++) await run(...pairs[k]!);
  const estimate = (compareMs / Math.max(1, nCompared)) * pairs.length;
  if (estimate > BUDGET_MS_PER_LEVEL && !ds.startsWith("samepost")) {
    const rand = mulberry32(20261217);
    const done = new Set(rows.map((r) => `${r.a}|${r.b}`));
    const labelled = all.filter(([a, b]) => pairKind(a, b) !== "unrelated");
    const unrelated = all.filter(([a, b]) => pairKind(a, b) === "unrelated");
    for (let i = unrelated.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [unrelated[i], unrelated[j]] = [unrelated[j]!, unrelated[i]!];
    }
    pairs = [...labelled, ...unrelated.slice(0, SAMPLE_UNRELATED)].filter(([a, b]) => !done.has(`${a.id}|${b.id}`));
    mode = `labelled pairs + ${SAMPLE_UNRELATED} sampled unrelated (seed 20261217); estimate for all pairs was ${(estimate / 60000).toFixed(1)} min`;
    log(`${ds}/${level}: ${mode}`);
  } else {
    pairs = pairs.slice(probe);
  }
  let k = 0;
  for (const [a, b] of pairs) {
    await run(a, b);
    if (++k % 500 === 0) {
      log(`${ds}/${level}: ${k + probe}/${pairs.length + probe} pairs, ${(compareMs / nCompared).toFixed(1)} ms/pair`);
      store.save();
    }
  }
  store.save();
  const seconds = (Date.now() - start) / 1000;
  log(`${ds}/${level}: done ${rows.length} pairs in ${seconds.toFixed(0)} s (${(compareMs / nCompared).toFixed(1)} ms/pair)`);
  const trimmed = items.filter((it) => fps.get(it.id)!.trim).map((it) => it.id);
  log(`${ds}/${level}: ${trimmed.length} images border-trimmed`);
  return { level, mode, pairs: rows.length, seconds, msPerCompare: compareMs / nCompared, rows, trimmed };
}

// ---------------------------------------------------------------- metrics
type Frac = { n: number; k: number; ids: string[] };
const frac = (): Frac => ({ n: 0, k: 0, ids: [] });
const pct = (f: Frac) => (f.n ? `${f.k}/${f.n} (${((100 * f.k) / f.n).toFixed(1)}%)` : "-");

function summarise(rows: Row[], useNs = false) {
  const isDup = (r: Row) => (useNs ? r.ns.outcome : r.outcome) !== "not-duplicate";
  const catchBy: Record<string, Frac> = { copyA: frac(), copyB: frac(), all: frac(), sibling: frac() };
  const ffBy: Record<string, Frac> = { all: frac() };
  const label: Record<string, Frac> = { copyA: frac(), copyB: frac() };
  for (const r of rows) {
    const d = isDup(r);
    const id = `${r.a}|${r.b}`;
    if (r.expectDup) {
      const g = r.kind === "sibling" ? [catchBy.sibling!] : [catchBy[r.kind]!, catchBy.all!];
      for (const f of g) {
        f.n++;
        if (d) f.k++;
        else f.ids.push(id);
      }
      if (r.kind === "copyA" || r.kind === "copyB") {
        const want = r.kind === "copyA" ? "same-image" : "same-screen-details";
        const L = label[r.kind]!;
        L.n++;
        if ((useNs ? r.ns.outcome : r.outcome) === want) L.k++;
        else L.ids.push(`${id}:${useNs ? r.ns.outcome : r.outcome}`);
      }
    } else {
      for (const key of new Set([r.kind, r.sub, "all"])) {
        const f = (ffBy[key] ??= frac());
        f.n++;
        if (d) {
          f.k++;
          f.ids.push(id);
        }
      }
    }
  }
  return { catch: catchBy, falseFlags: ffBy, labelAccuracy: label };
}

function spreadStats(rows: Row[]) {
  // copies that the feature rules flag when the spread rule is disabled
  const featureCaught = rows.filter((r) => r.expectDup && r.kind !== "sibling" && r.ns.flags.some((f) => featureFlags.has(f)));
  const honestHighC = rows.filter((r) => !r.expectDup && r.c >= DEFAULT_CONFIG.hashContentInliers);
  const minCopy = featureCaught.reduce((m, r) => Math.min(m, r.s), Infinity);
  const maxHonest = honestHighC.reduce((m, r) => Math.max(m, r.s), -Infinity);
  const stripHist = (rs: Row[]) => {
    const h: number[] = Array(DEFAULT_CONFIG.strips + 1).fill(0);
    for (const r of rs) h[r.s]!++;
    return h;
  };
  const prevented = rows.filter((r) => !r.expectDup && r.outcome === "not-duplicate" && r.ns.outcome !== "not-duplicate").map((r) => `${r.a}|${r.b} (c=${r.c}, s=${r.s})`);
  const cost = rows.filter((r) => r.expectDup && r.outcome === "not-duplicate" && r.ns.outcome !== "not-duplicate").map((r) => `${r.a}|${r.b} (c=${r.c}, s=${r.s})`);
  return {
    featureCaughtCopies: featureCaught.length,
    minStripsCaughtCopies: Number.isFinite(minCopy) ? minCopy : null,
    honestPairsCge170: honestHighC.length,
    maxStripsHonestCge170: Number.isFinite(maxHonest) ? maxHonest : null,
    stripHistogramCaughtCopies: stripHist(featureCaught),
    stripHistogramHonestCge170: stripHist(honestHighC),
    falseFlagsPreventedBySpread: prevented,
    catchesLostToSpread: cost,
  };
}

function clockStats(rows: Row[]) {
  return {
    /** Pairs where the clock tie-breaker is consulted: spread ok and clockContentInliers <= c < contentMatch. */
    inClockBand: rows.filter((r) => r.s >= DEFAULT_CONFIG.minStripSpread && r.c >= DEFAULT_CONFIG.clockContentInliers && r.c < DEFAULT_CONFIG.contentMatch).length,
    /** OCR calls made in this run (0 when the clocks were already cached). */
    ocrInvoked: rows.filter((r) => r.ocr).length,
    contentClockFlag: rows.filter((r) => r.flags.includes("content+clock")).length,
    decidedByClock: rows.filter((r) => r.flags.length === 1 && r.flags[0] === "content+clock").length,
    decidedByClockOnHonest: rows.filter((r) => !r.expectDup && r.flags.length === 1 && r.flags[0] === "content+clock").map((r) => `${r.a}|${r.b}`),
    /** Pairs whose outcome the clock-mismatch veto changed (flag -> not-duplicate). */
    vetoHonest: rows.filter((r) => !r.expectDup && r.vetoed?.length).map((r) => `${r.a}|${r.b}`),
    vetoCopies: rows.filter((r) => r.expectDup && r.vetoed?.length).map((r) => `${r.a}|${r.b}`),
  };
}

// ---------------------------------------------------------------- markdown
function mdDataset(ds: string, items: Item[], results: LevelResult[], summaries: Record<string, ReturnType<typeof analyse>>) {
  const L: string[] = [];
  const kinds = [...new Set(results.flatMap((r) => r.rows.filter((x) => !x.expectDup).map((x) => x.sub)))];
  L.push(`## ${ds === "synthetic" ? "Synthetic dataset (eval/synthetic, 100 fake screenshots)" : ds === "samepost" ? "Same-post set (eval/samepost, Phase 1 test set)" : ds === "samepost2" ? "Fresh same-post set (eval/samepost2, Phase 1.5 test set)" : ds === "samepost3" ? "New same-post set (eval/samepost3, Phase 1.6 test set)" : "Real screenshots (eval/private, not committed)"}`);
  L.push("");
  const cnt = (k: string) => items.filter((i) => i.kind === k).length;
  L.push(`Images: ${cnt("original")} originals, ${cnt("copyA")} copyA, ${cnt("copyB")} copyB. Pairs per level: ${results.map((r) => `${r.level} ${r.pairs} (${r.mode}, ${r.msPerCompare.toFixed(0)} ms/compare)`).join("; ")}.`);
  L.push("");
  L.push("### Catch rate and false flags (current engine, spread rule on)");
  L.push("");
  L.push(`| Level | copyA caught | copyB caught | all copies | sibling copies | ${kinds.map((k) => `false flags: ${k}`).join(" | ")} | all honest |`);
  L.push(`|---|---|---|---|---|${kinds.map(() => "---|").join("")}---|`);
  for (const r of results) {
    const s = summaries[r.level]!.withSpread;
    L.push(`| ${r.level} | ${pct(s.catch.copyA!)} | ${pct(s.catch.copyB!)} | ${pct(s.catch.all!)} | ${pct(s.catch.sibling!)} | ${kinds.map((k) => pct(s.falseFlags[k] ?? frac())).join(" | ")} | ${pct(s.falseFlags.all!)} |`);
  }
  L.push("");
  L.push("### Phase 1 verdicts (all pairs of this dataset; tuning / held-out split in docs/eval-results.md, Phase 1 section)");
  L.push("");
  L.push("Caught = \"Likely copy\" + \"Needs a look\". Copies = copyA + copyB vs their own original. Honest = every pair that is not a copy of the same screen.");
  L.push("");
  L.push("| Level | copies: Likely copy | copies: Needs a look | copies caught (both) | siblings caught (both) | honest: Likely copy | honest: Needs a look | honest Likely-copy pairs |");
  L.push("|---|---|---|---|---|---|---|---|");
  const vf = (k: number, n: number) => (n ? `${k}/${n} (${((100 * k) / n).toFixed(1)}%)` : "-");
  for (const r of results) {
    const v = summaries[r.level]!.verdicts;
    L.push(`| ${r.level} | ${vf(v.copies.likely, v.copies.n)} | ${vf(v.copies.look, v.copies.n)} | ${vf(v.copies.likely + v.copies.look, v.copies.n)} | ${vf(v.siblings.likely + v.siblings.look, v.siblings.n)} | ${vf(v.honest.likely, v.honest.n)} | ${vf(v.honest.look, v.honest.n)} | ${v.honestLikelyIds.join(", ") || "none"} |`);
  }
  L.push("");
  L.push("### Outcome label accuracy and clock tie-breaker");
  L.push("");
  L.push("| Level | copyA -> same-image | copyB -> same-screen-details | pairs in clock band (spread ok, 190 <= c < 220) | content+clock flags | flags decided by clock only |");
  L.push("|---|---|---|---|---|---|");
  for (const r of results) {
    const s = summaries[r.level]!;
    L.push(`| ${r.level} | ${pct(s.withSpread.labelAccuracy.copyA!)} | ${pct(s.withSpread.labelAccuracy.copyB!)} | ${s.clock.inClockBand} | ${s.clock.contentClockFlag} | ${s.clock.decidedByClock} |`);
  }
  L.push("");
  L.push("### Milestone 1.5: clock-mismatch veto and border trim");
  L.push("");
  L.push("Veto = both status-bar clocks read with OCR confidence >= " + DEFAULT_CONFIG.clockVetoMinConfidence + " and different, no hash flag, no border trimmed: feature flags are removed from the outcome (since Phase 1 the verdict is then \"Needs a look\", not cleared). Trimmed = images where a uniform border / re-frame was detected and trimmed before fingerprinting.");
  L.push("");
  L.push("| Level | images trimmed | pairs changed by the veto | of which honest (false flags removed) | of which copies (catches lost) |");
  L.push("|---|---|---|---|---|");
  for (const r of results) {
    const s = summaries[r.level]!;
    const tr = r.trimmed ?? [];
    L.push(`| ${r.level} | ${tr.length}/${items.length}${tr.length && tr.length <= 12 ? ` (${tr.join(", ")})` : ""} | ${s.clock.vetoHonest.length + s.clock.vetoCopies.length} | ${s.clock.vetoHonest.length} | ${s.clock.vetoCopies.length}${s.clock.vetoCopies.length ? ` (${s.clock.vetoCopies.join(", ")})` : ""} |`);
  }
  L.push("");
  const prev = run3Summary(ds);
  if (prev) {
    L.push("### Run 5 (before Phase 1) vs this run");
    L.push("");
    L.push("Run 5 numbers from eval/out/report-run5.json (same data, same levels; before Phase 1, a clock mismatch cleared feature flags). \"Flagged\" = the old single level (outcome not not-duplicate). Now: the same outcome-based count (flag thresholds unchanged), and the Phase 1 verdicts.");
    L.push("");
    L.push("| Level | copies flagged, run 5 | copies flagged (outcome), now | copies caught (Likely + Needs a look), now | honest flagged, run 5 | honest flagged (outcome), now | honest Likely + Needs a look, now | honest Likely copy, now |");
    L.push("|---|---|---|---|---|---|---|---|");
    const vf = (k: number, n: number) => (n ? `${k}/${n} (${((100 * k) / n).toFixed(1)}%)` : "-");
    for (const r of results) {
      const s = summaries[r.level]!.withSpread;
      const v = summaries[r.level]!.verdicts;
      const p = prev[r.level];
      L.push(`| ${r.level} | ${p ? pct(p.catch.all!) : "-"} | ${pct(s.catch.all!)} | ${vf(v.copies.likely + v.copies.look, v.copies.n)} | ${p ? pct(p.falseFlags.all!) : "-"} | ${pct(s.falseFlags.all!)} | ${vf(v.honest.likely + v.honest.look, v.honest.n)} | ${vf(v.honest.likely, v.honest.n)} |`);
    }
    L.push("");
  }
  L.push("### Spread rule validation");
  L.push("");
  L.push("Strips = how many of the 10 content-band strips of image A contain a RANSAC inlier. \"Feature-caught copies\" = copies flagged by a feature rule (content-match, hash+content, content+clock) when the spread rule is disabled.");
  L.push("");
  L.push("| Level | min strips, feature-caught copies | max strips, honest pairs with c >= 170 | honest pairs with c >= 170 | copies caught without spread rule | false flags without spread rule | false flags prevented | catches lost |");
  L.push("|---|---|---|---|---|---|---|---|");
  for (const r of results) {
    const s = summaries[r.level]!;
    L.push(`| ${r.level} | ${s.spread.minStripsCaughtCopies ?? "-"} (n=${s.spread.featureCaughtCopies}) | ${s.spread.maxStripsHonestCge170 ?? "-"} | ${s.spread.honestPairsCge170} | ${pct(s.noSpread.catch.all!)} | ${pct(s.noSpread.falseFlags.all!)} | ${s.spread.falseFlagsPreventedBySpread.length} | ${s.spread.catchesLostToSpread.length} |`);
  }
  L.push("");
  L.push("### Missed and false-flagged pairs");
  L.push("");
  let any = false;
  for (const r of results) {
    const s = summaries[r.level]!;
    const missed = s.withSpread.catch.all!.ids;
    const missedSib = s.withSpread.catch.sibling!.ids;
    const ff = s.withSpread.falseFlags.all!.ids;
    const wrongLabel = [...s.withSpread.labelAccuracy.copyA!.ids, ...s.withSpread.labelAccuracy.copyB!.ids].filter((x) => !x.endsWith("not-duplicate"));
    const prevented = s.spread.falseFlagsPreventedBySpread;
    const lost = s.spread.catchesLostToSpread;
    const parts: string[] = [];
    if (missed.length) parts.push(`missed copies: ${missed.join(", ")}`);
    if (missedSib.length) parts.push(`missed sibling copies: ${missedSib.join(", ")}`);
    if (ff.length) parts.push(`false flags: ${ff.join(", ")}`);
    if (wrongLabel.length) parts.push(`caught with the other label: ${wrongLabel.join(", ")}`);
    if (prevented.length) parts.push(`false flags prevented by the spread rule: ${prevented.join(", ")}`);
    if (lost.length) parts.push(`catches lost to the spread rule: ${lost.join(", ")}`);
    if (parts.length) {
      any = true;
      L.push(`- **${r.level}**: ${parts.join("; ")}`);
    }
  }
  if (!any) L.push("None at any level.");
  L.push("");
  return L.join("\n");
}

/** Phase 1 verdict counts: copies (copyA + copyB vs own original), sibling copies, honest pairs. */
function verdictStats(rows: Row[]) {
  const count = (rs: Row[]) => ({
    n: rs.length,
    likely: rs.filter((r) => r.verdict === "likely-copy").length,
    look: rs.filter((r) => r.verdict === "needs-a-look").length,
  });
  return {
    copies: count(rows.filter((r) => r.kind === "copyA" || r.kind === "copyB")),
    siblings: count(rows.filter((r) => r.kind === "sibling")),
    honest: count(rows.filter((r) => !r.expectDup)),
    honestSamePost: count(rows.filter((r) => r.kind === "samePost")),
    honestLikelyIds: rows.filter((r) => !r.expectDup && r.verdict === "likely-copy").map((r) => `${r.a}|${r.b}`),
    copiesMissedIds: rows.filter((r) => (r.kind === "copyA" || r.kind === "copyB") && r.verdict === "not-flagged").map((r) => `${r.a}|${r.b}`),
  };
}

function analyse(rows: Row[]) {
  return { withSpread: summarise(rows), noSpread: summarise(rows, true), spread: spreadStats(rows), clock: clockStats(rows), verdicts: verdictStats(rows) };
}

// ---------------------------------------------------------------- run 3 comparison
const RUN3 = join(OUT, "report-run5.json");
let run3: { datasets: Record<string, { levels: Record<string, { summary: { withSpread: ReturnType<typeof summarise> } }> }> } | null | undefined;
function run3Summary(ds: string): Record<string, ReturnType<typeof summarise>> | null {
  if (run3 === undefined) run3 = existsSync(RUN3) ? JSON.parse(readFileSync(RUN3, "utf8")) : null;
  const levels = run3?.datasets[ds]?.levels;
  if (!levels) return null;
  return Object.fromEntries(Object.entries(levels).map(([k, v]) => [k, v.summary.withSpread]));
}

// ---------------------------------------------------------------- main
let previous: { datasets: Record<string, { levels: Record<string, Omit<LevelResult, "level" | "rows"> & { rows: Row[] }> }> } | null = null;
function loadLevel(ds: string, level: Level): LevelResult {
  previous ??= JSON.parse(readFileSync(join(OUT, "report.json"), "utf8"));
  const l = previous!.datasets[ds]?.levels[level];
  if (!l) throw new Error(`no ${ds}/${level} rows in ${join(OUT, "report.json")}`);
  return { level, mode: l.mode, pairs: l.pairs, seconds: l.seconds, msPerCompare: l.msPerCompare, rows: l.rows, trimmed: (l as { trimmed?: string[] }).trimmed };
}

async function main() {
  await init();
  mkdirSync(OUT, { recursive: true });
  const reader = useOcr && !fromReport ? new TesseractClockReader({ cachePath: join(OUT, "tesseract") }) : undefined;
  const report: Record<string, unknown> = {
    generatedAt: new Date().toISOString(),
    engineConfig: DEFAULT_CONFIG,
    ocr: useOcr,
    levels: { delivered: "files as delivered", whatsapp: "long edge max 1600, JPEG q65", telegram: "long edge max 1280, JPEG q80", double: "whatsapp then telegram" },
    datasets: {},
  };
  const md: string[] = [];
  for (const ds of datasets) {
    const items = datasetItems(ds);
    if (!items.length) {
      log(`${ds}: no images, skipped`);
      continue;
    }
    const results: LevelResult[] = [];
    const summaries: Record<string, ReturnType<typeof analyse>> = {};
    for (const level of levels) {
      const r = fromReport ? loadLevel(ds, level) : await evalLevel(ds, items, level, reader);
      results.push(r);
      summaries[level] = analyse(r.rows);
      const s = summaries[level]!.withSpread;
      log(`${ds}/${level}: caught ${pct(s.catch.all!)} (A ${pct(s.catch.copyA!)}, B ${pct(s.catch.copyB!)}), false flags ${pct(s.falseFlags.all!)}`);
    }
    (report.datasets as Record<string, unknown>)[ds] = {
      images: items.map((i) => ({ id: i.id, kind: i.kind, src: i.src, group: i.group, transform: i.transform ?? null })),
      levels: Object.fromEntries(results.map((r) => [r.level, { mode: r.mode, pairs: r.pairs, seconds: r.seconds, msPerCompare: r.msPerCompare, trimmed: r.trimmed ?? [], summary: summaries[r.level], rows: r.rows }])),
    };
    md.push(mdDataset(ds, items, results, summaries));
  }
  await reader?.terminate();
  writeFileSync(outFile, JSON.stringify(report));
  log(`wrote ${outFile}`);

  if (levels.length === LEVELS.length && datasets.includes("synthetic") && datasets.includes("real") && !arg("out")) {
    const old = existsSync(DOC) ? readFileSync(DOC, "utf8") : "";
    const manual = old.includes(MANUAL_MARK) ? old.slice(old.indexOf(MANUAL_MARK) + MANUAL_MARK.length) : "\n";
    const head = [
      "# ProofDesk evaluation results",
      "",
      `Generated by \`npm run eval:all\` (scripts/eval.ts) on ${new Date().toISOString().slice(0, 10)} with the shipping engine (src/engine, opencv.js), clock OCR ${useOcr ? "enabled (lazy)" : "disabled"}.`,
      "Levels are applied with sharp to every image of the comparison: delivered = files as they are; whatsapp = long edge max 1600, JPEG q65; telegram = long edge max 1280, JPEG q80; double = whatsapp then telegram.",
      "Pair ids are `A|B`; image A is the earlier image (originals come before copies). Synthetic ids are from eval/synthetic/labels.json; real images are referred to only by their file prefix (copies as `prefix~transform`).",
      "",
      "Pair kinds: copyA / copyB = a copy vs its own original; sibling = two copies of the same original; samePost / honest twitter / honest whatsapp = two different originals in the same post (synthetic) or set (real); wrongOriginal = a copy vs another original (or its copy) of the same post/set; unrelated = different post (synthetic) or other device (real).",
      "",
    ].join("\n");
    writeFileSync(DOC, head + "\n" + md.join("\n") + "\n" + MANUAL_MARK + manual);
    log(`wrote ${DOC}`);
  } else {
    log(`partial run (levels/datasets filtered): ${DOC} not rewritten`);
  }
}

if (process.argv[1]?.endsWith("eval.ts"))
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
