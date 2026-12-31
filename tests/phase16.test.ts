import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, applyDifference, differenceLevel, type CompareResult, type DifferenceResult } from "../src/engine/index";
import { MemoryStore } from "../src/data/store";
import { createCampaign, inQueueFilter, ownMatches, shortVerdictLabel, submissionVerdict, submitProof, verdictLabel, verdictWord, type Checker } from "../src/data/logic";
import { exportRows } from "../src/data/csv";

const cfg = DEFAULT_CONFIG;
// 400 body tiles, 80 status-bar tiles: 0.5% = 2 tiles, 20% = 80 tiles; bar 5% = 4 tiles, 50% = 40 tiles
const ok = { aligned: true, bodyTiles: 400, bodyDiffer: 0, barTiles: 80, barDiffer: 0 };
const on = { diffSamePost: true };
const lvl = (m: Partial<typeof ok>) => differenceLevel({ ...ok, ...m }, on).verdict;

describe("Phase 1.6 fallback: the shipped default is the Phase 1.5 rule", () => {
  it("diffSamePost is off, so a pair with clear differences stays Needs a look", () => {
    expect(cfg.diffSamePost).toBe(false);
    expect(differenceLevel({ ...ok, bodyDiffer: 200, barDiffer: 60 })).toEqual({ verdict: "needs-a-look", reason: "body-differs" });
    expect(differenceLevel(ok).verdict).toBe("likely-copy");
  });
});

describe("Phase 1.6 rule (differenceLevel, diffSamePost on)", () => {
  it("Likely copy is unchanged", () => {
    expect(lvl({})).toBe("likely-copy");
    expect(lvl({ bodyDiffer: 4 })).toBe("likely-copy"); // 1.0%
    expect(lvl({ barTiles: cfg.diffBarMinTiles })).toBe("likely-copy");
  });
  it("not aligned or under 25 body tiles -> Needs a look, whatever the differences", () => {
    expect(lvl({ aligned: false, bodyDiffer: 300, barDiffer: 80 })).toBe("needs-a-look");
    expect(lvl({ bodyTiles: 24, bodyDiffer: 20, barDiffer: 80 })).toBe("needs-a-look");
    expect(lvl({ bodyTiles: 25, bodyDiffer: 20, barDiffer: 80 })).toBe("same-post");
  });
  it("(a) body <= 0.5% and <= 50% of the status bar differs -> Needs a look (e.g. a clock-only edit)", () => {
    expect(lvl({ bodyDiffer: 2, barDiffer: 40 })).toBe("needs-a-look");
    expect(lvl({ bodyDiffer: 2, barDiffer: 41 })).toBe("same-post");
    expect(lvl({ bodyDiffer: 0, barDiffer: 1 })).toBe("needs-a-look");
  });
  it("(a) body <= 0.5% and status bar unreadable -> Needs a look; above 0.5% -> Same post", () => {
    expect(lvl({ bodyDiffer: 2, barTiles: 3, barDiffer: 0 })).toBe("needs-a-look");
    expect(lvl({ bodyDiffer: 3, barTiles: 3, barDiffer: 0 })).toBe("same-post");
    expect(lvl({ bodyDiffer: 3, barTiles: 0, barDiffer: 0 })).toBe("same-post");
  });
  it("(b) status bar readable, bar <= 5% and body <= 20% -> Needs a look", () => {
    expect(lvl({ bodyDiffer: 80, barDiffer: 4 })).toBe("needs-a-look");
    expect(lvl({ bodyDiffer: 81, barDiffer: 0 })).toBe("same-post");
    expect(lvl({ bodyDiffer: 3, barDiffer: 5 })).toBe("same-post");
    expect(lvl({ bodyDiffer: 10, barDiffer: 0 })).toBe("needs-a-look");
  });
  it("keeps the Phase 1.5 reason for Needs a look and says same-post otherwise", () => {
    expect(differenceLevel({ ...ok, barDiffer: 1 }, on).reason).toBe("status-bar-differs");
    expect(differenceLevel({ ...ok, bodyDiffer: 10 }, on).reason).toBe("body-differs");
    expect(differenceLevel({ ...ok, barTiles: 2 }, on).reason).toBe("status-bar-missing");
    expect(differenceLevel({ ...ok, bodyDiffer: 200, barDiffer: 60 }, on)).toEqual({ verdict: "same-post", reason: "same-post" });
  });
  it("boundaries are exact for awkward tile counts (no floating-point drift)", () => {
    // 0.5% of 600 = 3; 20% of 35 = 7; 5% of 20 = 1; 50% of 7 = 3.5
    expect(lvl({ bodyTiles: 600, bodyDiffer: 3, barDiffer: 30 })).toBe("needs-a-look");
    expect(lvl({ bodyTiles: 35, bodyDiffer: 7, barTiles: 20, barDiffer: 1 })).toBe("needs-a-look");
    expect(lvl({ bodyTiles: 35, bodyDiffer: 8, barTiles: 20, barDiffer: 1 })).toBe("same-post");
    expect(lvl({ bodyTiles: 400, bodyDiffer: 1, barTiles: 7, barDiffer: 3 })).toBe("needs-a-look");
    expect(lvl({ bodyTiles: 400, bodyDiffer: 1, barTiles: 7, barDiffer: 4 })).toBe("same-post");
  });
  it("grey images unavailable -> Needs a look (never Same post)", () => {
    const r = { verdict: "needs-a-look", evidence: [] } as unknown as CompareResult;
    expect(applyDifference(r, undefined).verdict).toBe("needs-a-look");
    const d = { verdict: "same-post", reason: "same-post", aligned: true, body: { tiles: 400, differ: 200 }, bar: { tiles: 80, differ: 60, minScore: 0.1 }, areas: [], inliers: 50, overlap: 1, v: 1 } as DifferenceResult;
    expect(applyDifference(r, d).verdict).toBe("same-post");
  });
});

