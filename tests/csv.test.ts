import { describe, expect, it } from "vitest";
import {
  BOM, EXPORT_COLUMNS, csvField, exportRows, isoWithOffset, parseCsv, parseMappingCsv, planBatch, submissionsCsv, toCsv,
} from "../src/data/csv";
import type { CompareResult } from "../src/engine/types";
import type { Submission } from "../src/data/types";

/** Result stored before Phase 1 (no verdict, no evidence). */
const legacy = (text: string): CompareResult =>
  ({ outcome: "same-image", isDuplicate: true, flags: ["hash"], reasons: [{ kind: "hash", flagged: true, text }, { kind: "info-content", flagged: false, text: "info only" }] }) as unknown as CompareResult;
const likely = { outcome: "same-image", isDuplicate: true, verdict: "likely-copy", flags: ["hash"], reasons: [], metrics: { contentInliers: 900 },
  evidence: ["near-identical image hash (distance 0 of 64)", "900 matching features"] } as unknown as CompareResult;
const look = { outcome: "not-duplicate", isDuplicate: false, verdict: "needs-a-look", flags: [], vetoedFlags: ["content-match"], reasons: [], metrics: { contentInliers: 230 },
  evidence: ["230 matching features", "different status-bar clocks 2:14 vs 9:10 (feature match kept for review)"] } as unknown as CompareResult;

const sub = (p: Partial<Submission> & { id: string; submittedAt: string }): Submission => ({
  campaignId: "c1", name: "", handle: "", proofUrl: "", status: "pending", matches: [], redoCount: 0, ...p,
});

