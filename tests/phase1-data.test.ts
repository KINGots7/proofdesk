import { describe, expect, it } from "vitest";
import { MemoryStore } from "../src/data/store";
import {
  QUEUE_FILTERS, contributorStatus, laterMatches, submitRedo, createCampaign, inQueueFilter, ownMatches, review, submissionNumbers, submissionVerdict, submitProof, shortVerdictLabel, verdictLabel, verdictOf, type Checker,
} from "../src/data/logic";
import type { CompareResult } from "../src/engine/types";

const res = (verdict: CompareResult["verdict"], c = 300, evidence: string[] = []) =>
  ({ verdict, isDuplicate: verdict === "likely-copy", outcome: verdict === "likely-copy" ? "same-image" : "not-duplicate", metrics: { contentInliers: c }, evidence, reasons: [] }) as unknown as CompareResult;
/** A clock-downgraded feature match, as compare() returns it: outcome cleared, verdict needs-a-look. */
const clockDowngraded = res("needs-a-look", 260, ["260 matching features", "matching areas: 7 of 10 strips", "different status-bar clocks 2:14 vs 9:10 (feature match kept for review)"]);

/** Checker from a table: image text -> { earlier image text: result }. */
const tableChecker = (store: MemoryStore, table: Record<string, Record<string, CompareResult>>): Checker => async (_s, earlier, image) => {
  const mine = image ? await image.text() : "";
  const out = [];
  for (const e of earlier) {
    const other = (await (await store.getImage(e.id))?.text()) ?? "";
    const r = table[mine]?.[other];
    if (r && r.verdict !== "not-flagged") out.push({ otherId: e.id, result: r });
  }
  return out;
};

async function campaign(table: Record<string, Record<string, CompareResult>>, images: string[]) {
  const store = new MemoryStore();
  const c = await createCampaign(store, { name: "Launch", rules: "", endsAt: "2027-01-01" });
  const subs = [];
  for (let i = 0; i < images.length; i++)
    subs.push(await submitProof(store, c.id, { name: `P${i}`, handle: `p${i}`, proofUrl: "u", image: new Blob([images[i]!]) }, tableChecker(store, table), new Date(Date.UTC(2026, 11, 20, 10, i))));
  return { store, c, subs };
}

describe("clock-downgraded matches stay in the review queue as Needs a look", () => {
  it("is flagged (not auto-cleared), shown under the Needs a look filter, with the clock reason", async () => {
    const { store, c, subs } = await campaign({ B: { A: clockDowngraded } }, ["A", "B"]);
    const [a, b] = subs;
    expect(a!.status).toBe("pending");
    expect(b!.status).toBe("flagged");
    expect(submissionVerdict(b!)).toBe("needs-a-look");
    const all = await store.listSubmissions(c.id);
    expect(inQueueFilter(b!, "needs-a-look")).toBe(true);
    expect(inQueueFilter(b!, "likely-copy")).toBe(false);
    expect(inQueueFilter(b!, "pending")).toBe(false);
    expect(ownMatches(b!, all)[0]!.ref.result.evidence.some((t) => /different status-bar clocks 2:14 vs 9:10 \(feature match kept for review\)/.test(t))).toBe(true);
  });
  it("the contributor's status page shows Pending for both verdict levels, and decisions as they are", async () => {
    const { store, subs } = await campaign({ B: { A: clockDowngraded }, C: { A: res("likely-copy", 800) } }, ["A", "B", "C"]);
    expect(subs.map(contributorStatus)).toEqual(["pending", "pending", "pending"]);
    expect(subs[2]!.status).toBe("flagged");
    expect(contributorStatus(await review(store, subs[1]!.id, "reject", "Same screenshot as #1"))).toBe("rejected");
  });
  it("a submission is flagged only by its own (earlier) matches: the matched original stays pending", async () => {
    const { subs } = await campaign({ B: { A: res("likely-copy", 900) } }, ["A", "B"]);
    expect(subs[0]!.status).toBe("pending");
    expect(subs[1]!.status).toBe("flagged");
  });
});

