import type { CompareResult, DifferenceReason, Verdict } from "@/engine/types";
import type { ReactNode } from "react";
import { shortVerdictLabel, verdictLabel } from "@/data/logic";
import { IDENTICAL_NO_BAR, contentDiffersText, isIdenticalNoBar, technicalEvidence } from "./wording";

export const VERDICT_COLOR: Record<Verdict, string> = {
  "likely-copy": "#c62a2f",
  "needs-a-look": "#b45309",
  "same-post": "#475569",
  "not-flagged": "#2b7a4b",
};

/**
 * "Likely copy of #N" (red), "Needs a look: possible copy of #N" (amber), "Same post, different screenshot (#N)"
 * (slate, Phase 1.6, not a flag) or "Not flagged" (green).
 * `small` (narrow queue column) shows the compact form "Likely copy · #N" / "Needs a look · #N"; the full label is the tooltip.
 */
export function VerdictBadge({ verdict, otherNumber, small }: { verdict: Verdict; otherNumber?: number; small?: boolean }) {
  return (
    <span
      data-testid={`verdict-${verdict}`}
      style={{
        display: "inline-block",
        padding: small ? "1px 8px" : "2px 10px",
        borderRadius: 999,
        fontSize: small ? 12 : 13,
        fontWeight: 600,
        color: "#fff",
        background: VERDICT_COLOR[verdict],
        whiteSpace: "nowrap",
      }}
      title={verdictLabel(verdict, otherNumber)}
    >
      {small ? shortVerdictLabel(verdict, otherNumber) : verdictLabel(verdict, otherNumber)}
    </span>
  );
}

/** Measured evidence, strongest first (falls back to flagged reasons for results stored before Phase 1). */
export function EvidenceList({ r, whatsDifferentShown = false }: { r: CompareResult; whatsDifferentShown?: boolean }) {
  const items = technicalEvidence(r, whatsDifferentShown);
  if (!items.length) return <p className="muted" style={{ margin: 0 }}>Nothing measured in common.</p>;
  return (
    <ul data-testid="evidence" style={{ margin: 0, paddingLeft: 20, lineHeight: 1.6 }}>
      {items.map((t) => (
        <li key={t} style={{ fontWeight: /kept for review/.test(t) ? 600 : 400 }}>{t}</li>
      ))}
    </ul>
  );
}

/** Evidence and Signals in a "Technical details" section, closed by default. */
export function TechnicalDetails({ r, whatsDifferentShown, signals }: { r: CompareResult; whatsDifferentShown: boolean; signals: ReactNode }) {
  return (
    <details data-testid="technical-details" style={{ marginTop: 14 }}>
      <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 14 }}>Technical details</summary>
      <h3 style={{ fontSize: 14, margin: "10px 0 6px" }}>Evidence (measured)</h3>
      <EvidenceList r={r} whatsDifferentShown={whatsDifferentShown} />
      <h3 style={{ fontSize: 14, margin: "14px 0 6px" }}>Signals</h3>
      <div className="xscroll">{signals}</div>
      <RuleFootnote r={r} />
    </details>
  );
}

/** Phase 4: the "Likely copy needs at most 1% ..." rule, moved from under "What's different" into Technical details. */
export function ruleFootnote(r: CompareResult): string | null {
  const d = r.difference;
  if (!d) return null;
  return d.verdict === "same-post"
    ? "Likely copy needs at most 1% of content areas to differ and a matching status bar. Needs a look: content differs at most 0.5% (status bar unreadable or at most half of it differs), or status bar differs at most 5% and content at most 20%, or the images could not be lined up. Anything else the first check matched is Same post, different screenshot (not flagged)."
    : "Likely copy needs at most 1% of content areas to differ and a matching status bar. Anything else the first check flagged is Needs a look.";
}

function RuleFootnote({ r }: { r: CompareResult }) {
  const t = ruleFootnote(r);
  if (!t) return null;
  return (
    <>
      <h3 style={{ fontSize: 14, margin: "14px 0 6px" }}>Rule</h3>
      <p data-testid="rule-footnote" className="muted" style={{ margin: 0, fontSize: 12 }}>{t}</p>
    </>
  );
}

/**
 * The intro under the badge in a pair view. Case 1 (identical content, no status bar): the reviewer's plain sentence
 * replaces the grey explainer. Otherwise the grey explainer plus `extra`.
 */