describe("csv escaping", () => {
  it("quotes commas, quotes and newlines, leaves plain fields alone", () => {
    expect(csvField("plain")).toBe("plain");
    expect(csvField("a,b")).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField("line1\nline2")).toBe('"line1\nline2"');
    expect(csvField("cr\r\nlf")).toBe('"cr\r\nlf"');
    expect(csvField(" padded ")).toBe('" padded "');
    expect(csvField(undefined)).toBe("");
    expect(csvField("Zoë 🚀")).toBe("Zoë 🚀");
  });
  it("neutralises spreadsheet formulas but keeps X handles", () => {
    expect(csvField("=HYPERLINK(\"x\")")).toBe('"\'=HYPERLINK(""x"")"');
    expect(csvField("+1")).toBe("'+1");
    expect(csvField("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvField("@demo_ada0")).toBe("@demo_ada0");
  });
  it("round-trips through the parser", () => {
    const rows = [["a", "b,c", 'd "e"'], ["multi\nline", "", "x"]];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
});

describe("review queue export", () => {
  const a = sub({ id: "a1", name: "Ada, Lovelace", handle: "@ada", proofUrl: "https://x.com/ada/status/1", submittedAt: "2026-12-14T08:00:00.000Z", status: "approved" });
  const b = sub({
    id: "b2", name: 'Ben "B"', handle: "@ben", proofUrl: "https://x.com/ben/status/2", submittedAt: "2026-12-14T09:30:15.000Z",
    status: "rejected", reason: "Copied proof,\nsee match", matches: [{ otherId: "a1", result: likely }],
  });
  const c = sub({ id: "c3", name: "Chi", handle: "@chi", submittedAt: "2026-12-14T10:00:00.000Z", status: "flagged", matches: [{ otherId: "a1", result: look }] });
  const d = sub({ id: "d4", name: "Dana", handle: "@dana", submittedAt: "2026-12-14T11:00:00.000Z", status: "redo-requested" });

  it("has the documented columns and a BOM", () => {
    const csv = submissionsCsv([d, c, b, a]);
    expect(csv.startsWith(BOM)).toBe(true);
    const rows = parseCsv(csv);
    expect(rows[0]).toEqual([...EXPORT_COLUMNS]);
    expect(rows).toHaveLength(5);
    expect(rows.slice(1).map((r) => r.slice(0, 2))).toEqual([["1", "a1"], ["2", "b2"], ["3", "c3"], ["4", "d4"]]); // oldest first = #1
    expect(rows.every((r) => r.length === EXPORT_COLUMNS.length)).toBe(true);
  });
  it("fills number, verdict, evidence, matched submission and decision (later submission only)", () => {
    const rows = exportRows([a, b, c, d]);
    const [ra, rb, rc, rd] = rows;
    // a1 is the earlier submission both b2 and c3 matched: it is NOT flagged (the queue rule)
    expect(ra).toEqual(["1", "a1", "Ada, Lovelace", "@ada", "https://x.com/ada/status/1", "2026-12-14T08:00:00+00:00", "Not flagged", "", "", "approved", ""]);
    expect(rb).toEqual(["2", "b2", 'Ben "B"', "@ben", "https://x.com/ben/status/2", "2026-12-14T09:30:15+00:00", "Likely copy of #1",
      "vs #1: near-identical image hash (distance 0 of 64); 900 matching features", "#1 a1 Ada, Lovelace @ada (likely copy)", "rejected", "Copied proof,\nsee match"]);
    expect(rc!.slice(6, 9)).toEqual(["Needs a look: possible copy of #1", "vs #1: 230 matching features; different status-bar clocks 2:14 vs 9:10 (feature match kept for review)", "#1 a1 Ada, Lovelace @ada (needs a look)"]);
    expect(rc![9]).toBe("pending");
    expect(rd!.slice(6)).toEqual(["Not flagged", "", "", "redo requested", ""]);
  });
  it("results stored before Phase 1 (no verdict / evidence) still export as Needs a look with their flagged reasons", () => {
    const old = sub({ id: "e5", submittedAt: "2026-12-14T12:00:00.000Z", status: "flagged", matches: [{ otherId: "a1", result: legacy("Near-identical image") }] });
    const r = exportRows([a, old]).find((x) => x[1] === "e5")!;
    expect(r.slice(6, 8)).toEqual(["Needs a look: possible copy of #1", "vs #1: Near-identical image"]);
  });
  it("a submission with only a later match is not flagged, in either verdict level", () => {
    const x = sub({ id: "x1", submittedAt: "2026-12-14T08:00:00.000Z" });
    const y = sub({ id: "y2", submittedAt: "2026-12-14T09:00:00.000Z", status: "flagged", matches: [{ otherId: "x1", result: look }] });
    const [rx, ry] = exportRows([y, x]);
    expect(rx!.slice(6, 9)).toEqual(["Not flagged", "", ""]);
    expect(ry![6]).toBe("Needs a look: possible copy of #1");
  });
  it("writes ISO 8601 times with an offset", () => {
    expect(isoWithOffset("2026-12-14T08:00:00.000Z")).toBe("2026-12-14T08:00:00+00:00");
    expect(isoWithOffset("2026-12-14T08:00:00.250Z")).toBe("2026-12-14T08:00:00.250+00:00");
  });
});

describe("batch upload mapping CSV", () => {
  it("accepts header case and aliases, quoted fields, BOM and CRLF", () => {
    const text = '﻿FileName,Name,X_Handle,Proof URL\r\nshot1.jpg,"Okafor, Ada",@ada,https://x.com/ada/status/1\r\nSHOT2.PNG,Ben,ben,\r\n';
    const { entries, warnings } = parseMappingCsv(text);
    expect(warnings).toEqual([]);
    expect(entries.get("shot1.jpg")).toEqual({ name: "Okafor, Ada", handle: "@ada", proofUrl: "https://x.com/ada/status/1" });
    expect(entries.get("shot2.png")).toEqual({ name: "Ben", handle: "ben", proofUrl: "" });
  });
  it("reports a missing filename column and duplicates", () => {
    expect(parseMappingCsv("name,handle\nA,@a\n").warnings[0]).toMatch(/No filename column/);
    const dup = parseMappingCsv("file,handle\na.jpg,@a\na.jpg,@b\n");
    expect(dup.entries.get("a.jpg")?.handle).toBe("@a");
    expect(dup.warnings[0]).toMatch(/more than once/);
  });
  it("maps files case-insensitively, falls back to the file name and lists unmatched files and rows", () => {
    const { entries } = parseMappingCsv("filename,name,handle,proof_link\nShot1.JPG,Ada,@ada,https://x.com/a/status/1\nmissing.jpg,Zed,@zed,\nnoname.jpg,,@nn,\n");
    const { items, unusedRows } = planBatch(["shot1.jpg", "@kemi_proof.png", "noname.jpg"], entries);
    expect(items[0]).toEqual({ fileName: "shot1.jpg", fromCsv: true, name: "Ada", handle: "@ada", proofUrl: "https://x.com/a/status/1" });
    expect(items[1]).toEqual({ fileName: "@kemi_proof.png", fromCsv: false, name: "@kemi", handle: "@kemi", proofUrl: "" });
    expect(items[2]!.name).toBe("@nn");
    expect(unusedRows).toEqual(["missing.jpg"]);
  });
  it("without a CSV keeps the file-name fallback", () => {
    expect(planBatch(["handle.jpg"], null)).toEqual({ items: [{ fileName: "handle.jpg", fromCsv: false, name: "handle", handle: "handle", proofUrl: "" }], unusedRows: [] });
  });
});
