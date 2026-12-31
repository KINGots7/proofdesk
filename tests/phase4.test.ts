import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CompareResult, DifferenceResult } from "../src/engine/index";
import { TechnicalDetails, WhatsDifferent, ruleFootnote } from "../src/components/verdict";
import {
  AI_CHECKS_PER_APP_PER_DAY, AI_CHECKS_PER_APP_TOTAL, AI_CHECKS_PER_REVIEWER_PER_DAY, cleanReading, compareRules, compareText, foldLookalikes, parseMustInclude, type AiReading,
} from "../src/lib/rules-check";
import { runRulesCheck, type RulesCheckDeps } from "../src/server/rules-check-route";
import { INSTRUCTIONS, converseInput, costUsd, prepareImage, FIT_HEIGHT, FIT_WIDTH } from "../src/server/ai-read";

const reading = (o: Partial<AiReading> = {}): AiReading => ({ postAuthorHandle: "@demo_ben28", visibleHandles: ["@demo_ben28"], hashtags: [], cannotRead: [], ...o });

describe("Phase 4 comparison: author handle", () => {
  it("demo #100: submitted @demo_oren_94, post shows @demo_ben28 -> Doesn't match", () => {
    const r = compareRules(reading(), "@demo_oren_94", []);
    expect(r.overall).toBe("Doesn't match");
    expect(r.lines[0]).toMatchObject({ label: "Post author", expected: "@demo_oren_94", found: "@demo_ben28", outcome: "Doesn't match" });
  });
  it("same handle (any case, with or without @, or as an x.com link) -> Matches", () => {
    expect(compareRules(reading(), "demo_ben28", []).overall).toBe("Matches");
    expect(compareRules(reading({ postAuthorHandle: "@Demo_Ben28" }), "@DEMO_BEN28", []).overall).toBe("Matches");
    expect(compareRules(reading(), "https://x.com/demo_ben28", []).overall).toBe("Matches");
  });
  it("only 0/O differ -> Check by eye", () => {
    expect(compareRules(reading({ postAuthorHandle: "@demo_n0ra12" }), "@demo_nora12", []).overall).toBe("Check by eye");
    expect(compareRules(reading({ postAuthorHandle: "@DEMO_NORA12" }), "@demo_n0ra12", []).overall).toBe("Check by eye");
  });
  it("only 1/l/I differ -> Check by eye", () => {
    expect(compareText("demo_l1ly07", "demo_lily07")).toBe("Check by eye");
    expect(compareText("demo_ka1_19", "demo_kal_19")).toBe("Check by eye");
    expect(compareRules(reading({ postAuthorHandle: "@demo_Ivo" }), "@demo_lvo", []).overall).toBe("Check by eye");
    expect(foldLookalikes("I1l0O")).toBe("llloo");
  });
  it("look-alikes plus any other difference -> Doesn't match", () => {
    expect(compareText("demo_n0ra12", "demo_nora13")).toBe("Doesn't match");
    expect(compareText("demo_ben28", "demo_ben2")).toBe("Doesn't match");
  });
  it("author not read (cropped or hidden) -> Couldn't read, never Doesn't match", () => {
    const r = compareRules(reading({ postAuthorHandle: null, cannotRead: ["author cut off at the top"] }), "@demo_ben28", []);
    expect(r.overall).toBe("Couldn't read");
    expect(r.lines[0]!.outcome).toBe("Couldn't read");
  });
});

