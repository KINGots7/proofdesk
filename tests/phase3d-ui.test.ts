import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CompareResult, DifferenceResult } from "../src/engine/index";
import { IDENTICAL_NO_BAR, contentDiffersText, isIdenticalNoBar, signalStates, technicalEvidence } from "../src/components/wording";
import { TechnicalDetails, VerdictIntro, WhatsDifferent } from "../src/components/verdict";
import { COPIED_LABEL, COPY_LABEL, CopyLinkRow, copyText } from "../src/components/CopyLink";

const diff = (m: Partial<{ aligned: boolean; tiles: number; differ: number; barTiles: number; reason: DifferenceResult["reason"] }>): DifferenceResult => ({
  v: 1, verdict: "needs-a-look", reason: m.reason ?? "status-bar-missing", aligned: m.aligned ?? true, inliers: 300,
  body: { tiles: m.tiles ?? 400, differ: m.differ ?? 0 }, bar: { tiles: m.barTiles ?? 0, differ: 0, minScore: null }, areas: [], overlap: 0.86,
});
const result = (o: Partial<CompareResult> & { c?: number; s?: number; h?: number }): CompareResult => ({
  verdict: "needs-a-look", outcome: "not-duplicate", isDuplicate: false, flags: [], vetoedFlags: [], reasons: [],
  evidence: ["difference check: 0 of 400 content areas differ (0.0%)", "status bar not visible in both images (cannot be Likely copy)", "511 matching features", "511 matching features"],
  metrics: { contentInliers: o.c ?? 511, stripSpread: o.s ?? 5, hashDistance: o.h ?? 17, phashDistance: 18, dhashDistance: 17, goodMatches: 900 },
  matches: { regions: [] }, ...o,
} as unknown as CompareResult);

