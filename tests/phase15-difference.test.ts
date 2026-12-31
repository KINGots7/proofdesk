import { beforeAll, describe, expect, it } from "vitest";
import {
  DEFAULT_CONFIG,
  applyDifference,
  compare,
  decodeGrey,
  differenceCheck,
  differenceLevel,
  encodeGrey,
  estimateSimilarity,
  fingerprint,
  greyForDifference,
  init,
  type CompareResult,
  type DifferenceResult,
} from "../src/engine/index";
import { cropCopy, makeScreenshot, reencodeJpeg, rng } from "./fixtures";

const cfg = DEFAULT_CONFIG;
const ok = { aligned: true, bodyTiles: 400, bodyDiffer: 0, barTiles: 80, barDiffer: 0 };

describe("Phase 1.5 rule (differenceLevel)", () => {
  it("Likely copy only when the body and the status bar match", () => {
    expect(differenceLevel(ok)).toEqual({ verdict: "likely-copy", reason: "match" });
  });
  it("at most 1% of body tiles may differ", () => {
    expect(differenceLevel({ ...ok, bodyDiffer: 4 }).verdict).toBe("likely-copy"); // 4/400 = 1.0%
    expect(differenceLevel({ ...ok, bodyDiffer: 5 })).toEqual({ verdict: "needs-a-look", reason: "body-differs" });
  });
  it("one differing status-bar tile (e.g. an edited clock) -> Needs a look", () => {
    expect(differenceLevel({ ...ok, barDiffer: 1 })).toEqual({ verdict: "needs-a-look", reason: "status-bar-differs" });
  });
  it("status bar missing or unreadable (< 4 tiles) is never Likely copy", () => {
    expect(differenceLevel({ ...ok, barTiles: cfg.diffBarMinTiles - 1 })).toEqual({ verdict: "needs-a-look", reason: "status-bar-missing" });
    expect(differenceLevel({ ...ok, barTiles: 0 }).verdict).toBe("needs-a-look");
    expect(differenceLevel({ ...ok, barTiles: cfg.diffBarMinTiles }).verdict).toBe("likely-copy");
  });
  it("not aligned or too few body tiles -> Needs a look", () => {
    expect(differenceLevel({ ...ok, aligned: false }).reason).toBe("not-aligned");
    expect(differenceLevel({ ...ok, bodyTiles: cfg.diffBodyMinTiles - 1 }).reason).toBe("too-few-body-tiles");
  });
});

describe("RANSAC similarity (estimateAffinePartial2D replacement)", () => {
  it("recovers scale + rotation + shift with 30% outliers", () => {
    const r = rng(7);
    const n = 200;
    const src = new Float64Array(n * 2);
    const dst = new Float64Array(n * 2);
    const s = 1.37, th = 0.05, a = s * Math.cos(th), b = s * Math.sin(th), tx = 12.5, ty = -40;
    for (let i = 0; i < n; i++) {
      const x = r() * 585, y = r() * 1200;
      src[2 * i] = x;
      src[2 * i + 1] = y;
      const out = i % 10 < 3;
      dst[2 * i] = out ? r() * 585 : a * x - b * y + tx + (r() - 0.5);
      dst[2 * i + 1] = out ? r() * 1200 : b * x + a * y + ty + (r() - 0.5);
    }
    const est = estimateSimilarity(src, dst, 3)!;
    expect(est.inliers).toBeGreaterThanOrEqual(135);
    expect(est.inliers).toBeLessThanOrEqual(145);
    const [ea, eb, etx, ety] = est.model;
    expect(ea).toBeCloseTo(a, 2);
    expect(eb).toBeCloseTo(b, 2);
    expect(Math.abs(etx - tx)).toBeLessThan(1);
    expect(Math.abs(ety - ty)).toBeLessThan(1);
  });
  it("returns null for fewer than two points", () => {
    expect(estimateSimilarity(new Float64Array(2), new Float64Array(2), 3)).toBeNull();
  });
});

