import type { CompareResult, Verdict } from "@/engine/types";
import { shortVerdictLabel, verdictLabel } from "@/data/logic";

export const VERDICT_COLOR: Record<Verdict, string> = {
  "likely-copy": "#c62a2f",
  "needs-a-look": "#b45309",
  "not-flagged": "#2b7a4b",
};

/**
 * "Likely copy of #N" (red), "Needs a look: possible copy of #N" (amber) or "Not flagged" (green).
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
  return "No match strong enough to flag.";
}
