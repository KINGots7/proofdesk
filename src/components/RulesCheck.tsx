"use client";
/**
 * Phase 4: "Check rules" panel in a proof's detail view (preview only: shown only in builds where the Bedrock
 * integration is connected, see aiRulesEnabled()).
 *  - cloud: loads a saved reading (free); otherwise a "Check rules" button asks the server (ownership, limits, one AI
 *    reading, saved). The comparison is plain code and never changes the proof's status.
 *  - demo: saved AI results for a few proofs (public/demo/ai-readings.json); the public demo makes no live AI calls.
 */
import { useEffect, useState } from "react";
import type { Campaign, Submission } from "@/data/types";
import { accessToken } from "@/lib/backend";
import { AI_LABEL, SAVED_AI_LABEL, compareRules, type AiReading, type RuleOutcome, type RulesResult } from "@/lib/rules-check";

/** Inlined at build (next.config.ts): "1" only when the Bedrock integration's variables were present at build. */
export const aiRulesEnabled = () => process.env.AI_RULES_ENABLED === "1";

const OUTCOME_COLOR: Record<RuleOutcome, string> = {
  Matches: "#2b7a4b",
  "Doesn't match": "#c62a2f",
  "Couldn't read": "#475569",
  "Check by eye": "#b45309",
};

/** Handles are long single words: let them break so the table fits a 390 px screen. */
const WRAP = { overflowWrap: "anywhere" as const, wordBreak: "break-word" as const };

export function OutcomePill({ o }: { o: RuleOutcome }) {
  return <span data-testid="rules-outcome" style={{ display: "inline-block", padding: "1px 9px", borderRadius: 999, fontSize: 12, fontWeight: 600, color: "#fff", background: OUTCOME_COLOR[o], whiteSpace: "nowrap" }}>{o}</span>;
}

