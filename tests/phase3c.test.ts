import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, applyRescue, isRescueCandidate, rescueApplies, type CompareResult, type DifferenceResult } from "../src/engine/index";
import { MemoryStore } from "../src/data/store";
import { checkStoredSubmission, createCampaign, isChecked, recheckSubmission, submitProof, submissionVerdict, type Checker } from "../src/data/logic";

const cfg = DEFAULT_CONFIG;
const ok = { aligned: true, bodyTiles: 400, bodyDiffer: 4 };

describe("Phase 3C rescue rule (rescueApplies)", () => {
  it("the only new threshold is rescueMinInliers (150 in Phase 3C, 40 in Phase 3D); the others are the existing body-tile values", () => {
    expect(cfg.rescueMinInliers).toBe(40);
    expect(cfg.diffBodyMinTiles).toBe(25);
    expect(cfg.diffBodyMaxDifferFrac).toBe(0.01);
    expect(cfg.minStripSpread).toBe(6);
    expect(cfg.contentMatch).toBe(220);
  });
  it("needs >= rescueMinInliers inliers, aligned, >= 25 body tiles and <= 1% differing", () => {
    expect(rescueApplies(40, ok)).toBe(true);
    expect(rescueApplies(39, ok)).toBe(false);
    expect(rescueApplies(149, ok, { rescueMinInliers: 150 })).toBe(false);
    expect(rescueApplies(500, { ...ok, aligned: false })).toBe(false);
    expect(rescueApplies(500, { ...ok, bodyTiles: 24, bodyDiffer: 0 })).toBe(false);
    expect(rescueApplies(500, { ...ok, bodyTiles: 25, bodyDiffer: 0 })).toBe(true);
    expect(rescueApplies(500, { ...ok, bodyDiffer: 5 })).toBe(false); // 1.25%
    expect(rescueApplies(500, undefined)).toBe(false);
  });
});

const first = (verdict: CompareResult["verdict"], c: number, s = 5): CompareResult =>
  ({ verdict, outcome: "not-duplicate", isDuplicate: false, evidence: ["e"], flags: [], reasons: [], metrics: { contentInliers: c, stripSpread: s, hashDistance: 17 } } as unknown as CompareResult);
const diff = (m: Partial<{ aligned: boolean; tiles: number; differ: number }>): DifferenceResult => ({
  v: 1, verdict: "needs-a-look", reason: "status-bar-missing", aligned: m.aligned ?? true, inliers: 300,
  body: { tiles: m.tiles ?? 400, differ: m.differ ?? 0 }, bar: { tiles: 0, differ: 0, minScore: null }, areas: [], overlap: 0.86,
});

describe("Phase 3C applyRescue", () => {
  it("a not-flagged pair with 511 inliers in 5 strips and a clean body becomes Needs a look, never Likely copy", () => {
    const r = applyRescue(first("not-flagged", 511), diff({}));
    expect(r).toMatchObject({ verdict: "needs-a-look", rescued: true, stage1Verdict: "not-flagged" });
    expect(r.evidence[1]).toMatch(/511 matching features but only in 5 of 10 strips/);
    expect(isRescueCandidate(first("not-flagged", 511))).toBe(true);
  });
  it("stays not-flagged when the rule does not hold or the grey images are missing", () => {
    expect(applyRescue(first("not-flagged", 511), diff({ differ: 40 })).verdict).toBe("not-flagged");
    expect(applyRescue(first("not-flagged", 511), diff({ aligned: false })).verdict).toBe("not-flagged");
    expect(applyRescue(first("not-flagged", 39), diff({})).verdict).toBe("not-flagged");
    expect(applyRescue(first("not-flagged", 511), undefined).verdict).toBe("not-flagged");
    expect(isRescueCandidate(first("not-flagged", 39))).toBe(false);
  });
  it("never touches a pair the first stage flagged", () => {
    const f = first("needs-a-look", 300, 8);
    expect(applyRescue(f, diff({}))).toBe(f);
    expect(isRescueCandidate(f)).toBe(false);
  });
});