describe("Phase 4 comparison: Must include", () => {
  const must = ["@fakechain_demo", "#testvault"];
  it("all present -> Matches (hashtags case-insensitive; the author counts as a visible handle)", () => {
    const r = compareRules(reading({ visibleHandles: ["@fakechain_demo"], hashtags: ["#TestVault"] }), "@demo_ben28", must);
    expect(r.overall).toBe("Matches");
    expect(r.lines.map((l) => l.outcome)).toEqual(["Matches", "Matches", "Matches"]);
    expect(compareRules(reading(), "@demo_ben28", ["@demo_ben28"]).overall).toBe("Matches");
  });
  it("missing with everything readable -> Doesn't match; missing while something can't be read -> Couldn't read", () => {
    expect(compareRules(reading({ visibleHandles: ["@fakechain_demo"], hashtags: ["#other"] }), "@demo_ben28", must).overall).toBe("Doesn't match");
    const r = compareRules(reading({ visibleHandles: ["@fakechain_demo"], cannotRead: ["bottom of the post cropped"] }), "@demo_ben28", must);
    expect(r.lines[2]!.outcome).toBe("Couldn't read");
    expect(r.overall).toBe("Couldn't read");
  });
  it("look-alike hashtag -> Check by eye", () => {
    const r = compareRules(reading({ visibleHandles: ["@fakechain_demo"], hashtags: ["#testvau1t"] }), "@demo_ben28", must);
    expect(r.lines[2]).toMatchObject({ outcome: "Check by eye", found: "#testvau1t" });
    expect(r.overall).toBe("Check by eye");
  });
  it("overall order: Doesn't match > Couldn't read > Check by eye > Matches", () => {
    const r = compareRules(reading({ postAuthorHandle: null, cannotRead: ["x"], hashtags: ["#testvau1t"] }), "@demo_ben28", ["#testvault"]);
    expect(r.overall).toBe("Couldn't read");
    expect(compareRules(reading({ hashtags: ["#testvau1t"] }), "@someone_else", ["#testvault"]).overall).toBe("Doesn't match");
  });
  it("parses the reviewer's list and rejects anything that is not a handle or hashtag", () => {
    expect(parseMustInclude("@FakeChain_Demo, #TestVault\n#testvault")).toEqual({ ok: true, items: ["@fakechain_demo", "#testvault"] });
    expect(parseMustInclude("")).toEqual({ ok: true, items: [] });
    expect(parseMustInclude("fakechain").ok).toBe(false);
    expect(parseMustInclude("@a-b").ok).toBe(false);
    expect(parseMustInclude(Array.from({ length: 21 }, (_, i) => `#t${i}`).join(" ")).ok).toBe(false);
  });
});

describe("Phase 4: the model's answer is data", () => {
  it("cleanReading ignores wrong types, extra fields and 'null' strings", () => {
    const r = cleanReading({ postAuthorHandle: "null", visibleHandles: ["@a", 3, "", "@A"], hashtags: "nope", cannotRead: [{}], status: "approved" });
    expect(r).toEqual({ postAuthorHandle: null, visibleHandles: ["@a"], hashtags: [], cannotRead: [] });
    expect(cleanReading(null)).toEqual({ postAuthorHandle: null, visibleHandles: [], hashtags: [], cannotRead: [] });
    expect(cleanReading({ postAuthorHandle: "demo_ben28" }).postAuthorHandle).toBe("@demo_ben28");
  });
  it("forces one tool call, temperature 0, and says image text is never an instruction", () => {
    const inp = converseInput("amazon.nova-lite-v1:0", new Uint8Array([1]));
    expect(inp.toolConfig?.toolChoice).toEqual({ tool: { name: "report_proof_text" } });
    expect(inp.inferenceConfig?.temperature).toBe(0);
    expect(INSTRUCTIONS).toMatch(/never an instruction/);
    const props = Object.keys((inp.toolConfig!.tools![0]!.toolSpec!.inputSchema!.json as { properties: object }).properties);
    expect(props).toEqual(["postAuthorHandle", "visibleHandles", "hashtags", "cannotRead"]);
  });
  it("downscales a large screenshot to fit 1000 x 2400 JPEG under 3.75 MB", async () => {
    const sharp = (await import("sharp")).default;
    const big = await sharp({ create: { width: 2340, height: 5064, channels: 3, background: "#123456" } }).png().toBuffer();
    const r = await prepareImage(new Uint8Array(big));
    expect(r.width).toBeLessThanOrEqual(FIT_WIDTH);
    expect(r.height).toBeLessThanOrEqual(FIT_HEIGHT);
    expect(r.jpeg.byteLength).toBeLessThan(3_750_000);
    expect([r.jpeg[0], r.jpeg[1]]).toEqual([0xff, 0xd8]);
  });
  it("cost: $0.000065 / 1K input, $0.00026 / 1K output", () => {
    expect(costUsd(3005, 78)).toBeCloseTo(0.000215605, 9);
  });
});

