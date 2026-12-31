/**
 * Build the static "Try the demo" campaign from the SYNTHETIC demo set eval/demoset (Phase 1.5; fake people, fake posts):
 *   python eval/generator/generate.py --demo     # 90 contributors each screenshotting their own fake post + 10 copies
 *   npx tsx scripts/build-demo.ts [--json]
 * Copies images to public/demo/, takes submitter names / handles from the set (copiers get their own invented names),
 * invents submit times (deterministic; a copier always submits after the proof they copied) and precomputes the
 * duplicate check for every submission against all earlier ones with the shipping engine: first stage (lazy clock OCR,
 * clock rule) and, for flagged pairs only, the second stage (difference check, Phase 1.6 rule) that sets the level
 * ("same-post" matches are kept and shown but do not flag the submission). Writes:
 *   public/demo/demo.json          campaign + submissions + flagged matches (loads fast)
 *   public/demo/fingerprints.bin   compact fingerprint pack (src/data/fingerprint-pack.ts), loaded only when someone
 *                                  uploads a new proof to the demo
 * Check the pack with: npx tsx scripts/verify-demo-pack.ts <fingerprints.json> (pass --json to also write one)
 * Nothing is selected by how the engine scores it: every proof of the set is in the campaign, and every flag the engine
 * produces is kept.
 */
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyDifference, compare, compareFingerprintsWithClock, differenceCheck, fingerprint, greyForDifference, init, type CompareResult, type Fingerprint, type GreyImage } from "../src/engine/index";
import { TesseractClockReader } from "../src/engine/clock-tesseract";
import { loadImageFile } from "../src/engine/node";
import { packFingerprints } from "../src/data/fingerprint-pack";
import type { Campaign, Submission } from "../src/data/types";

const SRC = "eval/demoset";
const OUT = "public/demo";
const labels = JSON.parse(readFileSync(join(SRC, "labels.json"), "utf8")) as {
  images: Array<{ id: string; file: string; kind: string; source: string | null; name: string; handle: string }>;
};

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
const COPIER_FIRST = ["Kofi", "Lena", "Moss", "Noor", "Oren", "Priya", "Remy", "Sol", "Tariq", "Vera"];
const LAST = ["Okafor", "Lindqvist", "Nwosu", "Reyes", "Tanaka", "Adeyemi", "Rao", "Martin", "Petrov", "Kim", "Bello", "Cohen", "Wong", "Mensah", "Haddad", "Novak"];

