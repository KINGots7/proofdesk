import { readFileSync, existsSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/backend", () => ({ accessToken: async () => "jwt", backend: () => { throw new Error("no backend in tests"); } }));

import { clientIp, hashIp, isLimitError, limitResponse, MAX_CAMPAIGNS_PER_REVIEWER, MAX_SUBMISSIONS_PER_CAMPAIGN, UPLOADS_PER_IP_PER_HOUR } from "../src/server/limits";
import { GET_URL_REFRESH_MS, GET_URL_SECONDS, putHeaders } from "../src/server/validate";
import { CloudStore, isFreshLink } from "../src/data/cloud-store";

const headers = (h: Record<string, string>) => ({ get: (k: string) => h[k.toLowerCase()] ?? null });
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("Phase 3A item 1: create a campaign = sign in, then cloud; no local creation", () => {
  it("homepage and nav send 'Create a campaign' to /cloud, never /new", () => {
    const home = read("src/app/page.tsx"), nav = read("src/components/Nav.tsx");
    expect(home).toMatch(/href="\/cloud"[^>]*>Create a campaign/);
    expect(nav).toMatch(/href="\/cloud">Create a campaign/);
    expect(home + nav).not.toMatch(/href="\/new"/);
  });
  it("homepage no longer says data stays in this browser; mentions the same-post caveat", () => {
    const home = read("src/app/page.tsx");
    expect(home).not.toMatch(/stays in this browser/i);
    expect(home).toMatch(/each\s+contributor submits their own post/);
  });
  it("/new only redirects to /cloud (no local createCampaign)", () => {
    const p = read("src/app/new/page.tsx");
    expect(p).toMatch(/redirect\("\/cloud"\)/);
    expect(p).not.toMatch(/browserStore|createCampaign/);
  });
  it("the static demo is still there", () => {
    expect(existsSync(new URL("../src/app/demo/page.tsx", import.meta.url))).toBe(true);
    expect(existsSync(new URL("../public/demo/demo.json", import.meta.url))).toBe(true);
  });
});

describe("Phase 3A item 2: limits (enforced in Postgres) and the 429 answer", () => {
  const sql = read("migrations/20261231084912_phase3a_limits.sql");
  it("the migration enforces starts/hour per hashed address, 500 submissions, 20 campaigns with PT429", () => {
    expect(sql).toMatch(/interval '1 hour'\) >= 10/); // the original value; raised to 60 by the Phase 3B migration
    expect(sql).toMatch(/where campaign_id = new\.campaign_id\) >= 500/);
    expect(sql).toMatch(/where owner_id = new\.owner_id\) >= 20/);
    expect(sql.match(/errcode = 'PT429'/g)).toHaveLength(3);
    expect(sql).toMatch(/before insert on public\.upload_starts/);
    expect(sql).toMatch(/before insert on public\.submissions/);
    expect(sql).toMatch(/before insert on public\.campaigns/);
    expect(sql).toMatch(/upload_starts enable row level security/);
    expect(sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n")).not.toMatch(/security definer/i);
    expect(sql).toMatch(/ip_hash ~ '\^\[0-9a-f\]\{64\}\$'/);
    expect([UPLOADS_PER_IP_PER_HOUR, MAX_SUBMISSIONS_PER_CAMPAIGN, MAX_CAMPAIGNS_PER_REVIEWER]).toEqual([60, 500, 20]);
  });
  it("hashes the address with a server secret (HMAC-SHA256, hex), never the raw IP", () => {
    const secret = "s".repeat(32);
    const h = hashIp("203.0.113.7", secret);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain("203");
    expect(hashIp("203.0.113.7", secret)).toBe(h);
    expect(hashIp("203.0.113.7", "t".repeat(32))).not.toBe(h);
    expect(() => hashIp("203.0.113.7", undefined)).toThrow(/IP_HASH_SECRET/);
    expect(() => hashIp("203.0.113.7", "short")).toThrow();
  });
  it("takes the CDN's address, never the spoofable first X-Forwarded-For entry", () => {
    expect(clientIp(headers({ "cloudfront-viewer-address": "198.51.100.4:51234", "x-forwarded-for": "1.2.3.4, 198.51.100.4" }))).toBe("198.51.100.4");
    expect(clientIp(headers({ "cloudfront-viewer-address": "[2001:db8::1]:443" }))).toBe("2001:db8::1");
    expect(clientIp(headers({ "cloudfront-viewer-address": "2001:db8::1:51234" }))).toBe("2001:db8::1");
    expect(clientIp(headers({ "x-forwarded-for": "1.2.3.4, 198.51.100.4" }))).toBe("unknown");
    expect(clientIp(headers({}))).toBe("unknown");
  });
  it("a PT429 error becomes a 429 with the database's message", async () => {
    expect(isLimitError({ code: "PT429" })).toBe(true);
    expect(isLimitError({ status: 429 })).toBe(true);
    expect(isLimitError({ code: "42501" })).toBe(false);
    expect(isLimitError(null)).toBe(false);
    const r = limitResponse({ message: "This campaign is full: it already has 500 submissions." });
    expect(r.status).toBe(429);
    expect(((await r.json()) as { error: string }).error).toMatch(/500 submissions/);
  });
});

