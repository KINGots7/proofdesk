import { describe, expect, it } from "vitest";
import { MemoryStore } from "../src/data/store";
import { allowedActions, canRedo, createCampaign, laterMatches, ownMatches, review, submitProof, submitRedo, type Checker } from "../src/data/logic";
import type { CompareResult } from "../src/engine/types";

const dupResult = { isDuplicate: true, outcome: "same-image" } as unknown as CompareResult;
const img = (tag: string) => new Blob([tag]);
/** Fake checker: images with the same text are duplicates. */
const checker = (store: MemoryStore): Checker => async (_sub, earlier, image) => {
  const mine = image ? await image.text() : "";
  const out = [];
  for (const e of earlier) {
    const other = await store.getImage(e.id);
    if (other && (await other.text()) === mine) out.push({ otherId: e.id, result: dupResult });
  }
  return out;
};

async function setup() {
  const store = new MemoryStore();
  const c = await createCampaign(store, { name: "Launch", rules: "Quote the post", endsAt: "2027-01-01" });
  const t = (m: number) => new Date(Date.UTC(2026, 11, 17, 10, m));
  const a = await submitProof(store, c.id, { name: "A", handle: "a", proofUrl: "https://x.com/a/1", image: img("X") }, checker(store), t(0));
  const b = await submitProof(store, c.id, { name: "B", handle: "@b", proofUrl: "https://x.com/b/1", image: img("X") }, checker(store), t(5));
  const d = await submitProof(store, c.id, { name: "D", handle: "d", proofUrl: "u", image: img("Y") }, checker(store), t(6));
  return { store, c, a, b, d, t };
}

describe("submissions", () => {
  it("flags a duplicate of an earlier submission and keeps both sides", async () => {
    const { store, a, b, d } = await setup();
    expect(a.status).toBe("pending");
    expect(b.status).toBe("flagged");
    expect(b.handle).toBe("@b");
    expect(d.status).toBe("pending");
    const all = await store.listSubmissions(a.campaignId);
    const aNow = (await store.getSubmission(a.id))!;
    expect(ownMatches(aNow, all)).toEqual([]); // the earlier submission is not flagged by the later match
    expect(laterMatches(aNow, all).map((m) => m.other.id)).toEqual([b.id]);
    expect(ownMatches(b, all).map((m) => m.other.id)).toEqual([a.id]);
  });
  it("requires a screenshot and an existing campaign", async () => {
    const { store, c } = await setup();
    await expect(submitProof(store, c.id, { name: "x", handle: "x", proofUrl: "" }, checker(store))).rejects.toThrow(/screenshot/);
    await expect(submitProof(store, "nope", { name: "x", handle: "x", proofUrl: "", image: img("Z") }, checker(store))).rejects.toThrow(/not found/);
  });
});

describe("status transitions", () => {
  it("approve / reject (reason required) / redo request", async () => {
    const { store, a, b, d } = await setup();
    expect((await review(store, a.id, "approve")).status).toBe("approved");
    await expect(review(store, b.id, "reject", "  ")).rejects.toThrow(/reason/);
    const r = await review(store, b.id, "reject", "Same screenshot as another contributor");
    expect(r.status).toBe("rejected");
    expect(r.reason).toBe("Same screenshot as another contributor");
    expect((await review(store, d.id, "redo", "Show the quote")).status).toBe("redo-requested");
    expect(allowedActions((await store.getSubmission(a.id))!)).not.toContain("approve");
  });
});

describe("one redo", () => {
  it("a rejected contributor can redo exactly once; the redo replaces the proof and re-runs the check", async () => {
    const { store, b, t } = await setup();
    await review(store, b.id, "reject", "duplicate");
    expect(canRedo((await store.getSubmission(b.id))!)).toBe(true);
    const r = await submitRedo(store, b.id, { proofUrl: "https://x.com/b/2", image: img("NEW") }, checker(store), t(30));
    expect(r.redoCount).toBe(1);
    expect(r.status).toBe("pending");
    expect(r.proofUrl).toBe("https://x.com/b/2");
    expect(r.matches).toEqual([]);
    expect(await (await store.getImage(b.id))!.text()).toBe("NEW");
    await review(store, b.id, "reject", "still wrong");
    await expect(submitRedo(store, b.id, { proofUrl: "", image: img("Q") }, checker(store))).rejects.toThrow(/already used/);
    expect(allowedActions((await store.getSubmission(b.id))!)).not.toContain("redo");
  });
  it("a redo is not possible while pending/approved", async () => {
    const { store, a, d } = await setup();
    await expect(submitRedo(store, d.id, { proofUrl: "", image: img("Q") }, checker(store))).rejects.toThrow(/only possible/);
    await review(store, a.id, "approve");
    await expect(submitRedo(store, a.id, { proofUrl: "", image: img("Q") }, checker(store))).rejects.toThrow(/only possible/);
  });
  it("a redo can be flagged again", async () => {
    const { store, a, d, t } = await setup();
    await review(store, d.id, "redo", "");
    const r = await submitRedo(store, d.id, { proofUrl: "", image: img("X") }, checker(store), t(40));
    expect(r.status).toBe("flagged");
    expect(r.matches.length).toBe(2);
    expect(r.matches.map((m) => m.otherId)).toContain(a.id);
  });
});
