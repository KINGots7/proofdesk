/**
 * CSV helpers for the reviewer dashboard: export of the review queue and the optional filename -> contributor
 * mapping for batch uploads. Pure functions (no DOM), unit-tested in tests/csv.test.ts.
 */
import { ownMatches, submissionNumbers, submissionVerdict, verdictLabel, type MatchView } from "./logic";
import type { Submission, SubmissionStatus } from "./types";

/** UTF-8 byte order mark: makes Excel open the file as UTF-8 (names with accents, emoji, …). */
export const BOM = "﻿";

/**
 * Quote a field when needed (RFC 4180: comma, quote, CR/LF; quotes doubled). Cells that a spreadsheet would run
 * as a formula (=, +, -, @, tab, CR at the start) get a leading apostrophe, except plain X handles like "@name".
 */
export function csvField(value: unknown): string {
  let s = value == null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s) && !/^@[A-Za-z0-9_]+$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: unknown[][]): string {
  return rows.map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n";
}

export const EXPORT_COLUMNS = [
  "number",
  "submission_id",
  "name",
  "x_handle",
  "proof_link",
  "submitted_at",
  "flag_status",
  "flag_evidence",
  "matched_submissions",
  "decision",
  "decision_reason",
] as const;

const DECISION: Record<SubmissionStatus, string> = {
  pending: "pending",
  flagged: "pending",
  approved: "approved",
  rejected: "rejected",
  "redo-requested": "redo requested",
};

/** ISO 8601 with an explicit offset, e.g. 2026-12-14T08:05:00+00:00 (times are stored in UTC). */
export function isoWithOffset(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace(/\.000Z$/, "Z").replace(/Z$/, "+00:00");
}

/** Evidence of one stored match (results stored before Phase 1 have no evidence list: use their flagged reasons). */
function evidenceOf(m: MatchView): string[] {
  return m.ref.result.evidence ?? m.ref.result.reasons?.filter((r) => r.flagged).map((r) => r.text) ?? [];
}

/**
 * One row per submission (oldest first, "number" = #N in the campaign). Like the review queue, a submission is flagged
 * only by its OWN matches against earlier submissions ("Likely copy of #N" or "Needs a look"); the earlier submission
 * it matched is not flagged by that match.
 */
export function exportRows(subs: Submission[]): string[][] {
  const sorted = [...subs].sort((a, b) => a.submittedAt.localeCompare(b.submittedAt) || a.id.localeCompare(b.id));
  const num = submissionNumbers(subs);
  return sorted.map((s) => {
    const ms = ownMatches(s, subs);
    const v = submissionVerdict(s);
    const evidence = ms.map((m) => `vs #${num.get(m.other.id)}: ${evidenceOf(m).join("; ")}`);
    const matched = ms.map((m) => [`#${num.get(m.other.id)}`, m.other.id, m.other.name, m.other.handle, `(${verdictLabel(m.verdict).toLowerCase()})`].filter(Boolean).join(" "));
    return [
      String(num.get(s.id)),
      s.id,
      s.name,
      s.handle,
      s.proofUrl,
      isoWithOffset(s.submittedAt),
      ms.length ? verdictLabel(v, num.get(ms[0]!.other.id)) : "Not flagged",
      evidence.join(" | "),
      matched.join("; "),
      DECISION[s.status],
      s.reason ?? "",
    ];
  });
}

/** Full CSV file contents (with BOM) for the review queue of one campaign. */
export function submissionsCsv(subs: Submission[]): string {
  return BOM + toCsv([[...EXPORT_COLUMNS], ...exportRows(subs)]);
}

export function csvFileName(campaignName: string, now = new Date()): string {
  const slug = campaignName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "campaign";
  return `proofdesk-${slug}-${now.toISOString().slice(0, 10)}.csv`;
}

/** RFC 4180 parser: quoted fields with commas, doubled quotes and newlines; CRLF or LF; strips a BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

export interface MappingEntry {
  name: string;
  handle: string;
  proofUrl: string;
}

const ALIASES: Record<keyof MappingEntry | "filename", string[]> = {
  filename: ["filename", "file", "file_name", "image", "image_name", "screenshot", "screenshot_file"],
  name: ["name", "full_name", "contributor", "contributor_name", "display_name"],
  handle: ["handle", "x_handle", "twitter_handle", "x", "twitter", "username", "x_username"],
  proofUrl: ["proof_link", "proof_url", "proof", "link", "url", "post_url", "post_link", "tweet_url", "x_link"],
};

const normHeader = (h: string) => h.trim().toLowerCase().replace(/[\s\-.]+/g, "_");
/** Key used to match a CSV filename with an uploaded file: base name, case-insensitive. */
export const fileKey = (f: string) => f.trim().replace(/^.*[\\/]/, "").toLowerCase();

export interface ParsedMapping {
  entries: Map<string, MappingEntry>;
  /** Problems worth showing (missing filename column, duplicate rows). */
  warnings: string[];
}

/** Parse a batch-upload mapping CSV: filename,name,handle,proof_link (header names are case-insensitive, aliases accepted). */
export function parseMappingCsv(text: string): ParsedMapping {
  const rows = parseCsv(text);
  const entries = new Map<string, MappingEntry>();
  const warnings: string[] = [];
  if (!rows.length) return { entries, warnings: ["The CSV is empty"] };
  const header = rows[0]!.map(normHeader);
  const col = (k: keyof typeof ALIASES) => header.findIndex((h) => ALIASES[k].includes(h));
  const fi = col("filename");
  if (fi < 0) return { entries, warnings: [`No filename column found (expected one of: ${ALIASES.filename.join(", ")})`] };
  const ni = col("name"), hi = col("handle"), pi = col("proofUrl");
  if (hi < 0 && ni < 0 && pi < 0) warnings.push("No name, handle or proof link column found");
  for (const r of rows.slice(1)) {
    const key = fileKey(r[fi] ?? "");
    if (!key) continue;
    if (entries.has(key)) warnings.push(`${r[fi]!.trim()} is listed more than once; using the first row`);
    else entries.set(key, { name: (r[ni] ?? "").trim(), handle: (r[hi] ?? "").trim(), proofUrl: (r[pi] ?? "").trim() });
  }
  return { entries, warnings };
}

/** Fallback when a file is not in the mapping: handle from the file name ("@handle_anything.jpg" or "handle.jpg"). */
export function handleFromFileName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, "").split(/[\s_-]+/)[0] ?? "";
}

export interface BatchPlanItem extends MappingEntry {
  fileName: string;
  /** True when the details came from the CSV, false when they were guessed from the file name. */
  fromCsv: boolean;
}

/** Contributor details for each uploaded file, plus the CSV rows that matched no uploaded file. */
export function planBatch(fileNames: string[], mapping: Map<string, MappingEntry> | null): { items: BatchPlanItem[]; unusedRows: string[] } {
  const used = new Set<string>();
  const items = fileNames.map((fileName) => {
    const m = mapping?.get(fileKey(fileName));
    if (m) {
      used.add(fileKey(fileName));
      const handle = m.handle;
      return { fileName, fromCsv: true, name: m.name || handle, handle, proofUrl: m.proofUrl };
    }
    const h = handleFromFileName(fileName);
    return { fileName, fromCsv: false, name: h, handle: h, proofUrl: "" };
  });
  const unusedRows = mapping ? [...mapping.keys()].filter((k) => !used.has(k)) : [];
  return { items, unusedRows };
}