describe("Phase 3A item 3: one upload per link", () => {
  it("the browser sends If-None-Match: * and the presigner signs it", () => {
    expect(putHeaders("image/png")).toEqual({ "Content-Type": "image/png", "If-None-Match": "*" });
    const s3 = read("src/server/s3.ts");
    expect(s3).toMatch(/IfNoneMatch: "\*"/);
    expect(s3).toMatch(/signableHeaders: new Set\(\["content-type", "content-length", "if-none-match"\]\)/);
  });
});

describe("Phase 3A item 4: image links refreshed before 5 minutes, one retry", () => {
  it("links are reused only while younger than 240 s (they last 300 s)", () => {
    expect(GET_URL_REFRESH_MS).toBeLessThan(GET_URL_SECONDS * 1000);
    expect(isFreshLink({ at: 0 }, GET_URL_REFRESH_MS - 1)).toBe(true);
    expect(isFreshLink({ at: 0 }, GET_URL_REFRESH_MS)).toBe(false);
    expect(isFreshLink(undefined, 0)).toBe(false);
  });
  const fakeFetch = (imageStatuses: number[]) => {
    let linkCalls = 0, imageCalls = 0;
    const f = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/reviewer/images") { linkCalls++; return new Response(JSON.stringify({ urls: { s1: `https://img/${linkCalls}` } })); }
      const st = imageStatuses[imageCalls++] ?? 200;
      return new Response(st === 200 ? "img" : "no", { status: st });
    }) as typeof fetch;
    return { f, counts: () => ({ linkCalls, imageCalls }) };
  };
  it("asks for a new link after 240 s", async () => {
    let t = 0;
    const { f, counts } = fakeFetch([]);
    const st = new CloudStore(f, () => t);
    await st.imageUrls(["s1"]);
    t = 200_000; await st.imageUrls(["s1"]);
    expect(counts().linkCalls).toBe(1);
    t = 241_000; expect((await st.imageUrls(["s1"])).s1).toBe("https://img/2");
    expect(counts().linkCalls).toBe(2);
  });
  it("a failed image download gets a new link and is retried once", async () => {
    const { f, counts } = fakeFetch([403, 200]);
    const blob = await new CloudStore(f).getImage("s1");
    expect(await blob!.text()).toBe("img");
    expect(counts()).toEqual({ linkCalls: 2, imageCalls: 2 });
  });
  it("gives up after the one retry", async () => {
    const { f, counts } = fakeFetch([403, 403, 200]);
    await expect(new CloudStore(f).getImage("s1")).rejects.toThrow(/403/);
    expect(counts()).toEqual({ linkCalls: 2, imageCalls: 2 });
  });
});

describe("Phase 3A items 5 and 6: stale-upload cleanup, health route, daily Action", () => {
  it("each upload start deletes 'uploading' rows older than 1 hour before recording the start", () => {
    const r = read("src/app/api/public/submissions/route.ts");
    expect(r).toMatch(/eq\("status", "uploading"\)\.lt\("submitted_at", cutoff\)/);
    expect(r.indexOf("cleanupStaleUploads(admin)")).toBeLessThan(r.indexOf('from("upload_starts").insert'));
  });
  it("/api/health does one small read; the workflow calls it daily and fails loudly", () => {
    const h = read("src/app/api/health/route.ts");
    expect(h).toMatch(/select\("id"\)\.limit\(1\)/);
    const wf = read(".github/workflows/health.yml");
    expect(wf).toMatch(/schedule:/);
    expect(wf).toMatch(/cron: /);
    expect(wf).toMatch(/\/api\/health/);
    expect(wf).toMatch(/::error title=/);
    expect(wf).toMatch(/exit 1/);
    expect(wf).not.toMatch(/secrets\./);
  });
});