describe("verdict labels and numbers", () => {
  it("numbers submissions oldest first and labels Likely copy of #N", async () => {
    const { store, c, subs } = await campaign({ C: { A: res("likely-copy", 900), B: clockDowngraded } }, ["A", "B", "C"]);
    const all = await store.listSubmissions(c.id);
    const num = submissionNumbers(all);
    expect(subs.map((s) => num.get(s.id))).toEqual([1, 2, 3]);
    const ms = ownMatches(subs[2]!, all);
    expect(ms.map((m) => m.verdict)).toEqual(["likely-copy", "needs-a-look"]); // strongest first
    expect(verdictLabel(ms[0]!.verdict, num.get(ms[0]!.other.id))).toBe("Likely copy of #1");
    expect(verdictLabel(ms[1]!.verdict, num.get(ms[1]!.other.id))).toBe("Needs a look: possible copy of #2");
    expect(verdictLabel("needs-a-look")).toBe("Needs a look");
    expect(shortVerdictLabel("likely-copy", 1)).toBe("Likely copy · #1");
    expect(shortVerdictLabel("needs-a-look", 2)).toBe("Needs a look · #2");
    expect(verdictLabel("not-flagged")).toBe("Not flagged");
  });
  it("old stored results without a verdict count as Needs a look (never silently cleared)", () => {
    expect(verdictOf({ isDuplicate: true } as unknown as CompareResult)).toBe("needs-a-look");
    expect(verdictOf({ isDuplicate: false } as unknown as CompareResult)).toBe("not-flagged");
  });
  it("queue filters partition the submissions", async () => {
    const { store, c } = await campaign({ B: { A: clockDowngraded }, C: { A: res("likely-copy", 900) } }, ["A", "B", "C", "D"]);
    const all = await store.listSubmissions(c.id);
    const counts = Object.fromEntries(QUEUE_FILTERS.map((f) => [f, all.filter((s) => inQueueFilter(s, f)).length]));
    expect(counts).toEqual({ all: 4, "likely-copy": 1, "needs-a-look": 1, pending: 2, approved: 0, rejected: 0, "redo-requested": 0, "same-post": 0 });
  });
});

describe("redo and the later-only rule", () => {
  it("a redo drops later submissions' matches against the replaced image and is checked as the latest submission", async () => {
    // B matched A; A is rejected and redoes with a new image "A2" that matches nobody
    const { store, c, subs } = await campaign({ B: { A: res("likely-copy", 900) } }, ["A", "B"]);
    const [a, b] = subs;
    expect(b!.status).toBe("flagged");
    await review(store, a!.id, "reject", "Wrong post");
    const a2 = await submitRedo(store, a!.id, { proofUrl: "u2", image: new Blob(["A2"]) }, tableChecker(store, {}), new Date(Date.UTC(2026, 11, 20, 12)));
    expect(a2.status).toBe("pending");
    const bNow = (await store.getSubmission(b!.id))!;
    expect(bNow.matches).toEqual([]);
    expect(bNow.status).toBe("pending"); // was flagged only by the replaced image
    const all = await store.listSubmissions(c.id);
    expect(laterMatches(a2, all)).toEqual([]);
    expect(submissionNumbers(all).get(a2.id)).toBe(2); // the redo is now the latest submission
  });
  it("decisions already taken on the other submission are kept", async () => {
    const { store, subs } = await campaign({ B: { A: res("likely-copy", 900) } }, ["A", "B"]);
    await review(store, subs[1]!.id, "reject", "Same screenshot as #1");
    await review(store, subs[0]!.id, "redo", "");
    await submitRedo(store, subs[0]!.id, { proofUrl: "u2", image: new Blob(["A2"]) }, tableChecker(store, {}), new Date(Date.UTC(2026, 11, 20, 12)));
    expect((await store.getSubmission(subs[1]!.id))!.status).toBe("rejected");
  });
});
