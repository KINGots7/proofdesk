import { describe, expect, it } from "vitest";
import {
  BOM, EXPORT_COLUMNS, csvField, exportRows, isoWithOffset, parseCsv, parseMappingCsv, planBatch, submissionsCsv, toCsv,
} from "../src/data/csv";
import type { CompareResult } from "../src/engine/types";
import type { Submission } from "../src/data/types";

const result = (text: string): CompareResult =>
  ({ outcome: "same-image", isDuplicate: true, flags: ["hash"], reasons: [{ kind: "hash", flagged: true, text }, { kind: "info-content", flagged: false, text: "info only" }] }) as unknown as CompareResult;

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
    status: "rejected", reason: "Copied proof,\nsee match", matches: [{ otherId: "a1", result: result("Near-identical image") }],
  });
  const c = sub({ id: "c3", name: "Chi", handle: "@chi", submittedAt: "2026-12-14T10:00:00.000Z", status: "flagged", matches: [{ otherId: "a1", result: result("Same content") }] });
  const d = sub({ id: "d4", name: "Dana", handle: "@dana", submittedAt: "2026-12-14T11:00:00.000Z", status: "redo-requested" });

  it("has the documented columns and a BOM", () => {
    const csv = submissionsCsv([d, c, b, a]);
    expect(csv.startsWith(BOM)).toBe(true);
    const rows = parseCsv(csv);
    expect(rows[0]).toEqual([...EXPORT_COLUMNS]);
    expect(rows).toHaveLength(5);
    expect(rows.slice(1).map((r) => r[0])).toEqual(["a1", "b2", "c3", "d4"]); // oldest first
    expect(rows.every((r) => r.length === EXPORT_COLUMNS.length)).toBe(true);
  });
  it("fills flag status, reasons, matched submission and decision", () => {
    const rows = exportRows([a, b, c, d]);
    const [ra, rb, rc, rd] = rows;
    expect(ra).toEqual(["a1", "Ada, Lovelace", "@ada", "https://x.com/ada/status/1", "2026-12-14T08:00:00+00:00", "flagged",
      "Near-identical image; Same content", "b2 Ben \"B\" @ben; c3 Chi @chi", "approved", ""]);
    expect(rb).toEqual(["b2", 'Ben "B"', "@ben", "https://x.com/ben/status/2", "2026-12-14T09:30:15+00:00", "flagged",
      "Near-identical image", "a1 Ada, Lovelace @ada", "rejected", "Copied proof,\nsee match"]);
    expect(rc![8]).toBe("pending");
    expect(rd!.slice(5)).toEqual(["not flagged", "", "", "redo requested", ""]);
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
