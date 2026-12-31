import { describe, expect, it } from "vitest";
import { MAX_IMAGE_BYTES, bearer, campaignPrefix, contributorView, imageKey, isUuid, normaliseHandleForServer, sniffImageType, validateUploadRequest } from "../src/server/validate";
import { MemoryStore } from "../src/data/store";
import { checkStoredSubmission, createCampaign, submitProof, uncheckedInOrder, type Checker } from "../src/data/logic";
import type { CompareResult } from "../src/engine/types";

const cid = "3f2c1a8e-2b4d-4c6e-9f10-112233445566";
const ok = { campaignId: cid, name: "Ada", handle: "@ada", proofUrl: "https://x.com/ada/status/1", contentType: "image/png", size: 123456 };

describe("Phase 2 upload validation", () => {
  it("accepts a JPEG / PNG / WebP up to 10 MB", () => {
    for (const t of ["image/jpeg", "image/png", "image/webp", "IMAGE/PNG"]) expect(validateUploadRequest({ ...ok, contentType: t }).ok).toBe(true);
    expect(validateUploadRequest({ ...ok, size: MAX_IMAGE_BYTES }).ok).toBe(true);
  });
  it("refuses other types, empty or oversized files, bad ids and non-https links", () => {
    for (const t of ["image/gif", "image/svg+xml", "text/html", "application/pdf", ""]) expect(validateUploadRequest({ ...ok, contentType: t })).toMatchObject({ ok: false });
    expect(validateUploadRequest({ ...ok, size: MAX_IMAGE_BYTES + 1 })).toMatchObject({ ok: false, error: expect.stringMatching(/too large/) });
    expect(validateUploadRequest({ ...ok, size: 0 }).ok).toBe(false);
    expect(validateUploadRequest({ ...ok, size: 1.5 }).ok).toBe(false);
    expect(validateUploadRequest({ ...ok, size: "100" }).ok).toBe(false);
    expect(validateUploadRequest({ ...ok, campaignId: "../x" }).ok).toBe(false);
    expect(validateUploadRequest({ ...ok, handle: "  " }).ok).toBe(false);
    expect(validateUploadRequest({ ...ok, proofUrl: "javascript:alert(1)" }).ok).toBe(false);
    expect(validateUploadRequest(null).ok).toBe(false);
  });
  it("trims and caps text fields", () => {
    const v = validateUploadRequest({ ...ok, name: `  ${"n".repeat(500)}  ` });
    expect(v.ok && v.value.name.length).toBe(200);
  });
  it("sniffs the real image type from the first bytes", () => {
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe("image/jpeg");
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))).toBe("image/png");
    expect(sniffImageType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniffImageType(new TextEncoder().encode("<svg xmlns=..."))).toBeNull();
    expect(sniffImageType(new TextEncoder().encode("GIF89a........"))).toBeNull();
  });
  it("keys, ids, handles, bearer tokens and the contributor view", () => {
    expect(imageKey(cid, "abc")).toBe(`c/${cid}/abc`);
    expect(campaignPrefix(cid)).toBe(`c/${cid}/`);
    expect(isUuid(cid)).toBe(true);
    expect(isUuid("1; drop table")).toBe(false);
    expect(normaliseHandleForServer("https://x.com/ada")).toBe("@ada");
    expect(bearer("Bearer abc.def")).toBe("abc.def");
    expect(bearer("Basic abc")).toBeNull();
    expect(contributorView("flagged")).toBe("pending");
    expect(contributorView("approved")).toBe("approved");
  });
});

describe("Phase 2 duplicate check of stored submissions", () => {
  const res = (verdict: CompareResult["verdict"]) => ({ verdict, metrics: { contentInliers: 300 }, evidence: [], reasons: [] }) as unknown as CompareResult;
  it("checks unchecked proofs oldest first against earlier ones only, and never overrides a decision", async () => {
    const st = new MemoryStore();
    const c = await createCampaign(st, { name: "C", rules: "", endsAt: "2027-03-31" });
    const add = async (n: string, min: number) => {
      const s = await submitProof(st, c.id, { name: n, handle: n, proofUrl: "", image: new Blob([n]) }, async () => [], new Date(Date.UTC(2026, 11, 31, 10, min)));
      const u = { ...s, checked: false };
      await st.putSubmission(u);
      return u;
    };
    const a = await add("a", 0), b = await add("b", 5), d = await add("d", 9);
    await st.putSubmission({ ...d, status: "approved" });
    const all = await st.listSubmissions(c.id);
    expect(uncheckedInOrder(all).map((s) => s.name)).toEqual(["a", "b", "d"]);
    const seen: Record<string, string[]> = {};
    const check: Checker = async (sub, earlier) => { seen[sub.name] = earlier.map((e) => e.name); return sub.name === "a" ? [] : [{ otherId: a.id, result: res("likely-copy") }]; };
    for (const s of uncheckedInOrder(all)) await checkStoredSubmission(st, s, all, check);
    expect(seen).toEqual({ a: [], b: ["a"], d: ["a", "b"] });
    expect((await st.getSubmission(a.id))!).toMatchObject({ status: "pending", checked: true });
    expect((await st.getSubmission(b.id))!).toMatchObject({ status: "flagged", checked: true });
    expect((await st.getSubmission(d.id))!).toMatchObject({ status: "approved", checked: true }); // decision kept
    expect(uncheckedInOrder(await st.listSubmissions(c.id))).toEqual([]);
  });
});