describe("Phase 3D wording: case 1 (identical content, status bar missing)", () => {
  it("uses the reviewer's sentence, keeps Needs a look, and drops the grey intro and the 'cannot be a Likely copy' line", () => {
    const r = result({ difference: diff({ differ: 4 }) }); // 1.0%
    expect(isIdenticalNoBar(r)).toBe(true);
    const intro = renderToStaticMarkup(createElement(VerdictIntro, { r, extra: "Submit order does not tell." }));
    expect(intro.replace(/&#x27;/g, "'")).toContain(IDENTICAL_NO_BAR);
    expect(intro).not.toContain("Weaker or conflicting");
    expect(intro).not.toContain("Submit order");
    const wd = renderToStaticMarkup(createElement(WhatsDifferent, { r }));
    expect(wd).not.toContain("cannot be a Likely copy");
    expect(IDENTICAL_NO_BAR).toBe("The visible content is identical. The status bar was cropped out or isn't visible, so we can't confirm it's the same file. Check both contributors.");
  });
  it("does not apply with a visible status bar, > 1% differing, unaligned, or a Likely copy", () => {
    expect(isIdenticalNoBar(result({ difference: diff({ barTiles: 12, reason: "status-bar-differs" }) }))).toBe(false);
    expect(isIdenticalNoBar(result({ difference: diff({ differ: 5 }) }))).toBe(false);
    expect(isIdenticalNoBar(result({ difference: diff({ aligned: false, reason: "not-aligned" }) }))).toBe(false);
    expect(isIdenticalNoBar(result({ verdict: "likely-copy", difference: diff({ barTiles: 12, reason: "match" }) }))).toBe(false);
    expect(isIdenticalNoBar(result({}))).toBe(false);
  });
});

describe("Phase 3D wording: case 2 (more than 1% differs)", () => {
  it("says how much differs in plain words", () => {
    expect(contentDiffersText(diff({ tiles: 577, differ: 90 }))).toBe("About 16% of the visible content is different between the two screenshots: 90 of 577 areas.");
    expect(contentDiffersText(diff({ tiles: 400, differ: 5 }))).toBe("Just over 1% of the visible content is different between the two screenshots: 5 of 400 areas.");
    expect(contentDiffersText(diff({ tiles: 100, differ: 30 }))).toMatch(/^About 30% \(about 1 in 3\) of the visible/);
    expect(contentDiffersText(diff({ tiles: 100, differ: 60 }))).toMatch(/^About 60% \(more than half\)/);
    expect(contentDiffersText(diff({ tiles: 400, differ: 4 }))).toBeUndefined();
    expect(contentDiffersText(diff({ aligned: false }))).toBeUndefined();
    const wd = renderToStaticMarkup(createElement(WhatsDifferent, { r: result({ difference: diff({ tiles: 577, differ: 90, barTiles: 12, reason: "body-differs" }) }) }));
    expect(wd).toContain("About 16% of the visible content is different");
  });
});

describe("Phase 3D Signals: no 'no' beside a value that meets its rule", () => {
  it("511 inliers in 5 of 10 strips: content is 'yes, but only in 5 of 10 strips'; strips below the rule are 'no'", () => {
    const st = signalStates(result({ c: 511, s: 5 }));
    expect(st.content).toEqual({ state: "partly", text: "◐ yes, but only in 5 of 10 strips" });
    expect(st.spread.state).toBe("no");
    expect(st.hash.state).toBe("no");
  });
  it("8 strips but only 90 inliers: strips 'yes, but only 90 matching features'", () => {
    const st = signalStates(result({ c: 90, s: 8 }));
    expect(st.spread.text).toBe("◐ yes, but only 90 matching features");
    expect(st.content.state).toBe("no");
  });
  it("a flagged pair shows matched", () => {
    const st = signalStates(result({ c: 400, s: 9, h: 2, flags: ["hash", "content-match"] as CompareResult["flags"] }));
    expect([st.hash.state, st.content.state, st.spread.state]).toEqual(["matched", "matched", "matched"]);
  });
});

describe("Phase 3D Technical details", () => {
  it("is a closed <details>, with Evidence and Signals inside, and no duplicate evidence lines", () => {
    const r = result({ difference: diff({}) });
    const html = renderToStaticMarkup(createElement(TechnicalDetails, { r, whatsDifferentShown: true, signals: createElement("table", null) }));
    expect(html.startsWith("<details")).toBe(true);
    expect(html).not.toMatch(/<details[^>]*open/);
    expect(html).toContain("<summary");
    expect(html).toContain("Technical details");
    expect(html).toContain("Evidence (measured)");
    expect(html).toContain("Signals");
    expect(technicalEvidence(r, true)).toEqual(["511 matching features"]);
    expect(technicalEvidence(r, false)).toHaveLength(3);
    const rescued = result({ difference: diff({}), evidence: ["612 matching features but only in 3 of 10 strips (cropped?): kept for review", "612 matching features", "matching areas: 3 of 10 strips", "similar image hash (distance 8 of 64)"] });
    expect(technicalEvidence(rescued, true)).toEqual(["612 matching features but only in 3 of 10 strips (cropped?): kept for review", "similar image hash (distance 8 of 64)"]);
  });
});

describe("Phase 3D Copy link", () => {
  it("renders the link on one line with Copy link and Open", () => {
    const html = renderToStaticMarkup(createElement(CopyLinkRow, { url: "https://example.test/s/abc", href: "/s/abc" }));
    expect(html).toContain('class="link-one"');
    expect(html).toContain(COPY_LABEL);
    expect(html).toContain(">Open<");
    expect(COPIED_LABEL).toBe("Copied");
  });
  it("copyText uses the Clipboard API, and falls back to execCommand", async () => {
    const writeText = vi.fn(async () => undefined);
    expect(await copyText("u", {} as Document, { clipboard: { writeText } } as unknown as Navigator)).toBe(true);
    expect(writeText).toHaveBeenCalledWith("u");
    const ta = { value: "", style: {} as Record<string, string>, setAttribute: vi.fn(), select: vi.fn(), setSelectionRange: vi.fn() };
    const doc = { createElement: () => ta, body: { appendChild: vi.fn(), removeChild: vi.fn() }, execCommand: vi.fn(() => true) } as unknown as Document;
    expect(await copyText("v", doc, undefined)).toBe(true);
    expect(ta.value).toBe("v");
    expect((doc as unknown as { execCommand: ReturnType<typeof vi.fn> }).execCommand).toHaveBeenCalledWith("copy");
  });
});
