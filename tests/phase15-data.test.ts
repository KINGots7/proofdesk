import { describe, expect, it } from "vitest";
import { MemoryStore } from "../src/data/store";
import { submissionVerdict, submitProof, createCampaign, type Checker } from "../src/data/logic";
import type { CompareResult } from "../src/engine/types";

describe("Phase 1.5 data layer", () => {
  it("stores one grey image per proof and can delete submissions", async () => {
    const st = new MemoryStore();
    await st.putGrey("s1", new Uint8Array([1, 2, 3]));
    expect(Array.from((await st.getGrey("s1"))!)).toEqual([1, 2, 3]);
    expect(await st.getGrey("nope")).toBeUndefined();
    const c = await createCampaign(st, { name: "C", rules: "", endsAt: "2027-03-31" });
    const s = await submitProof(st, c.id, { name: "A", handle: "a", proofUrl: "", imageSrc: "/x.jpg" }, async () => []);
    await st.deleteSubmission(s.id);
    expect(await st.listSubmissions(c.id)).toEqual([]);
  });

  it("the queue shows the second stage's level (a first-stage Likely copy downgraded to Needs a look stays flagged)", async () => {
    const st = new MemoryStore();
    const c = await createCampaign(st, { name: "C", rules: "", endsAt: "2027-03-31" });
    const first = await submitProof(st, c.id, { name: "A", handle: "a", proofUrl: "", imageSrc: "/a.jpg" }, async () => []);
    const r = { verdict: "needs-a-look", stage1Verdict: "likely-copy", isDuplicate: true, metrics: { contentInliers: 900 } } as unknown as CompareResult;
    const check: Checker = async () => [{ otherId: first.id, result: r }];
    const second = await submitProof(st, c.id, { name: "B", handle: "b", proofUrl: "", imageSrc: "/b.jpg" }, check);
    expect(second.status).toBe("flagged");
    expect(submissionVerdict(second)).toBe("needs-a-look");
  });
});
