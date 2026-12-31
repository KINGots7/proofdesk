/** Redo fix (before Phase 4): "Redo requested" on cloud status pages, and "Same handle as #N" for the reviewer. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MemoryStore } from "../src/data/store";
import { cloudRedoOffer, createCampaign, review, sameHandle, sameHandleFlagMatch, sameHandleLabel, submissionNumbers, submitProof } from "../src/data/logic";
import { campaignHasEnded, contributorView } from "../src/server/validate";
import { RedoBox } from "../src/components/RedoBox";
import { localSubmitTime } from "../src/components/wording";
import type { CompareResult } from "../src/engine/types";

const res = (verdict: CompareResult["verdict"]) =>
  ({ verdict, isDuplicate: verdict === "likely-copy", outcome: "not-duplicate", metrics: { contentInliers: 300 }, evidence: [], reasons: [] }) as unknown as CompareResult;

describe("campaignHasEnded (shared by the upload route and the status page)", () => {
  it("is open through 23:59:59 UTC on the end date and ended after it", () => {
    expect(campaignHasEnded("2026-12-31", Date.parse("2026-12-31T23:59:58Z"))).toBe(false);
    expect(campaignHasEnded("2026-12-31", Date.parse("2026-12-31T23:59:59Z"))).toBe(false);
    expect(campaignHasEnded("2026-12-31", Date.parse("2027-01-01T00:00:00Z"))).toBe(true);
    expect(campaignHasEnded("2026-12-30", Date.parse("2026-12-31T12:00:00Z"))).toBe(true);
  });
});

describe("cloudRedoOffer", () => {
  it("offers a new proof only for redo-requested on an open campaign, and says ended otherwise", () => {
    expect(cloudRedoOffer("redo-requested", false)).toBe("submit-new");
    expect(cloudRedoOffer("redo-requested", true)).toBe("ended");
    for (const st of ["pending", "approved", "rejected", contributorView("flagged")]) {
      expect(cloudRedoOffer(st, false)).toBeNull();
      expect(cloudRedoOffer(st, true)).toBeNull();
    }
  });
});

describe("RedoBox", () => {
  it("open campaign: the reason and a 'Submit a new proof' link to /s/<campaign>", () => {
    const h = renderToStaticMarkup(createElement(RedoBox, { offer: "submit-new", reason: "Show the quote", campaignId: "c-1" }));
    expect(h).toContain("Show the quote");
    expect(h).toContain('href="/s/c-1"');
    expect(h).toContain(">Submit a new proof</a>");
    expect(h).toContain("new submission");
    expect(h).not.toContain("has ended");
  });
  it("ended campaign: the reason and 'This campaign has ended', no link", () => {
    const h = renderToStaticMarkup(createElement(RedoBox, { offer: "ended", reason: "Show the quote", campaignId: "c-1" }));
    expect(h).toContain("Show the quote");
    expect(h).toContain("This campaign has ended");
    expect(h).not.toContain("href=");
    expect(h).not.toContain("Submit a new proof");
  });
  it("no reason given: no Reason line", () => {
    expect(renderToStaticMarkup(createElement(RedoBox, { offer: "submit-new", reason: null, campaignId: "c" }))).not.toContain("Reason:");
  });
});

describe("Same handle as #N", () => {
  it("compares handles as stored, ignoring case, '@' and x.com links; empty never matches", () => {
    expect(sameHandle("@Dora", "dora")).toBe(true);
    expect(sameHandle("https://x.com/dora", "@DORA")).toBe(true);
    expect(sameHandle("@dora", "@dorab")).toBe(false);
    expect(sameHandle("", "")).toBe(false);
    expect(sameHandleLabel(1)).toBe("Same handle as #1");
  });

  it("the full redo flow: first proof -> redo requested -> new proof as a new submission flagged against #1 -> 'Same handle as #1'", async () => {
    const store = new MemoryStore();
    const c = await createCampaign(store, { name: "Launch", rules: "", endsAt: "2027-01-31" });
    const t = (m: number) => new Date(Date.UTC(2026, 11, 31, 10, m));
    const none = async () => [];
    const first = await submitProof(store, c.id, { name: "Dora", handle: "@dora", proofUrl: "u", imageSrc: "/a.png" }, none, t(0));
    const other = await submitProof(store, c.id, { name: "Sam", handle: "@sam", proofUrl: "u", imageSrc: "/b.png" }, none, t(1));
    const asked = await review(store, first.id, "redo", "Show the full post");
    expect(asked.status).toBe("redo-requested");
    // the new proof: a NEW submission (own id), flagged against the earlier proof of the same handle
    const again = await submitProof(store, c.id, { name: "Dora", handle: "Dora", proofUrl: "u2", imageSrc: "/a2.png" }, async () => [{ otherId: first.id, result: res("needs-a-look") }], t(5));
    expect(again.id).not.toBe(first.id);
    expect(again.status).toBe("flagged");
    const all = await store.listSubmissions(c.id);
    expect(all).toHaveLength(3);
    expect((await store.getSubmission(first.id))!.status).toBe("redo-requested"); // the first proof is unchanged
    const m = sameHandleFlagMatch(again, all);
    expect(m?.other.id).toBe(first.id);
    expect(sameHandleLabel(submissionNumbers(all).get(m!.other.id))).toBe("Same handle as #1");
    // a different handle's flag, or a non-flag "same post" match, is not "same handle"
    const copy = await submitProof(store, c.id, { name: "Eve", handle: "@eve", proofUrl: "u", imageSrc: "/c.png" }, async () => [{ otherId: first.id, result: res("likely-copy") }], t(6));
    const samePost = await submitProof(store, c.id, { name: "Sam", handle: "@sam", proofUrl: "u", imageSrc: "/d.png" }, async () => [{ otherId: other.id, result: res("same-post") }], t(7));
    const all2 = await store.listSubmissions(c.id);
    expect(sameHandleFlagMatch(copy, all2)).toBeUndefined();
    expect(sameHandleFlagMatch(samePost, all2)).toBeUndefined();
  });
});

describe("submitted time in the visitor's local time", () => {
  it("formats like '31 Dec 2026, 11:12' in the given zone", () => {
    expect(localSubmitTime("2026-12-31T10:12:30Z", "Africa/Lagos")).toBe("31 Dec 2026, 11:12");
    expect(localSubmitTime("2026-12-31T10:12:30Z", "UTC")).toBe("31 Dec 2026, 10:12");
    expect(localSubmitTime("2026-12-31T23:30:00Z", "Asia/Tokyo")).toBe("1 Jan 2027, 08:30");
  });
});
