/** Browser duplicate check for new submissions: fingerprint in the browser, compare with every earlier one. */
import { loadImageFromBlob } from "@/engine/browser";
import { fingerprint, init } from "@/engine/index";
import type { Fingerprint, ImageDataLike } from "@/engine/types";
import type { Checker } from "@/data/logic";
import type { Store } from "@/data/store";
import type { MatchRef, Submission } from "@/data/types";
import { unpackFingerprints } from "@/data/fingerprint-pack";
import { compareWithClock } from "./ocr";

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

export function engineChecker(store: Store): Checker {
  return async (sub, earlier, image) => {
    if (!image) return [];
    await init();
    const img = await loadImageFromBlob(image);
    const fp = fingerprint(img);
    const out: MatchRef[] = [];
    for (const e of earlier) {
      const efp = await fingerprintFor(store, e);
      if (!efp) continue;
      const r = await compareWithClock(efp, fp, { a: async () => (await imageFor(store, e))!, b: async () => img });
      // keep both verdict levels; a clock-downgraded match is "needs-a-look", never dropped
      if (r.verdict !== "not-flagged") out.push({ otherId: e.id, result: r });
      if (e.source !== "demo") await store.putFingerprint({ submissionId: e.id, fp: efp }); // keep OCR'd clocks
    }
    await store.putFingerprint({ submissionId: sub.id, fp });
    return out;
  };
}

/** Bump when public/demo/demo.json changes in a way old copies in IndexedDB should not keep (2 = Phase 1 verdicts). */
export const DEMO_VERSION = 2;

/**
 * Load the static demo campaign into the store. Idempotent: keeps changes made in this browser, unless the stored copy
 * is from an older demo version (then the demo submissions are replaced; uploads added in this browser are kept).
 */
export async function ensureDemo(store: Store): Promise<void> {
  const existing = await store.getCampaign("demo");
  if (existing && (existing.demoVersion ?? 1) >= DEMO_VERSION) return;
  const data = (await (await fetch("/demo/demo.json")).json()) as { campaign: import("@/data/types").Campaign; submissions: Submission[] };
  for (const s of data.submissions) await store.putSubmission(s);
  await store.putCampaign({ ...data.campaign, demoVersion: DEMO_VERSION });
}

/** Demo submissions (static, synthetic) with their campaign numbers, for the "Try to fool it" step. */
export async function demoData(): Promise<{ campaign: import("@/data/types").Campaign; submissions: Submission[] }> {
  return (await fetch("/demo/demo.json")).json();
}
