/**
 * Evaluate the engine on the private real screenshots (eval/private, never committed).
 *   npm run eval [-- --ocr]
 * Honest pairs: all pairs within eval/private/twitter, within eval/private/whatsapp, and across them.
 * Copies: each file in eval/private/derived and eval/private/whatsapp_derived vs its source (from copies.csv).
 * Writes per-pair metrics to eval/out/real-eval.json (no image data) and prints a summary.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { compare, compareFingerprintsWithClock, fingerprint, init, type CompareResult, type Fingerprint, type ImageDataLike } from "../src/engine/index";
import { TesseractClockReader } from "../src/engine/clock-tesseract";
import { loadImageFile } from "../src/engine/node";

const ROOT = "eval/private";
const OUT = "eval/out";
const useOcr = process.argv.includes("--ocr");

type Entry = { key: string; file: string; fp: Fingerprint; img?: ImageDataLike };

function listJpgs(dir: string): string[] {
  const d = join(ROOT, dir);
  return existsSync(d) ? readdirSync(d).filter((f) => /\.(jpe?g|png)$/i.test(f)).sort().map((f) => join(d, f)) : [];
}

async function main() {
  if (!existsSync(ROOT)) {
    console.error(`${ROOT} not found; nothing to evaluate`);
    process.exit(1);
  }
  await init();
  const reader = useOcr ? new TesseractClockReader({ cachePath: "node_modules/.cache/tesseract" }) : undefined;
  const cache = new Map<string, Entry>();
  async function entry(file: string): Promise<Entry> {
    let e = cache.get(file);
    if (!e) {
      const img = await loadImageFile(file);
      e = { key: basename(file).replace(/\.[^.]+$/, ""), file, fp: fingerprint(img), img: useOcr ? img : undefined };
      cache.set(file, e);
    }
    return e;
  }
  async function cmp(a: Entry, b: Entry): Promise<CompareResult> {
    return reader ? compareFingerprintsWithClock(a.fp, b.fp, { a: a.img, b: b.img }, { clockReader: reader }) : compare(a.fp, b.fp);
  }
  const rows: Array<Record<string, unknown>> = [];
  const summary: Record<string, { n: number; flagged: number; flaggedPairs: string[] }> = {};
  async function run(group: string, fa: string, fb: string, expectDup: boolean) {
    const a = await entry(fa);
    const b = await entry(fb);
    const r = await cmp(a, b);
    const s = (summary[group] ??= { n: 0, flagged: 0, flaggedPairs: [] });
    s.n++;
    if (r.isDuplicate) s.flagged++;
    if (r.isDuplicate !== expectDup) s.flaggedPairs.push(`${a.key.slice(0, 8)}~${b.key.slice(0, 22)}`);
    rows.push({
      group,
      a: a.key.slice(0, 12),
      b: b.key.slice(0, 28),
      expectDup,
      outcome: r.outcome,
      flags: r.flags,
      ...r.metrics,
    });
  }
  const tw = listJpgs("twitter");
  const wa = listJpgs("whatsapp");
  for (let i = 0; i < tw.length; i++) for (let j = i + 1; j < tw.length; j++) await run("honest twitter", tw[i]!, tw[j]!, false);
  for (let i = 0; i < wa.length; i++) for (let j = i + 1; j < wa.length; j++) await run("honest whatsapp", wa[i]!, wa[j]!, false);
  for (const a of tw) for (const b of wa) await run("honest cross-device", a, b, false);
  for (const [dir, srcDir] of [["derived", tw], ["whatsapp_derived", wa]] as const) {
    const csv = join(ROOT, dir, "copies.csv");
    if (!existsSync(csv)) continue;
    for (const line of readFileSync(csv, "utf8").trim().split("\n").slice(1)) {
      const [copy, source] = line.split(",");
      const copyFile = listJpgs(dir).find((f) => basename(f).startsWith(copy + "."));
      const srcFile = srcDir.find((f) => basename(f).startsWith(source!));
      if (copyFile && srcFile) await run(`copies ${dir}`, srcFile, copyFile, true);
      // a copy should not match the other originals of its set
      if (copyFile) for (const other of srcDir) if (other !== srcFile) await run(`copy vs other ${dir}`, other, copyFile, false);
    }
  }
  await reader?.terminate();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "real-eval.json"), JSON.stringify({ ocr: useOcr, summary, rows }, null, 1));
  for (const [g, s] of Object.entries(summary)) {
    const expectDup = g.startsWith("copies");
    console.log(`${g.padEnd(28)} ${expectDup ? "caught" : "false flags"} ${s.flagged}/${s.n}` + (s.flaggedPairs.length ? `  wrong: ${s.flaggedPairs.join(" ")}` : ""));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
