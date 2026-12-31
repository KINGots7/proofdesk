/**
 * Reviewer-facing wording (Phase 3D, wording and layout only: no engine change). Pure functions so they can be tested
 * without a browser; the components in verdict.tsx and ReviewClient.tsx render them.
 */
import { DEFAULT_CONFIG } from "@/engine/config";
import type { CompareResult, DifferenceResult } from "@/engine/types";

/** Case 1: the visible content is identical (<= 1% of areas differ) but the status bar is missing. */
export const IDENTICAL_NO_BAR =
  "The visible content is identical. The status bar was cropped out or isn't visible, so we can't confirm it's the same file. Check both contributors.";

const pctOf = (d: DifferenceResult) => (d.body.tiles ? (100 * d.body.differ) / d.body.tiles : 0);

/** Lined up, enough content areas, at most 1% of them differ, and the status bar is not visible in both images. */
export function isIdenticalNoBar(r: CompareResult): boolean {
  const d = r.difference;
  if (!d || r.verdict !== "needs-a-look" || !d.aligned) return false;
  const cfg = DEFAULT_CONFIG;
  return d.body.tiles >= cfg.diffBodyMinTiles && d.body.differ <= cfg.diffBodyMaxDifferFrac * d.body.tiles && d.bar.tiles < cfg.diffBarMinTiles;
}

/** Case 2: more than 1% of the content differs: say how much, in plain words. Undefined otherwise. */
export function contentDiffersText(d: DifferenceResult | undefined): string | undefined {
  if (!d || !d.aligned || !d.body.tiles) return undefined;
  const p = pctOf(d);
  if (p <= 100 * DEFAULT_CONFIG.diffBodyMaxDifferFrac) return undefined;
  const r = Math.round(p);
  const amount = r <= 1 ? "Just over 1%" : r >= 100 ? "All" : `About ${r}%`;
  const share = r >= 50 ? (r >= 100 ? " (all of it)" : r >= 90 ? " (nearly all of it)" : " (more than half)") : r >= 25 ? ` (about 1 in ${Math.round(100 / r)})` : "";
  return `${amount}${share} of the visible content is different between the two screenshots: ${d.body.differ} of ${d.body.tiles} areas.`;
}

/**
 * Evidence lines for "Technical details": the difference-check lines are left out when "What's different" already
 * shows them, and repeated lines are shown once.
 */
export function technicalEvidence(r: CompareResult, whatsDifferentShown: boolean): string[] {
  const items = r.evidence ?? r.reasons.filter((x) => x.flagged).map((x) => x.text);
  const dup = /^(difference check: \d+ of \d+ content areas differ|status bar (not visible in both images|differs|matches))/;
  const out: string[] = [];
  for (const t of items) {
    if (whatsDifferentShown && r.difference && dup.test(t)) continue;
    // the same fact said again: an earlier line already contains it ("612 matching features"), or the strip count
    // ("matching areas: 3 of 10 strips") is already given ("... only in 3 of 10 strips")
    if (out.some((o) => o.includes(t))) continue;
    const strips = /^matching areas: (\d+) of (\d+) strips$/.exec(t);
    if (strips && out.some((o) => o.includes(`in ${strips[1]} of ${strips[2]} strips`) || o.includes(`in ${strips[1]} of ${strips[2]} screen strips`))) continue;
    out.push(t);
  }
  return out;
}

export type SignalState = { state: "matched" | "partly" | "no"; text: string };

/**
 * The "Matched" cell of a signal: "matched" when it counted towards the flag; "yes, but ..." when the value meets its
 * own rule but something else stopped it from counting; "no" only when the value does not meet its rule.
 */
export function signalStates(r: CompareResult): { hash: SignalState; content: SignalState; spread: SignalState } {
  const cfg = DEFAULT_CONFIG;
  const m = r.metrics;
  const hashHit = r.flags.includes("hash") || r.flags.includes("hash+content");
  const contentHit = r.flags.some((f) => f !== "hash");
  const vetoed = r.vetoedFlags.length > 0;
  const spreadOk = m.stripSpread >= cfg.minStripSpread;
  const contentOk = m.contentInliers >= cfg.contentMatch || (m.hashDistance <= cfg.hashNear && m.contentInliers >= cfg.hashContentInliers);
  const matched = { state: "matched", text: "● matched" } as const;
  const no = { state: "no", text: "○ no" } as const;
  const but = (why: string): SignalState => ({ state: "partly", text: `◐ yes, but ${why}` });
  const hash: SignalState = hashHit ? matched : m.hashDistance <= cfg.hashSame ? but("re-framed image: needs matching features too") : no;
  const content: SignalState = contentHit
    ? matched
    : contentOk
      ? but(!spreadOk ? `only in ${m.stripSpread} of ${cfg.strips} strips` : vetoed ? "the clocks differ" : "not used for this pair")
      : no;
  const spread: SignalState = contentHit && spreadOk
    ? matched
    : spreadOk
      ? but(vetoed ? "the clocks differ" : `only ${m.contentInliers} matching features`)
      : no;
  return { hash, content, spread };
}

/**
 * Redo fix (layout): a submit time in the visitor's local time zone, e.g. "31 Dec 2026, 11:12". `timeZone` is only for
 * tests; the status page leaves it out so the browser's own zone is used (rendered after loading, never on the server).
 */
export function localSubmitTime(iso: string, timeZone?: string): string {
  return new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, ...(timeZone ? { timeZone } : {}) });
}
