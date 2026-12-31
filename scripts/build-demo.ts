/**
 * Build the static "Try the demo" campaign from the 100 SYNTHETIC proofs in eval/synthetic (fake screenshots).
 *   npx tsx scripts/build-demo.ts
 * Copies images to public/demo/, invents submitters + submit times (deterministic), and precomputes the
 * duplicate check for every submission against all earlier ones with the shipping engine (same rules as the
 * eval, including lazy clock OCR + clock-mismatch veto). Writes:
 *   public/demo/demo.json          campaign + submissions + flagged matches (loads fast)
 *   public/demo/fingerprints.bin   compact fingerprint pack (src/data/fingerprint-pack.ts), loaded only when someone
 *                                  uploads a new proof to the demo
 * Check the pack with: npx tsx scripts/verify-demo-pack.ts <fingerprints.json> (pass --json to also write one)
 * Fingerprints are reused from eval/out/cache/synthetic-delivered.json when present (pairs that cannot be
 * flagged are skipped using eval/out/report.json, which must come from the current engine: its rows carry the Phase 1
 * verdict, and a pair with verdict "not-flagged" there cannot be flagged here).
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compare, compareFingerprintsWithClock, fingerprint, init, type CompareResult, type Fingerprint } from "../src/engine/index";
import { TesseractClockReader } from "../src/engine/clock-tesseract";
import { loadImageFile } from "../src/engine/node";
import { packFingerprints } from "../src/data/fingerprint-pack";
import type { Campaign, Submission } from "../src/data/types";

const SRC = "eval/synthetic";
const OUT = "public/demo";
const labels = JSON.parse(readFileSync(join(SRC, "labels.json"), "utf8")) as { images: Array<{ id: string; file: string }> };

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
const FIRST = ["Ada", "Ben", "Chi", "Dana", "Eli", "Fola", "Gita", "Hugo", "Ivo", "Jae", "Kemi", "Lior", "Mei", "Nia", "Omar", "Pia", "Quinn", "Rui", "Sade", "Tomi", "Uma", "Vik", "Wren", "Xia", "Yusuf", "Zara"];
const LAST = ["Okafor", "Lindqvist", "Nwosu", "Reyes", "Tanaka", "Adeyemi", "Rao", "Martin", "Petrov", "Kim", "Bello", "Cohen", "Wong", "Mensah", "Haddad", "Novak"];

async function main() {
  mkdirSync(OUT, { recursive: true });
  await init();
  const rand = mulberry32(20261217);
  const cacheFile = "eval/out/cache/synthetic-delivered.json";
  const cache = existsSync(cacheFile) ? (JSON.parse(readFileSync(cacheFile, "utf8")) as { entries: Record<string, { fp: Fingerprint }> }).entries : {};
  // Candidate pairs: flagged or Needs a look in the current eval report at the "delivered" level.
  let candidates: Set<string> | null = null;
  if (existsSync("eval/out/report.json") && Object.keys(cache).length) {
    const rep = JSON.parse(readFileSync("eval/out/report.json", "utf8"));
    candidates = new Set((rep.datasets.synthetic.levels.delivered.rows as Array<{ a: string; b: string; outcome: string; flags: string[]; vetoed?: string[]; verdict?: string }>)
      .filter((r) => r.outcome !== "not-duplicate" || r.vetoed?.length || (r.verdict && r.verdict !== "not-flagged")).flatMap((r) => [`${r.a}|${r.b}`, `${r.b}|${r.a}`]));
  }

  const start = Date.UTC(2026, 11, 14, 8, 0);
  const subs: Submission[] = [];
  const fps: Record<string, Fingerprint> = {};
  const files: Record<string, string> = {};
  const campaignId = "demo";
  labels.images.forEach((l, i) => {
    const id = l.id;
    copyFileSync(join(SRC, l.file), join(OUT, `${id}.jpg`));
    files[id] = join(SRC, l.file);
    const first = FIRST[i % FIRST.length]!;
    const last = LAST[Math.floor(rand() * LAST.length)]!;
    const t = new Date(start + Math.floor(rand() * 3 * 24 * 60) * 60000);
    subs.push({
      id,
      campaignId,
      name: `Demo ${first} ${last}`,
      handle: `@demo_${first.toLowerCase()}${i}`,
      proofUrl: `https://x.com/demo_${first.toLowerCase()}${i}/status/${1800000000000000000n + BigInt(i * 7919)}`,
      submittedAt: t.toISOString(),
      imageSrc: `/demo/${id}.jpg`,
      status: "pending",
      matches: [],
      redoCount: 0,
      source: "demo",
    });
  });
  subs.sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
  for (const s of subs) fps[s.id] = cache[s.id]?.fp ?? fingerprint(await loadImageFile(files[s.id]!));
  const reader = new TesseractClockReader({ cachePath: "eval/out/tesseract" });
  let compared = 0;
  for (let j = 0; j < subs.length; j++) {
    const b = subs[j]!;
    for (let i = 0; i < j; i++) {
      const a = subs[i]!;
      if (candidates && !candidates.has(`${a.id}|${b.id}`)) continue;
      compared++;
      let r: CompareResult = compare(fps[a.id]!, fps[b.id]!);
      if (r.needsClock)
        r = await compareFingerprintsWithClock(fps[a.id]!, fps[b.id]!, { a: await loadImageFile(files[a.id]!), b: await loadImageFile(files[b.id]!) }, { clockReader: reader });
      // both Phase 1 verdict levels are kept (a clock-downgraded match is "needs-a-look", never dropped)
      if (r.verdict !== "not-flagged") b.matches.push({ otherId: a.id, result: r });
    }
    if (b.matches.length) b.status = "flagged";
  }
  await reader.terminate();
  // a few reviewed examples so the queue shows every status
  const pick = (st: Submission["status"], reason?: string) => {
    const s = subs.find((x) => x.status === "pending" && !subs.some((y) => y.matches.some((m) => m.otherId === x.id)));
    if (s) Object.assign(s, { status: st, reason, decidedAt: new Date(start + 4 * 86400000).toISOString() });
  };
  pick("approved");
  pick("approved");
  pick("rejected", "The screenshot does not show the quote post required by the rules.");
  pick("redo-requested", "Please include the full post in the screenshot.");
  const campaign: Campaign = {
    id: campaignId,
    name: "Demo campaign: quote-post the launch",
    rules: "Quote-post the launch announcement with your own comment, then submit a screenshot of your quote post and its link.",
    endsAt: "2026-12-31",
    createdAt: new Date(start - 86400000).toISOString(),
    demo: true,
  };
  writeFileSync(join(OUT, "demo.json"), JSON.stringify({ campaign, submissions: subs }));
  const pack = packFingerprints(fps);
  writeFileSync(join(OUT, "fingerprints.bin"), pack);
  // Full JSON (with off-band keypoints) only on request, outside public/: input for scripts/verify-demo-pack.ts
  if (process.argv.includes("--json")) {
    mkdirSync("eval/out", { recursive: true });
    writeFileSync("eval/out/demo-fingerprints.json", JSON.stringify(fps));
  }
  console.log(`fingerprint pack: ${pack.length} bytes (${join(OUT, "fingerprints.bin")})`);
  const flagged = subs.filter((s) => s.status === "flagged").length;
  console.log(`demo: ${subs.length} submissions, ${compared} pairs compared, ${flagged} flagged`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