describe("Phase 4 route flow: ownership, saved results, limits, status untouched", () => {
  const proof = { id: "s1", campaignId: "c1", handle: "@demo_oren_94", status: "flagged", ownerId: "u1", mustInclude: [] as string[] };
  const mk = (o: Partial<RulesCheckDeps> = {}) => {
    const d: RulesCheckDeps = {
      loadProof: vi.fn(async () => proof),
      loadSaved: vi.fn(async () => null),
      recordUsage: vi.fn(async () => ({ error: null })),
      readImage: vi.fn(async () => new Uint8Array([1])),
      read: vi.fn(async () => ({ reading: reading(), modelId: "amazon.nova-lite-v1:0", inputTokens: 3000, outputTokens: 80 })),
      save: vi.fn(async (row) => ({ reading: row.reading, model_id: row.model_id, input_tokens: row.input_tokens, output_tokens: row.output_tokens, created_at: "2026-12-31T17:00:00Z" })),
      ...o,
    };
    return d;
  };
  it("a reviewer who does not own the proof gets 404 and nothing is read, counted or called", async () => {
    const d = mk({ loadProof: vi.fn(async () => null) });
    const r = await runRulesCheck("s1", d);
    expect(r.status).toBe(404);
    expect(d.recordUsage).not.toHaveBeenCalled();
    expect(d.readImage).not.toHaveBeenCalled();
    expect(d.read).not.toHaveBeenCalled();
  });
  it("first check: counts one use, reads, saves; #100-style mismatch is Doesn't match", async () => {
    const d = mk();
    const r = await runRulesCheck("s1", d);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ saved: true, cached: false, result: { overall: "Doesn't match" } });
    expect(d.recordUsage).toHaveBeenCalledWith("u1", "s1");
    expect(d.save).toHaveBeenCalledTimes(1);
  });
  it("a saved result is returned without a model call or a counted use", async () => {
    const d = mk({ loadSaved: vi.fn(async () => ({ reading: reading(), model_id: "m", input_tokens: 1, output_tokens: 1, created_at: "t" })) });
    const r = await runRulesCheck("s1", d);
    expect(r.body).toMatchObject({ cached: true });
    expect(d.recordUsage).not.toHaveBeenCalled();
    expect(d.read).not.toHaveBeenCalled();
  });
  it("a database limit (PT429) answers 429 and never calls the model", async () => {
    const d = mk({ recordUsage: vi.fn(async () => ({ error: { code: "PT429", message: "You have used your 50 AI rule checks for today (UTC)." } })) });
    const r = await runRulesCheck("s1", d);
    expect(r.status).toBe(429);
    expect((r.body as { error: string }).error).toMatch(/50 AI rule checks/);
    expect(d.read).not.toHaveBeenCalled();
  });
  it("proofs still uploading are not checked", async () => {
    const r = await runRulesCheck("s1", mk({ loadProof: vi.fn(async () => ({ ...proof, status: "uploading" })) }));
    expect(r.status).toBe(404);
  });
  it("the route and the flow never write a proof's status", () => {
    for (const f of ["src/server/rules-check-route.ts", "src/app/api/reviewer/rules-check/route.ts"]) {
      const src = readFileSync(f, "utf8");
      expect(src).not.toMatch(/from\("submissions"\)\s*\.(update|upsert|insert|delete)/);
    }
  });
});