describe("second stage on images", () => {
  beforeAll(async () => {
    await init();
  });
  const orig = makeScreenshot({ content: 11, chrome: 3 });

  it("keeps a 585 px wide greyscale image; storage form round-trips losslessly", async () => {
    const g = greyForDifference(orig);
    expect(g.width).toBe(585);
    expect(g.height).toBe(Math.round((1170 * 585) / 540));
    const bytes = await encodeGrey(g);
    expect(bytes.length).toBeLessThan(g.data.length);
    const back = await decodeGrey(bytes);
    expect(back.width).toBe(g.width);
    expect(back.height).toBe(g.height);
    expect(Buffer.from(back.data).equals(Buffer.from(g.data))).toBe(true);
    await expect(decodeGrey(new Uint8Array(20))).rejects.toThrow();
  });

  it("recompressed + resized copy -> Likely copy", async () => {
    const copy = await cropCopy(orig, {}, { scale: 0.8, quality: 70 });
    const d = differenceCheck(greyForDifference(orig), greyForDifference(copy));
    expect(d.aligned).toBe(true);
    expect(d.bar.tiles).toBeGreaterThanOrEqual(cfg.diffBarMinTiles);
    expect(d.verdict).toBe("likely-copy");
    expect(d.areas.filter((x) => x.part === "status-bar")).toEqual([]);
  });

  it("copy with only the status bar edited -> Needs a look, differing area marked in the status bar", async () => {
    const edited = makeScreenshot({ content: 11, chrome: 99 });
    const d = differenceCheck(greyForDifference(orig), greyForDifference(await reencodeJpeg(edited, 90)));
    expect(d.verdict).toBe("needs-a-look");
    expect(d.reason).toBe("status-bar-differs");
    const bar = d.areas.filter((x) => x.part === "status-bar");
    expect(bar.length).toBeGreaterThan(0);
    for (const a of bar) expect(a.a.y).toBeLessThan(0.06);
  });

  it("status bar cropped off -> never Likely copy", async () => {
    const cropped = await cropCopy(orig, { top: 0.08 }, { quality: 90 });
    const d = differenceCheck(greyForDifference(orig), greyForDifference(cropped));
    expect(d.aligned).toBe(true);
    expect(d.verdict).toBe("needs-a-look");
    expect(["status-bar-missing", "status-bar-differs"]).toContain(d.reason);
  });

  it("different content in the same layout -> Needs a look with body areas marked", async () => {
    const other = makeScreenshot({ content: 12, chrome: 3 });
    const d = differenceCheck(greyForDifference(orig), greyForDifference(other));
    expect(d.verdict).toBe("needs-a-look");
    if (d.aligned) expect(d.areas.some((x) => x.part === "body")).toBe(true);
  });
});

describe("applyDifference (second stage sets the level of flagged pairs only)", () => {
  beforeAll(async () => {
    await init();
  });
  const likely: DifferenceResult = { v: 1, verdict: "likely-copy", reason: "match", aligned: true, inliers: 500, body: { tiles: 400, differ: 0 }, bar: { tiles: 80, differ: 0, minScore: 0.97 }, areas: [], overlap: 1 };
  const look: DifferenceResult = { ...likely, verdict: "needs-a-look", reason: "status-bar-differs", bar: { tiles: 80, differ: 6, minScore: 0.3 } };
  let flagged: CompareResult;
  let clean: CompareResult;
  beforeAll(() => {
    const a = fingerprint(makeScreenshot({ content: 21, chrome: 1 }));
    flagged = compare(a, a);
    clean = compare(a, fingerprint(makeScreenshot({ content: 22, chrome: 2, dark: true })));
  });

  it("a flagged pair takes the second stage's level; the first stage's level is kept as stage1Verdict", () => {
    expect(flagged.verdict).not.toBe("not-flagged");
    const r1 = applyDifference(flagged, look);
    expect(r1.verdict).toBe("needs-a-look");
    expect(r1.stage1Verdict).toBe(flagged.verdict);
    expect(r1.difference).toBe(look);
    expect(r1.evidence[0]).toMatch(/difference check/);
    expect(r1.evidence[1]).toMatch(/status bar differs/);
    expect(applyDifference({ ...flagged, verdict: "needs-a-look" }, likely).verdict).toBe("likely-copy");
  });
  it("never touches a pair the first stage did not flag", () => {
    expect(clean.verdict).toBe("not-flagged");
    expect(applyDifference(clean, likely)).toBe(clean);
  });
  it("no grey images available -> Needs a look, never Likely copy", () => {
    const r = applyDifference(flagged, undefined);
    expect(r.verdict).toBe("needs-a-look");
    expect(r.evidence[0]).toMatch(/not run/);
  });
});