export function RulesResultView({ result, reading, saved }: { result: RulesResult; reading: AiReading; saved?: string }) {
  return (
    <div data-testid="rules-result">
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
        <OutcomePill o={result.overall} />
        <span className="pill" data-testid="ai-label" style={{ background: "#fef3c7", color: "#92400e", fontSize: 12 }}>{AI_LABEL}</span>
        {saved && <span className="muted" style={{ fontSize: 12 }} data-testid="saved-label">{saved}</span>}
      </div>
      <div className="xscroll">
        <table className="q" style={{ fontSize: 13, width: "100%", tableLayout: "auto" }}>
          <thead><tr><th>Rule</th><th>Expected</th><th>AI read</th><th>Result</th></tr></thead>
          <tbody>
            {result.lines.map((l) => (
              <tr key={l.label}><td style={WRAP}>{l.label}</td><td style={WRAP}>{l.expected}</td><td style={WRAP}>{l.found ?? <span className="muted">not found</span>}</td><td><OutcomePill o={l.outcome} /></td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {reading.cannotRead.length > 0 && <p className="muted" style={{ fontSize: 12, margin: "6px 0 0" }}>Couldn&apos;t read: {reading.cannotRead.join("; ")}</p>}
      <p className="muted" style={{ fontSize: 12, margin: "6px 0 0" }}>
        The AI only reads the screenshot; the comparison is plain code. &quot;Check by eye&quot;: only 0/O or 1/l/I differ. Cropped or hidden text is &quot;Couldn&apos;t read&quot;. This never changes the proof&apos;s status.
      </p>
    </div>
  );
}

interface DemoReadings { mustInclude: string[]; results: Record<string, { reading: AiReading; checkedAt: string }> }
let demoReadings: Promise<DemoReadings | null> | null = null;
const loadDemoReadings = () => (demoReadings ??= fetch("/demo/ai-readings.json").then((r) => (r.ok ? (r.json() as Promise<DemoReadings>) : null)).catch(() => null));

interface CheckBody { saved?: boolean; reading?: AiReading; result?: RulesResult; checkedAt?: string; error?: string }

export function RulesCheck({ s, campaign, mode }: { s: Submission; campaign: Campaign; mode: "local" | "cloud" }) {
  const [state, setState] = useState<{ reading: AiReading; result: RulesResult; saved?: string } | null>(null);
  const [status, setStatus] = useState<"loading" | "none" | "busy" | "done" | "unavailable">("loading");
  const [error, setError] = useState("");
  const must = campaign.mustInclude ?? [];
  useEffect(() => {
    let live = true;
    setState(null); setError(""); setStatus("loading");
    (async () => {
      if (campaign.demo) {
        const d = await loadDemoReadings();
        const hit = d?.results[s.id];
        if (!live) return;
        if (!hit) { setStatus("unavailable"); return; }
        setState({ reading: hit.reading, result: compareRules(hit.reading, s.handle, d!.mustInclude), saved: `${SAVED_AI_LABEL} (${hit.checkedAt.slice(0, 10)})` });
        setStatus("done");
        return;
      }
      if (mode !== "cloud") { setStatus("unavailable"); return; }
      const jwt = await accessToken();
      const r = await fetch(`/api/reviewer/rules-check?submissionId=${encodeURIComponent(s.id)}`, { headers: { authorization: `Bearer ${jwt}` } });
      const j = (await r.json().catch(() => ({}))) as CheckBody;
      if (!live) return;
      if (r.ok && j.saved && j.reading && j.result) { setState({ reading: j.reading, result: j.result, saved: `saved ${j.checkedAt?.slice(0, 16).replace("T", " ")} UTC` }); setStatus("done"); }
      else { setStatus("none"); if (!r.ok) setError(j.error ?? `Could not load (${r.status})`); }
    })().catch((e) => { if (live) { setStatus("none"); setError(String(e instanceof Error ? e.message : e)); } });
    return () => { live = false; };
  }, [s.id, s.handle, campaign.demo, mode, must.join(" ")]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async () => {
    setStatus("busy"); setError("");
    try {
      const jwt = await accessToken();
      const r = await fetch("/api/reviewer/rules-check", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${jwt}` }, body: JSON.stringify({ submissionId: s.id }) });
      const j = (await r.json().catch(() => ({}))) as CheckBody;
      if (!r.ok || !j.reading || !j.result) { setError(j.error ?? `Check failed (${r.status})`); setStatus("none"); return; }
      setState({ reading: j.reading, result: j.result, saved: "saved: viewing it again costs nothing" });
      setStatus("done");
    } catch (e) { setError(String(e instanceof Error ? e.message : e)); setStatus("none"); }
  };

  if (status === "unavailable" && campaign.demo) {
    return <Box><p className="muted" style={{ margin: 0, fontSize: 13 }}>The demo shows saved AI results for 6 proofs (including #100); it makes no live AI calls.</p></Box>;
  }
  if (status === "unavailable") return null;
  return (
    <Box>
      {status === "loading" && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Loading…</p>}
      {(status === "none" || status === "busy") && (
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <button className="btn" data-testid="check-rules" disabled={status === "busy"} onClick={run}>{status === "busy" ? "Reading the screenshot…" : "Check rules"}</button>
          <span className="muted" style={{ fontSize: 12 }}>{AI_LABEL}. Compares the post author{must.length ? ` and Must include (${must.join(" ")})` : ""} with what the AI reads. Never changes the status.</span>
        </div>
      )}
      {status === "done" && state && <RulesResultView {...state} />}
      {error && <p data-testid="rules-error" style={{ color: "#b42318", fontSize: 13, margin: "6px 0 0" }}>{error}</p>}
    </Box>
  );
}

function Box({ children }: { children: React.ReactNode }) {
  return (
    <div className="card" data-testid="rules-check" style={{ marginTop: 16 }}>
      <h3 style={{ fontSize: 15, margin: "0 0 8px" }}>Check rules</h3>
      {children}
    </div>
  );
}