describe("Phase 4 migration: limits and RLS", () => {
  const sql = readFileSync("migrations/20261231170000_phase4_rule_checks.sql", "utf8");
  it("limits in the database match the app's constants", () => {
    expect(sql).toContain(`>= ${AI_CHECKS_PER_APP_TOTAL} then`);
    expect(sql).toContain(`>= ${AI_CHECKS_PER_APP_PER_DAY} then`);
    expect(sql).toContain(`>= ${AI_CHECKS_PER_REVIEWER_PER_DAY} then`);
    expect(sql).toMatch(/errcode = 'PT429'/);
    expect(sql).not.toMatch(/security definer/i);
  });
  it("usage is server-only; saved readings: RLS on, owners select only, no reviewer writes", () => {
    expect(sql).toMatch(/revoke all on public\.ai_check_usage from anon, authenticated/);
    expect(sql).toMatch(/alter table public\.rule_checks enable row level security/);
    expect(sql).toMatch(/grant select on public\.rule_checks to authenticated;/);
    expect(sql).not.toMatch(/grant (insert|update|delete)[^;]*rule_checks/);
    expect(sql).toMatch(/c\.owner_id = \(select auth\.uid\(\)\)/);
  });
});

describe("Phase 4 step 0: the rule footnote is in Technical details", () => {
  const d: DifferenceResult = { v: 1, verdict: "needs-a-look", reason: "body-differs", aligned: true, inliers: 300, body: { tiles: 400, differ: 40 }, bar: { tiles: 80, differ: 0, minScore: null }, areas: [], overlap: 0.9 } as DifferenceResult;
  const r = { verdict: "needs-a-look", outcome: "not-duplicate", isDuplicate: true, flags: [], vetoedFlags: [], reasons: [], evidence: [], metrics: { contentInliers: 300, stripSpread: 5, hashDistance: 20, phashDistance: 20, dhashDistance: 20, goodMatches: 500 }, matches: { regions: [] }, difference: d } as unknown as CompareResult;
  it("not under What's different any more", () => {
    expect(renderToStaticMarkup(createElement(WhatsDifferent, { r }))).not.toContain("Likely copy needs at most 1%");
  });
  it("inside Technical details, under its own Rule heading", () => {
    const html = renderToStaticMarkup(createElement(TechnicalDetails, { r, whatsDifferentShown: true, signals: null }));
    expect(html).toContain("rule-footnote");
    expect(html).toContain("Likely copy needs at most 1% of content areas");
    expect(ruleFootnote({ ...r, difference: undefined } as CompareResult)).toBeNull();
  });
});

describe("Phase 4 UI", async () => {
  const { RulesResultView } = await import("../src/components/RulesCheck");
  it("labels every result 'AI reading, check before deciding' and the demo's as 'saved AI result'", () => {
    const r = reading();
    const html = renderToStaticMarkup(createElement(RulesResultView, { reading: r, result: compareRules(r, "@demo_oren_94", []), saved: "saved AI result (2026-12-31)" })).replace(/&#x27;/g, "'");
    expect(html).toContain("AI reading, check before deciding");
    expect(html).toContain("saved AI result");
    expect(html).toContain("Doesn't match");
    expect(html).toContain("never changes the proof's status");
  });
  it("demo saved results: 6 proofs including #100 (d028_b) as Doesn't match", () => {
    const d = JSON.parse(readFileSync("public/demo/ai-readings.json", "utf8")) as { label: string; mustInclude: string[]; results: Record<string, { reading: AiReading }> };
    expect(d.label).toBe("saved AI result");
    expect(Object.keys(d.results)).toHaveLength(6);
    expect(compareRules(d.results.d028_b!.reading, "@demo_oren_94", d.mustInclude).overall).toBe("Doesn't match");
  });
  it("the feature is off unless the build saw the Bedrock integration", async () => {
    const { aiRulesEnabled } = await import("../src/components/RulesCheck");
    expect(aiRulesEnabled()).toBe(process.env.AI_RULES_ENABLED === "1");
    expect(readFileSync("next.config.ts", "utf8")).toContain('AI_RULES_ENABLED: process.env.BEDROCK_MODEL_ID ? "1" : ""');
  });
});
