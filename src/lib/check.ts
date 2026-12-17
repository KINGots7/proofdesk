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
      if (r.isDuplicate) out.push({ otherId: e.id, result: r });
      if (e.source !== "demo") await store.putFingerprint({ submissionId: e.id, fp: efp }); // keep OCR'd clocks
    }
    await store.putFingerprint({ submissionId: sub.id, fp });
    return out;
  };
}

/** Load the static demo campaign into the store (idempotent; keeps any changes made in this browser). */
export async function ensureDemo(store: Store): Promise<void> {
  if (await store.getCampaign("demo")) return;
  const data = (await (await fetch("/demo/demo.json")).json()) as { campaign: import("@/data/types").Campaign; submissions: Submission[] };
  for (const s of data.submissions) await store.putSubmission(s);
  await store.putCampaign(data.campaign);
}