export function VerdictIntro({ r, extra }: { r: CompareResult; extra?: string }) {
  if (isIdenticalNoBar(r)) return <p data-testid="verdict-intro" data-case="identical-no-bar" style={{ fontSize: 14, lineHeight: 1.5, margin: "8px 0" }}>{IDENTICAL_NO_BAR}</p>;
  return <p data-testid="verdict-intro" className="muted" style={{ fontSize: 13, lineHeight: 1.5 }}>{verdictExplainer(r.verdict)}{extra ? ` ${extra}` : ""}</p>;
}

/** One line under the badge that says what the verdict means (no claims beyond what was measured). */
export function verdictExplainer(v: Verdict): string {
  if (v === "likely-copy") return "Very strong match with the earlier submission. Check both contributors before deciding.";
  if (v === "needs-a-look") return "Weaker or conflicting match with the earlier submission. Not cleared automatically: a reviewer decides.";
  if (v === "same-post") return "Matches the earlier submission at first, but lined up on top of each other the two screenshots clearly differ (marked): most likely two people screenshotting the same post. Not flagged; shown so you can check.";
  return "No match strong enough to flag.";
}

const REASON_TEXT: Record<DifferenceReason, string> = {
  match: "Lined up on top of each other, the two images are the same: content and status bar match.",
  "not-aligned": "The two images could not be lined up (too few matching features after resizing), so they were not compared area by area.",
  "too-few-body-tiles": "Too little of the two images overlaps after lining them up to compare them area by area.",
  "body-differs": "Lined up on top of each other, parts of the content differ (marked).",
  "status-bar-missing": "The status bar (clock, battery) is not visible in both images, so this cannot be a Likely copy.",
  "status-bar-differs": "Lined up on top of each other, the status bar differs (marked): for example a different clock or battery.",
  "same-post": "Lined up on top of each other, the content and status bar differ clearly (marked): same post, different screenshot.",
};

/** Phase 1.5 "What's different": the difference check's summary next to the images with the differing areas marked. */
export function WhatsDifferent({ r }: { r: CompareResult }) {
  const d = r.difference;
  if (!d) {
    return (
      <p className="muted" style={{ margin: 0, fontSize: 13 }} data-testid="whats-different">
        {r.verdict === "not-flagged" ? "Not flagged, so the difference check did not run." : "The difference check did not run for this pair (image not available): kept for review."}
      </p>
    );
  }
  const bar = d.areas.filter((a) => a.part === "status-bar");
  const body = d.areas.filter((a) => a.part === "body");
  const pct = d.body.tiles ? ((100 * d.body.differ) / d.body.tiles).toFixed(1) : "0";
  const differs = contentDiffersText(d);
  return (
    <div data-testid="whats-different" style={{ fontSize: 14, lineHeight: 1.5 }}>
      {!isIdenticalNoBar(r) && <p style={{ margin: "0 0 6px" }}>{REASON_TEXT[d.reason]}</p>}
      {differs && <p data-testid="content-differs" style={{ margin: "0 0 6px", fontWeight: 600 }}>{differs}</p>}
      {d.aligned && (
        <ul style={{ margin: 0, paddingLeft: 20 }}>
          <li>
            <Swatch c={DIFF_SWATCH.body} /> Content: {d.body.differ} of {d.body.tiles} areas differ ({pct}%){body.length ? `, ${body.length} marked region${body.length === 1 ? "" : "s"}` : ""}
          </li>
          <li>
            <Swatch c={DIFF_SWATCH["status-bar"]} /> Status bar:{" "}
            {d.bar.tiles < 4 ? "not visible in both images" : d.bar.differ ? `${d.bar.differ} of ${d.bar.tiles} areas differ${bar.length ? `, ${bar.length} marked region${bar.length === 1 ? "" : "s"}` : ""}` : `matches (${d.bar.tiles} areas)`}
          </li>
        </ul>
      )}
    </div>
  );
}

const DIFF_SWATCH = { "status-bar": "#d6409f", body: "#f76b15" } as const;
function Swatch({ c }: { c: string }) {
  return <span style={{ display: "inline-block", width: 11, height: 11, border: `2.5px solid ${c}`, background: `${c}2e`, verticalAlign: "-1px", marginRight: 2 }} />;
}
