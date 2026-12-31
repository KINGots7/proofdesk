import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A fake service_role client: records every call chain and answers from a per-table table of results. */
type Call = { table: string; ops: { op: string; args: unknown[] }[] };
const calls: Call[] = [];
let staleRows: { id: string; campaign_id: string }[] = [];
let startsInsertError: { code: string; message: string } | null = null;
function builder(table: string) {
  const call: Call = { table, ops: [] };
  calls.push(call);
  const result = () => {
    const ops = call.ops.map((o) => o.op);
    if (table === "submissions" && ops[0] === "select") return { data: staleRows, error: null };
    if (table === "submissions" && ops[0] === "delete") return { data: staleRows.map((r) => ({ id: r.id })), error: null };
    if (table === "upload_starts" && ops[0] === "insert") return { data: null, error: startsInsertError };
    if (table === "campaigns") return { data: null, error: null }; // campaign not found -> 404, ends the request
    return { data: null, error: null };
  };
  const p: Record<string, unknown> = {};
  for (const op of ["select", "insert", "delete", "eq", "lt", "in", "limit", "maybeSingle", "single"]) {
    p[op] = (...args: unknown[]) => { call.ops.push({ op, args }); return p; };
  }
  p.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej);
  return p;
}
const deleted: string[] = [];
vi.mock("@/server/backend", () => ({ adminClient: () => ({ from: (t: string) => builder(t) }) }));
vi.mock("@/server/s3", () => ({ deleteObject: async (k: string) => { deleted.push(k); }, presignPut: async () => ({ url: "https://s3/put", headers: {} }) }));

import { POST } from "../src/app/api/public/submissions/route";
import { UPLOADS_PER_IP_PER_HOUR, STALE_UPLOAD_MS } from "../src/server/limits";

const start = () => POST(new Request("https://x/api/public/submissions", {
  method: "POST",
  headers: { "content-type": "application/json", "cloudfront-viewer-address": "198.51.100.4:5000" },
  body: JSON.stringify({ campaignId: "00000000-0000-4000-8000-000000000001", name: "T", handle: "@t", proofUrl: "", contentType: "image/jpeg", size: 1000 }),
}));
const startsDeletes = () => calls.filter((c) => c.table === "upload_starts" && c.ops[0]?.op === "delete");

beforeEach(() => { calls.length = 0; deleted.length = 0; staleRows = []; startsInsertError = null; process.env.IP_HASH_SECRET = "s".repeat(32); vi.useFakeTimers({ now: new Date("2026-12-31T12:00:00Z") }); });
afterEach(() => vi.useRealTimers());

describe("Phase 3B item 1: 60 upload starts per hashed address per hour", () => {
  const files = readdirSync(new URL("../migrations/", import.meta.url)).sort();
  const latest = files.filter((f) => /upload_limit_60/.test(f));
  it("a new migration (after the Phase 3A one) raises the limit to 60 with a matching message", () => {
    expect(latest).toHaveLength(1);
    expect(files.indexOf(latest[0]!)).toBeGreaterThan(files.indexOf("20261231084912_phase3a_limits.sql"));
    const sql = readFileSync(new URL(`../migrations/${latest[0]}`, import.meta.url), "utf8");
    expect(sql).toMatch(/create or replace function public\.enforce_upload_start_limit\(\)/);
    expect(sql).toMatch(/interval '1 hour'\) >= 60/);
    expect(sql).toMatch(/at most 60 an hour/);
    expect(sql).toMatch(/errcode = 'PT429'/);
    expect(sql).toMatch(/revoke execute on function public\.enforce_upload_start_limit\(\) from public, anon, authenticated/);
    expect(sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n")).not.toMatch(/security definer/i);
    expect(UPLOADS_PER_IP_PER_HOUR).toBe(60);
  });
  it("the route passes the database's 60-an-hour message on as a 429", async () => {
    startsInsertError = { code: "PT429", message: "Too many uploads from your network: at most 60 an hour. Please try again later." };
    const r = await start();
    expect(r.status).toBe(429);
    expect(((await r.json()) as { error: string }).error).toMatch(/at most 60 an hour/);
  });
});

describe("Phase 3B item 2: old upload-start records deleted on EVERY upload start", () => {

  it("with NO stale 'uploading' rows, upload_starts older than 1 hour are still deleted, before the new start is recorded", async () => {
    const r = await start();
    expect(r.status).toBe(404); // the fake has no campaign; the cleanup and the start record ran before that
    const dels = startsDeletes();
    expect(dels).toHaveLength(1);
    expect(dels[0]!.ops[1]).toEqual({ op: "lt", args: ["created_at", new Date(Date.now() - STALE_UPLOAD_MS).toISOString()] });
    const insertAt = calls.findIndex((c) => c.table === "upload_starts" && c.ops[0]?.op === "insert");
    expect(calls.indexOf(dels[0]!)).toBeLessThan(insertAt);
    expect(calls.some((c) => c.table === "submissions" && c.ops[0]?.op === "delete")).toBe(false);
    expect(deleted).toEqual([]);
  });
  it("with stale 'uploading' rows, both the rows (and their objects) and the old start records are deleted", async () => {
    staleRows = [{ id: "s1", campaign_id: "c1" }];
    await start();
    expect(startsDeletes()).toHaveLength(1);
    expect(calls.some((c) => c.table === "submissions" && c.ops[0]?.op === "delete")).toBe(true);
    expect(deleted).toHaveLength(1);
  });
});
