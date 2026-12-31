/** Browser duplicate check for new submissions: fingerprint in the browser, compare with every earlier one. */
import { loadImageFromBlob } from "@/engine/browser";
import { fingerprint, init } from "@/engine/index";
import type { Fingerprint, ImageDataLike } from "@/engine/types";
import type { Checker } from "@/data/logic";
import type { Store } from "@/data/store";
import type { MatchRef, Submission } from "@/data/types";
import { unpackFingerprints } from "@/data/fingerprint-pack";
import { decodeGrey, encodeGrey } from "@/engine/difference";
import type { GreyImage } from "@/engine/types";
import { compareTwoStage, greyOfImage } from "./ocr";

/** Demo fingerprints (compact pack, ~5 MB), fetched only when a new proof is checked against the demo campaign. */
let demoFps: Promise<Record<string, Fingerprint>> | null = null;
function demoFingerprints() {
  demoFps ??= fetch("/demo/fingerprints.bin")
    .then((r) => {
      if (!r.ok) throw new Error(`Could not load the demo fingerprints (${r.status})`);
      return r.arrayBuffer();
    })
    .then(unpackFingerprints)
    .catch((e) => { demoFps = null; throw e; });
  return demoFps;
}

async function imageFor(store: Store, s: Submission): Promise<ImageDataLike | undefined> {
  const blob = s.imageSrc ? await (await fetch(s.imageSrc)).blob() : await store.getImage(s.id);
  return blob ? loadImageFromBlob(blob) : undefined;
}

export async function fingerprintFor(store: Store, s: Submission): Promise<Fingerprint | undefined> {
  const stored = await store.getFingerprint(s.id);
  if (stored) return stored.fp;
  if (s.source === "demo") return (await demoFingerprints())[s.id];
  return undefined;
}

/**
 * Phase 1.5: the proof's stored 585 px greyscale image (second stage). Computed from the proof image the first time it
 * is needed (demo proofs, proofs stored before Phase 1.5) and then kept in the store.
 */
export async function greyFor(store: Store, s: Submission): Promise<GreyImage | undefined> {
  const stored = await store.getGrey(s.id);
  if (stored) {
    try { return await decodeGrey(stored); } catch { /* recompute below */ }
  }
  const img = await imageFor(store, s);
  if (!img) return undefined;
  const g = await greyOfImage(img);
  await store.putGrey(s.id, await encodeGrey(g));
  return g;
}

export function engineChecker(store: Store): Checker {
  return async (sub, earlier, image) => {
    if (!image) return [];
    await init();
    const img = await loadImageFromBlob(image);
    const fp = fingerprint(img);
    const grey = await greyOfImage(img);
    await store.putGrey(sub.id, await encodeGrey(grey));
    const out: MatchRef[] = [];
    for (const e of earlier) {
      const efp = await fingerprintFor(store, e);
      if (!efp) continue;
      const clockBefore = efp.clock;
      // first stage, then (flagged pairs only) the second-stage difference check, which sets the level
      const r = await compareTwoStage(efp, fp, { a: async () => (await imageFor(store, e))!, b: async () => img }, { a: () => greyFor(store, e), b: async () => grey });
      // keep every level; a clock-downgraded match is "needs-a-look", never dropped; "same-post" is kept and shown (not a flag)
      if (r.verdict !== "not-flagged") out.push({ otherId: e.id, result: r });
      if (e.source !== "demo" && efp.clock !== clockBefore) await store.putFingerprint({ submissionId: e.id, fp: efp }); // keep OCR'd clocks
    }
    await store.putFingerprint({ submissionId: sub.id, fp });
    return out;
  };
}

/** Bump when public/demo/demo.json changes in a way old copies in IndexedDB should not keep (2 = Phase 1 verdicts, 3 = Phase 1.5 demo set + second stage, 4 = Phase 1.6 "same post" level). */
export const DEMO_VERSION = 4;

/**
 * Load the static demo campaign into the store. Idempotent: keeps changes made in this browser, unless the stored copy
 * is from an older demo version (then the demo submissions are replaced; uploads added in this browser are kept).
 */
export async function ensureDemo(store: Store): Promise<void> {
  const existing = await store.getCampaign("demo");
  if (existing && (existing.demoVersion ?? 1) >= DEMO_VERSION) return;
  const data = (await (await fetch("/demo/demo.json")).json()) as { campaign: import("@/data/types").Campaign; submissions: Submission[] };
  // demo proofs from an older demo version that are not in this one are removed (uploads made in this browser stay)
  const keep = new Set(data.submissions.map((s) => s.id));
  for (const s of await store.listSubmissions("demo")) if (s.source === "demo" && !keep.has(s.id)) await store.deleteSubmission(s.id);
  for (const s of data.submissions) await store.putSubmission(s);
  await store.putCampaign({ ...data.campaign, demoVersion: DEMO_VERSION });
}

/** Demo submissions (static, synthetic) with their campaign numbers, for the "Try to fool it" step. */
export async function demoData(): Promise<{ campaign: import("@/data/types").Campaign; submissions: Submission[] }> {
  return (await fetch("/demo/demo.json")).json();
}