describe("Phase 3C: Not checked yet, Run check again", () => {
  const match = (verdict: CompareResult["verdict"]) => ({ verdict } as CompareResult);
  it("checked is false until the check really ran; demo proofs (no field) count as checked", async () => {
    const st = new MemoryStore();
    const c = await createCampaign(st, { name: "t", rules: "", endsAt: "2027-01-31T00:00:00Z" });
    const none: Checker = async () => [];
    const withImage = await submitProof(st, c.id, { name: "a", handle: "a", proofUrl: "https://x.com/a", image: new Blob(["x"]) }, none);
    const linkOnly = await submitProof(st, c.id, { name: "b", handle: "b", proofUrl: "https://x.com/b", imageSrc: "/x.jpg" }, none);
    expect(isChecked(withImage)).toBe(true);
    expect(isChecked(linkOnly)).toBe(false);
    expect(isChecked({ ...withImage, checked: undefined })).toBe(true);
    expect(isChecked({ ...withImage, checked: false })).toBe(false);
  });
  it("Run check again re-checks one proof with the current checker; the other proofs keep their old result", async () => {
    const st = new MemoryStore();
    const c = await createCampaign(st, { name: "t", rules: "", endsAt: "2027-01-31T00:00:00Z" });
    const t0 = new Date("2026-12-31T09:00:00Z");
    const oldCheck: Checker = async () => [];
    const a = await submitProof(st, c.id, { name: "a", handle: "a", proofUrl: "https://x.com/a", image: new Blob(["a"]) }, oldCheck, t0);
    const b = await submitProof(st, c.id, { name: "b", handle: "b", proofUrl: "https://x.com/b", image: new Blob(["b"]) }, oldCheck, new Date(t0.getTime() + 60_000));
    const c3 = await submitProof(st, c.id, { name: "c", handle: "c", proofUrl: "https://x.com/c", image: new Blob(["c"]) }, oldCheck, new Date(t0.getTime() + 120_000));
    // the new engine finds b and c copies of a; only b is re-checked
    const newCheck: Checker = async (sub, earlier) => earlier.filter((e) => e.id === a.id).map((e) => ({ otherId: e.id, result: match("needs-a-look") }));
    const b2 = await recheckSubmission(st, b.id, newCheck);
    expect(b2).toMatchObject({ status: "flagged", checked: true });
    expect(submissionVerdict(b2)).toBe("needs-a-look");
    expect((await st.getSubmission(c3.id))!).toMatchObject({ status: "pending", matches: [] }); // old result kept
    expect((await st.getSubmission(a.id))!.matches).toEqual([]);
    // a decided proof keeps its decision when re-checked
    await st.putSubmission({ ...(await st.getSubmission(c3.id))!, status: "approved" });
    const all = await st.listSubmissions(c.id);
    expect((await checkStoredSubmission(st, all.find((x) => x.id === c3.id)!, all, newCheck)).status).toBe("approved");
  });
});

// The new crop set's images are not committed; this runs only where it was generated.
const SP4 = "eval/samepost4/images";
describe.skipIf(!existsSync(`${SP4}/s20u02.jpg`))("Phase 3C end to end on a crop with a large blurry image (local set only)", () => {
  it("compareTwoStage: a 16% bottom crop (938 inliers in 4 strips) is Needs a look after the rescue; a 27% top crop (35 inliers) stays a known miss", async () => {
    const { init } = await import("../src/engine/index");
    const { fingerprint } = await import("../src/engine/fingerprint");
    const { loadImageFile } = await import("../src/engine/node");
    const { compareTwoStage } = await import("../src/lib/ocr");
    await init();
    const pair = async (a: string, b: string) => {
      const A = await loadImageFile(`${SP4}/${a}.jpg`);
      const B = await loadImageFile(`${SP4}/${b}.jpg`);
      return compareTwoStage(fingerprint(A), fingerprint(B), { a: async () => A, b: async () => B });
    };
    const bottom = await pair("s20u22", "s20u22_a");
    expect(bottom).toMatchObject({ verdict: "needs-a-look", rescued: true, stage1Verdict: "not-flagged" });
    // known limit (reported in docs/eval-results.md, Phase 3C): under rescueMinInliers content inliers, the rule does not apply
    const top = await pair("s20u02", "s20u02_a");
    expect(top.metrics.contentInliers).toBeLessThan(cfg.rescueMinInliers);
    expect(top.verdict).toBe("not-flagged");
  }, 60_000);
});
