import type { CompareResult, DifferenceReason, Verdict } from "@/engine/types";
import { shortVerdictLabel, verdictLabel } from "@/data/logic";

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
export function EvidenceList({ r }: { r: CompareResult }) {
  const items = r.evidence ?? r.reasons.filter((x) => x.flagged).map((x) => x.text);
  if (!items.length) return <p className="muted" style={{ margin: 0 }}>Nothing measured in common.</p>;
  return (
    <ul data-testid="evidence" style={{ margin: 0, paddingLeft: 20, lineHeight: 1.6 }}>
      {items.map((t) => (
        <li key={t} style={{ fontWeight: /kept for review/.test(t) ? 600 : 400 }}>{t}</li>
      ))}
    </ul>
  );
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
  return (
    <div data-testid="whats-different" style={{ fontSize: 14, lineHeight: 1.5 }}>
      <p style={{ margin: "0 0 6px" }}>{REASON_TEXT[d.reason]}</p>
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
      <p className="muted" style={{ margin: "6px 0 0", fontSize: 12 }}>
        {d.verdict === "same-post"
          ? "Likely copy needs at most 1% of content areas to differ and a matching status bar. Needs a look: content differs at most 0.5% (status bar unreadable or at most half of it differs), or status bar differs at most 5% and content at most 20%, or the images could not be lined up. Anything else the first check matched is Same post, different screenshot (not flagged)."
          : "Likely copy needs at most 1% of content areas to differ and a matching status bar. Anything else the first check flagged is Needs a look."}
      </p>
    </div>
  );
}

const DIFF_SWATCH = { "status-bar": "#d6409f", body: "#f76b15" } as const;
function Swatch({ c }: { c: string }) {
  return <span style={{ display: "inline-block", width: 11, height: 11, border: `2.5px solid ${c}`, background: `${c}2e`, verticalAlign: "-1px", marginRight: 2 }} />;
}
