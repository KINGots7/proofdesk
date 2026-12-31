import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Every database, bucket and model entry point counts its calls: with Bedrock not connected none may run.
const touched: string[] = [];
vi.mock("@/server/backend", () => ({
  adminClient: () => { touched.push("adminClient"); throw new Error("database touched"); },
  userClient: () => { touched.push("userClient"); throw new Error("database touched"); },
}));
vi.mock("@/server/s3", () => ({ readObject: async () => { touched.push("s3"); throw new Error("bucket touched"); } }));
vi.mock("@/server/ai-read", () => ({ readProof: async () => { touched.push("model"); throw new Error("model called"); } }));

import { GET, POST } from "../src/app/api/reviewer/rules-check/route";
import { bedrockConnected } from "../src/server/rules-check-route";
import Dashboard, { EmptyQueueRow, loadQueue } from "../src/components/Dashboard";
import type { Store } from "../src/data/store";
import type { Campaign, Submission } from "../src/data/types";

const SID = "11111111-2222-4333-8444-555555555555";
const post = () => new Request("https://x/api/reviewer/rules-check", { method: "POST", headers: { authorization: "Bearer jwt", "content-type": "application/json" }, body: JSON.stringify({ submissionId: SID }) });
const get = () => new Request(`https://x/api/reviewer/rules-check?submissionId=${SID}`, { headers: { authorization: "Bearer jwt" } });

describe("Phase 5 step 1: rules-check without Bedrock", () => {
  const saved = { m: process.env.BEDROCK_MODEL_ID, r: process.env.BEDROCK_REGION };
  beforeEach(() => { touched.length = 0; delete process.env.BEDROCK_MODEL_ID; delete process.env.BEDROCK_REGION; });
  afterEach(() => {
    if (saved.m === undefined) delete process.env.BEDROCK_MODEL_ID; else process.env.BEDROCK_MODEL_ID = saved.m;
    if (saved.r === undefined) delete process.env.BEDROCK_REGION; else process.env.BEDROCK_REGION = saved.r;
  });

  it("bedrockConnected needs both integration variables", () => {
    expect(bedrockConnected({})).toBe(false);
    expect(bedrockConnected({ BEDROCK_MODEL_ID: "amazon.nova-lite-v1:0" })).toBe(false);
    expect(bedrockConnected({ BEDROCK_REGION: "eu-north-1" })).toBe(false);
    expect(bedrockConnected({ BEDROCK_MODEL_ID: "amazon.nova-lite-v1:0", BEDROCK_REGION: "eu-north-1" })).toBe(true);
  });
  it("POST answers 404 and touches no database, bucket or model", async () => {
    const r = await POST(post());
    expect(r.status).toBe(404);
    expect(touched).toEqual([]);
  });
  it("GET answers 404 and touches no database", async () => {
    const r = await GET(get());
    expect(r.status).toBe(404);
    expect(touched).toEqual([]);
  });
  it("404 comes before the sign-in check (no token, bad body)", async () => {
    expect((await POST(new Request("https://x/api/reviewer/rules-check", { method: "POST", body: "{" }))).status).toBe(404);
    expect((await GET(new Request("https://x/api/reviewer/rules-check"))).status).toBe(404);
    expect(touched).toEqual([]);
  });
  it("with Bedrock connected the route goes on as before (sign-in first, then the database)", async () => {
    process.env.BEDROCK_MODEL_ID = "amazon.nova-lite-v1:0";
    process.env.BEDROCK_REGION = "eu-north-1";
    expect((await POST(new Request("https://x/api/reviewer/rules-check", { method: "POST", body: "{}" }))).status).toBe(401);
    expect(touched).toEqual([]);
    await expect(GET(get())).rejects.toThrow("database touched"); // the mocked database was reached
    expect(touched).toContain("userClient");
  });
});

const campaign: Campaign = { id: "c1", name: "Test", endsAt: "2027-01-31", createdAt: "2026-12-31T00:00:00Z" } as Campaign;
const sub = (id: string, at: string) => ({ id, campaignId: "c1", name: id, handle: `@${id}`, submittedAt: at, status: "pending", matches: [] }) as unknown as Submission;

describe("Phase 5 step 2: no \"All (0)\" while submissions load", () => {
  it("loadQueue does not resolve with the campaign before the submissions are in", async () => {
    let release!: (l: Submission[]) => void;
    const store = { getCampaign: async () => campaign, listSubmissions: () => new Promise<Submission[]>((r) => { release = r; }) } as Pick<Store, "getCampaign" | "listSubmissions">;
    let done: Awaited<ReturnType<typeof loadQueue>> | undefined;
    const p = loadQueue(store, "c1").then((x) => { done = x; });
    await new Promise((r) => setTimeout(r, 10));
    expect(done).toBeUndefined();
    release([sub("a", "2026-12-31T01:00:00Z"), sub("b", "2026-12-31T02:00:00Z")]);
    await p;
    expect(done!.campaign).toBe(campaign);
    expect(done!.list.map((s) => s.id)).toEqual(["b", "a"]); // newest first
  });
  it("a missing campaign is null", async () => {
    const r = await loadQueue({ getCampaign: async () => undefined, listSubmissions: async () => [] }, "x");
    expect(r).toEqual({ campaign: null, list: [] });
  });
  it("empty row: Loading… until loaded, then No submissions yet", () => {
    const html = (loaded: boolean) => renderToStaticMarkup(createElement("table", null, createElement("tbody", null, createElement(EmptyQueueRow, { loaded }))));
    expect(html(false)).toContain("Loading…");
    expect(html(false)).not.toContain("No submissions yet");
    expect(html(true)).toContain("No submissions yet");
  });
  it("first render of the queue (cloud and local) shows only Loading…", () => {
    const store = { getCampaign: async () => campaign, listSubmissions: async () => [] } as unknown as Store;
    for (const mode of ["cloud", "local"] as const) {
      const html = renderToStaticMarkup(createElement(Dashboard, { id: "c1", store, mode }));
      expect(html).toContain("Loading…");
      expect(html).not.toContain("All (0)");
      expect(html).not.toContain("No submissions yet");
    }
  });
});