const res = (verdict: CompareResult["verdict"], c = 300) =>
  ({ verdict, isDuplicate: false, metrics: { contentInliers: c }, evidence: [`ev ${verdict}`], reasons: [] }) as unknown as CompareResult;

describe("Phase 1.6 data layer: Same post, different screenshot", () => {
  async function setup(results: CompareResult[]) {
    const st = new MemoryStore();
    const c = await createCampaign(st, { name: "C", rules: "", endsAt: "2027-03-31" });
    const first = await submitProof(st, c.id, { name: "A", handle: "a", proofUrl: "u", imageSrc: "/a.jpg" }, async () => [], new Date(Date.UTC(2026, 11, 20, 10, 0)));
    const check: Checker = async () => results.map((result) => ({ otherId: first.id, result }));
    const second = await submitProof(st, c.id, { name: "B", handle: "b", proofUrl: "u", imageSrc: "/b.jpg" }, check, new Date(Date.UTC(2026, 11, 20, 10, 5)));
    return { st, c, first, second, all: await st.listSubmissions(c.id) };
  }
  it("is not a flag: the submission stays pending, but the match is kept and shown", async () => {
    const { second, all } = await setup([res("same-post")]);
    expect(second.status).toBe("pending");
    expect(second.matches).toHaveLength(1);
    expect(submissionVerdict(second)).toBe("same-post");
    expect(ownMatches(second, all).map((m) => m.verdict)).toEqual(["same-post"]);
    expect(inQueueFilter(second, "same-post")).toBe(true);
    expect(inQueueFilter(second, "all")).toBe(true);
    expect(inQueueFilter(second, "pending")).toBe(true);
    expect(inQueueFilter(second, "needs-a-look")).toBe(false);
    expect(inQueueFilter(all.find((s) => s.name === "A")!, "same-post")).toBe(false);
  });
  it("a flag on the same submission wins over Same post", async () => {
    const { second } = await setup([res("same-post", 900), res("needs-a-look", 250)]);
    expect(second.status).toBe("flagged");
    expect(submissionVerdict(second)).toBe("needs-a-look");
    expect(inQueueFilter(second, "same-post")).toBe(false);
  });
  it("labels and CSV value", async () => {
    expect(verdictLabel("same-post", 4)).toBe("Same post, different screenshot (#4)");
    expect(shortVerdictLabel("same-post", 4)).toBe("Same post · #4");
    expect(verdictWord("same-post")).toBe("same post");
    const { all } = await setup([res("same-post")]);
    const rows = exportRows(all);
    expect(rows[1]!.slice(6, 10)).toEqual(["Same post, different screenshot (#1)", "vs #1: ev same-post", `#1 ${all.find((s) => s.name === "A")!.id} A @a (same post, different screenshot)`, "pending"]);
    expect(rows[0]![6]).toBe("Not flagged");
  });
});

describe("Phase 1.6 fallback: Needs a look sorted by strongest match", () => {
  const r = (body: [number, number] | null, bar: [number, number], inl: number) =>
    ({ verdict: "needs-a-look", metrics: { contentInliers: inl }, evidence: [], reasons: [],
      difference: body ? { aligned: true, body: { tiles: body[1], differ: body[0] }, bar: { tiles: bar[1], differ: bar[0] } } : { aligned: false, body: { tiles: 0, differ: 0 }, bar: { tiles: 0, differ: 0 } } }) as unknown as CompareResult;
  it("fewer differing content areas first, then status bar, then more matching features; not lined up last", async () => {
    const { compareMatchStrength, sortByStrongestMatch } = await import("../src/data/logic");
    expect(compareMatchStrength(r([2, 400], [0, 80], 100), r([20, 400], [0, 80], 900))).toBeLessThan(0);
    expect(compareMatchStrength(r([2, 400], [1, 80], 100), r([2, 400], [5, 80], 100))).toBeLessThan(0);
    expect(compareMatchStrength(r([2, 400], [1, 80], 500), r([2, 400], [1, 80], 100))).toBeLessThan(0);
    expect(compareMatchStrength(r(null, [0, 0], 900), r([300, 400], [80, 80], 10))).toBeGreaterThan(0);
    const st = new MemoryStore();
    const c = await createCampaign(st, { name: "C", rules: "", endsAt: "2027-03-31" });
    const first = await submitProof(st, c.id, { name: "A", handle: "a", proofUrl: "", imageSrc: "/a.jpg" }, async () => [], new Date(Date.UTC(2026, 11, 20, 10, 0)));
    const mk = (name: string, min: number, res: CompareResult) => submitProof(st, c.id, { name, handle: name, proofUrl: "", imageSrc: "/x.jpg" }, async () => [{ otherId: first.id, result: res }], new Date(Date.UTC(2026, 11, 20, 10, min)));
    await mk("weak", 1, r([200, 400], [40, 80], 300));
    await mk("strong", 2, r([1, 400], [2, 80], 250));
    await mk("unaligned", 3, r(null, [0, 0], 900));
    const all = await st.listSubmissions(c.id);
    const look = all.filter((s) => inQueueFilter(s, "needs-a-look"));
    expect(sortByStrongestMatch(look, all).map((s) => s.name)).toEqual(["strong", "weak", "unaligned"]);
  });
});