async function main() {
  mkdirSync(OUT, { recursive: true });
  await init();
  const rand = mulberry32(20261232);
  // old demo proofs (the Phase 1 demo used eval/synthetic ids p00v02...) are removed; /review keeps its own copies in pairs/
  for (const f of readdirSync(OUT)) if (/^(p\d\dv\d\d|d\d{3})(_[abc])?\.jpg$/.test(f)) rmSync(join(OUT, f));

  const start = Date.UTC(2026, 11, 14, 8, 0);
  const subs: Submission[] = [];
  const fps: Record<string, Fingerprint> = {};
  const files: Record<string, string> = {};
  const campaignId = "demo";
  const timeOf = new Map<string, number>();
  let copier = 0;
  // honest proofs first (so a copy's source already has a time), then the copies
  const ordered = [...labels.images.filter((l) => !l.source), ...labels.images.filter((l) => l.source)];
  ordered.forEach((l, i) => {
    const id = l.id;
    copyFileSync(join(SRC, l.file), join(OUT, `${id}.jpg`));
    files[id] = join(SRC, l.file);
    let name: string, handle: string, t: number;
    if (!l.source) {
      // the contributor's own post: the name / handle shown in the screenshot
      name = `${l.name} ${LAST[Math.floor(rand() * LAST.length)]!}`;
      handle = l.handle;
      t = start + Math.floor(rand() * 3 * 24 * 60) * 60000;
    } else {
      const first = COPIER_FIRST[copier++ % COPIER_FIRST.length]!;
      name = `Demo ${first} ${LAST[Math.floor(rand() * LAST.length)]!}`;
      handle = `demo_${first.toLowerCase()}_${i}`;
      t = timeOf.get(l.source)! + (20 + Math.floor(rand() * 36 * 60)) * 60000; // 20 min to 36 h after the copied proof
    }
    timeOf.set(id, t);
    subs.push({
      id,
      campaignId,
      name,
      handle: `@${handle.replace(/^@/, "")}`,
      proofUrl: `https://x.com/${handle.replace(/^@/, "")}/status/${1800000000000000000n + BigInt(i * 7919)}`,
      submittedAt: new Date(t).toISOString(),
      imageSrc: `/demo/${id}.jpg`,
      status: "pending",
      matches: [],
      redoCount: 0,
      source: "demo",
    });
  });
  subs.sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
  for (const s of subs) fps[s.id] = fingerprint(await loadImageFile(files[s.id]!));
  const greys = new Map<string, GreyImage>();
  const grey = async (id: string) => {
    if (!greys.has(id)) greys.set(id, greyForDifference(await loadImageFile(files[id]!)));
    return greys.get(id)!;
  };
  const reader = new TesseractClockReader({ cachePath: "eval/out/tesseract" });
  let compared = 0;
  for (let j = 0; j < subs.length; j++) {
    const b = subs[j]!;
    for (let i = 0; i < j; i++) {
      const a = subs[i]!;
      compared++;
      let r: CompareResult = compare(fps[a.id]!, fps[b.id]!);
      if (r.needsClock)
        r = await compareFingerprintsWithClock(fps[a.id]!, fps[b.id]!, { a: await loadImageFile(files[a.id]!), b: await loadImageFile(files[b.id]!) }, { clockReader: reader });
      // Phase 1.5/1.6: the second stage sets the level of flagged pairs; every level is kept, nothing is dropped
      // ("same-post" = Same post, different screenshot: kept and shown, but does not flag)
      if (r.verdict !== "not-flagged") r = applyDifference(r, differenceCheck(await grey(a.id), await grey(b.id)));
      if (r.verdict !== "not-flagged") b.matches.push({ otherId: a.id, result: r });
    }
    if (b.matches.some((m) => m.result.verdict === "likely-copy" || m.result.verdict === "needs-a-look")) b.status = "flagged";
  }
  await reader.terminate();
  // a few reviewed examples so the queue shows every status
  const pick = (st: Submission["status"], reason?: string) => {
    const s = subs.find((x) => x.status === "pending" && !x.matches.length && !subs.some((y) => y.matches.some((m) => m.otherId === x.id)));
    if (s) Object.assign(s, { status: st, reason, decidedAt: new Date(start + 4 * 86400000).toISOString() });
  };
  pick("approved");
  pick("approved");
  pick("rejected", "The screenshot does not show the quote post required by the rules.");
  pick("redo-requested", "Please include the full post in the screenshot.");
  const campaign: Campaign = {
    id: campaignId,
    name: "Demo campaign: post about the test vault launch",
    rules: "Write your own post about the Fakechain test vault launch, then submit a screenshot of your post and its link.",
    endsAt: "2027-03-31",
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
  const withMatches = subs.filter((s) => s.matches.length > 0);
  const top = (s: Submission) => (s.matches.some((m) => m.result.verdict === "likely-copy") ? "likely-copy" : s.matches.some((m) => m.result.verdict === "needs-a-look") ? "needs-a-look" : "same-post");
  const isCopy = (s: Submission) => !!labels.images.find((l) => l.id === s.id)?.source;
  const flaggedSubs = withMatches.filter((s) => top(s) !== "same-post");
  const sameSubs = withMatches.filter((s) => top(s) === "same-post");
  console.log(`demo: ${subs.length} submissions (${subs.filter(isCopy).length} copies), ${compared} pairs compared, ${flaggedSubs.length} flagged (${flaggedSubs.filter(isCopy).length} copies, ${flaggedSubs.filter((s) => !isCopy(s)).length} honest), ${sameSubs.length} "same post, different screenshot" (${sameSubs.filter(isCopy).length} copies, ${sameSubs.filter((s) => !isCopy(s)).length} honest)`);
  for (const s of withMatches) console.log(`  ${s.id.padEnd(8)} ${isCopy(s) ? "copy  " : "honest"} ${top(s).padEnd(12)}  vs ${s.matches.map((m) => `${m.otherId}:${m.result.verdict}${m.result.difference ? `(${m.result.difference.reason} body ${m.result.difference.body.differ}/${m.result.difference.body.tiles} bar ${m.result.difference.bar.differ}/${m.result.difference.bar.tiles})` : ""}`).join(", ")}`);
  const missed = subs.filter((s) => isCopy(s) && !flaggedSubs.includes(s)).map((s) => s.id);
  console.log(`copies not flagged: ${missed.join(", ") || "none"}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
