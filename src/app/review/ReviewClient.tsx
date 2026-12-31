"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { loadImageFromBlob } from "@/engine/browser";
import { DEFAULT_CONFIG, fingerprint, init, type CompareResult, type Fingerprint } from "@/engine/index";
import { TechnicalDetails, VERDICT_COLOR, VerdictBadge, verdictExplainer } from "@/components/verdict";
import { signalStates, type SignalState } from "@/components/wording";
import { verdictLabel } from "@/data/logic";
import { compareTwoStage } from "@/lib/ocr";
import { DEFAULT_PAIR_ID, DEMO_PAIRS, type DemoPair, type DemoSubmission } from "./demo-data";

export const REGION_COLORS = ["#e5484d", "#0090ff", "#30a46c", "#f76b15", "#8e4ec6", "#d6409f", "#12a594", "#ffb224"];

// Fingerprints are computed once per image (client-side) and reused across pairs.
const fpCache = new Map<string, Promise<Fingerprint>>();
const imgCache = new Map<string, Promise<ImageData>>();
function imageOf(sub: DemoSubmission): Promise<ImageData> {
  let p = imgCache.get(sub.id);
  if (!p) {
    p = (async () => {
      const res = await fetch(sub.src);
      if (!res.ok) throw new Error(`Could not load ${sub.src}`);
      return (await loadImageFromBlob(await res.blob())) as ImageData;
    })();
    imgCache.set(sub.id, p);
  }
  return p;
}
function fingerprintOf(sub: DemoSubmission): Promise<Fingerprint> {
  let p = fpCache.get(sub.id);
  if (!p) {
    p = (async () => {
      await init();
      return fingerprint(await imageOf(sub));
    })();
    fpCache.set(sub.id, p);
  }
  return p;
}

async function comparePair(pair: DemoPair): Promise<CompareResult> {
  const [a, b] = await Promise.all([fingerprintOf(pair.a), fingerprintOf(pair.b)]);
  // Same as the eval: status-bar clock OCR (tesseract.js, tessdata_fast, served from /tesseract) runs lazily,
  // only when the clocks could change the outcome, and applies the clock-mismatch veto.
  return compareTwoStage(a, b, { a: () => imageOf(pair.a), b: () => imageOf(pair.b) });
}

export function fmtTime(iso: string) {
  return new Date(iso).toLocaleString("en-GB", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }) + " UTC";
}

export const DIFF_COLORS = { "status-bar": "#d6409f", body: "#f76b15" } as const;

/**
 * A proof with an overlay. mode "matches": matching features and matched areas (first stage). mode "diff": the
 * Phase 1.5 difference check's differing areas (boxes, status bar in pink, content in orange).
 */
export function ImageWithOverlay({
  sub,
  label,
  side,
  result,
  width = 300,
  mode = "matches",
}: {
  sub: DemoSubmission;
  label: string;
  side: "a" | "b";
  result: CompareResult | null;
  width?: number;
  mode?: "matches" | "diff";
}) {
  const dims = result ? (side === "a" ? result.imageA : result.imageB) : null;
  const showDiff = mode === "diff" && !!result?.difference;
  const points = result && !showDiff ? result.matches[side] : [];
  const regions = result && !showDiff ? result.matches.regions : [];
  const areas = showDiff ? result!.difference!.areas : [];
  return (
    <figure className="shot" style={{ margin: 0, width, maxWidth: "100%", minWidth: 0 }}>
      <figcaption style={{ marginBottom: 8, fontSize: 14, lineHeight: 1.4, overflowWrap: "anywhere" }}>
        <div style={{ fontSize: 12, color: "#6b7280", textTransform: "uppercase", letterSpacing: 0.5 }}>{label}</div>
        <div style={{ fontWeight: 600 }}>
          {sub.name} <span style={{ fontWeight: 400, color: "#4b5563" }}>{sub.handle}</span>
        </div>
        <div style={{ color: "#4b5563" }}>Submitted {fmtTime(sub.submittedAt)}</div>
      </figcaption>
      <div style={{ position: "relative", border: "1px solid #d1d5db", borderRadius: 6, lineHeight: 0 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={sub.src || undefined} alt={`Proof screenshot from ${sub.handle}`} style={{ width: "100%", height: "auto", display: "block", borderRadius: 6 }} />
        {dims && (
          <svg
            data-testid={`overlay-${side}`}
            viewBox={`0 0 ${dims.width} ${dims.height}`}
            preserveAspectRatio="none"
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", overflow: "hidden" }}
          >
            {dims && areas.map((ar, i) => {
              const bx = ar[side];
              const c = DIFF_COLORS[ar.part];
              return (
                <rect key={`d${i}`} data-testid="diff-area" x={bx.x * dims.width} y={bx.y * dims.height} width={Math.max(bx.w * dims.width, 2)} height={Math.max(bx.h * dims.height, 2)}
                  fill={c} fillOpacity={0.18} stroke={c} strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
              );
            })}
            {points.map((p, i) => (
              <circle key={`p${i}`} cx={p.x} cy={p.y} r={3} fill="#facc15" fillOpacity={0.85} />
            ))}
            {regions.map((r, i) => {
              const c = REGION_COLORS[i % REGION_COLORS.length];
              const reg = r[side];
              return (
                <g key={`r${i}`}>
                  <circle
                    cx={reg.center.x}
                    cy={reg.center.y}
                    r={Math.max(reg.radius, 24)}
                    fill="none"
                    stroke={c}
                    strokeWidth={3}
                    vectorEffect="non-scaling-stroke"
                  />
                  <text
                    x={reg.center.x + Math.max(reg.radius, 24) * 0.72}
                    y={reg.center.y - Math.max(reg.radius, 24) * 0.72}
                    fontSize={dims.width / 18}
                    fontWeight={700}
                    fill={c}
                    stroke="#fff"
                    strokeWidth={dims.width / 160}
                    paintOrder="stroke"
                  >
                    {i + 1}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </figure>
  );
}

/**
 * One signal: name, value and whether it matched on the first line; the rule on its own full-width line below, so it
 * is never clipped in the narrow pair-info column (Phase 1.6 fix: the old 4th "Rule" column was cut off).
 */
function Signal({ name, value, hit, note }: { name: string; value: string; hit: boolean | SignalState; note: string }) {
  const st: SignalState = typeof hit === "boolean" ? (hit ? { state: "matched", text: "● matched" } : { state: "no", text: "○ no" }) : hit;
  const color = st.state === "matched" ? "#c62a2f" : st.state === "partly" ? "#b45309" : "#6b7280";
  return (
    <>
      <tr>
        <td style={{ padding: "6px 8px 0", fontWeight: 500, verticalAlign: "top" }}>{name}</td>
        <td style={{ padding: "6px 8px 0", fontVariantNumeric: "tabular-nums", verticalAlign: "top", overflowWrap: "anywhere" }}>{value}</td>
        <td style={{ padding: "6px 8px 0", verticalAlign: "top" }}>
          <span data-testid="signal-state" data-state={st.state} style={{ color, fontWeight: st.state === "no" ? 400 : 600, whiteSpace: st.state === "partly" ? "normal" : "nowrap" }}>{st.text}</span>
        </td>
      </tr>
      <tr style={{ borderBottom: "1px solid #f3f4f6" }}>
        <td colSpan={3} data-testid="signal-rule" style={{ padding: "2px 8px 7px", color: "#6b7280", fontSize: 12, lineHeight: 1.4, overflowWrap: "anywhere" }}>
          <span style={{ fontWeight: 600 }}>Rule:</span> {note}
        </td>
      </tr>
    </>
  );
}

export function SignalsTable({ r }: { r: CompareResult }) {
  const cfg = DEFAULT_CONFIG;
  const m = r.metrics;
  const st = signalStates(r);
  const clockText =
    m.clockA === undefined || m.clockB === undefined
      ? "not read"
      : `${m.clockA ?? "?"} vs ${m.clockB ?? "?"}`;
  return (
    <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 14 }}>
      <thead>
        <tr style={{ textAlign: "left", color: "#6b7280", fontSize: 12, borderBottom: "1px solid #e5e7eb" }}>
          <th style={{ padding: "4px 8px" }}>Signal</th>
          <th style={{ padding: "4px 8px" }}>Value</th>
          <th style={{ padding: "4px 8px" }}>Matched</th>
        </tr>
      </thead>
      <tbody>
        <Signal
          name="Hash distance"
          value={`${m.hashDistance} (pHash ${m.phashDistance}, dHash ${m.dhashDistance})`}
          hit={st.hash}
          note={`≤ ${cfg.hashSame} = near-identical image`}
        />
        <Signal
          name="Content inliers"
          value={`${m.contentInliers} of ${m.goodMatches} matches`}
          hit={st.content}
          note={`≥ ${cfg.contentMatch} (≥ ${cfg.hashContentInliers} if hash ≤ ${cfg.hashNear})`}
        />
        <Signal
          name="Strip spread"
          value={`${m.stripSpread} / 10 strips`}
          hit={st.spread}
          note={`≥ ${cfg.minStripSpread} needed`}
        />
        <Signal
          name="Status-bar clock"
          value={clockText}
          hit={r.flags.includes("content+clock")}
          note={
            r.vetoedFlags.length > 0
              ? "different clocks: feature match kept for review (Needs a look)"
              : r.needsClock
                ? "could decide this pair (clock not read)"
                : "tie-breaker / veto only"
          }
        />
      </tbody>
    </table>
  );
}

export default function ReviewClient() {
  const [pairId, setPairId] = useState(DEFAULT_PAIR_ID);
  const pair = useMemo(() => DEMO_PAIRS.find((p) => p.id === pairId) ?? DEMO_PAIRS[0]!, [pairId]);
  const [results, setResults] = useState<Record<string, CompareResult>>({});
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      try {
        // Selected pair first so the main view appears quickly, then the rest of the queue.
        const order = [pair, ...DEMO_PAIRS.filter((p) => p.id !== pair.id)];
        for (const p of order) {
          const r = await comparePair(p);
          setResults((prev) => ({ ...prev, [p.id]: r }));
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [pair]);

  const result = results[pair.id] ?? null;

  return (
    <main
      data-ready={result ? "true" : "false"}
      style={{ maxWidth: 1360, margin: "0 auto", padding: "20px 28px", color: "#111827", fontSize: 14 }}
    >
      <header style={{ display: "flex", alignItems: "baseline", gap: 16, marginBottom: 16, flexWrap: "wrap" }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>ProofDesk · Review</h1>
        <span style={{ color: "#6b7280" }}>Demo campaign · synthetic screenshots, fake submitters</span>
        <label style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center" }}>
          Pair
          <select
            value={pairId}
            onChange={(e) => setPairId(e.target.value)}
            style={{ padding: "4px 8px", fontSize: 14, borderRadius: 6, border: "1px solid #d1d5db" }}
          >
            {DEMO_PAIRS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.a.id} vs {p.b.id} — {p.label}
              </option>
            ))}
          </select>
        </label>
      </header>

      {error && <p style={{ color: "#c62a2f" }}>Engine error: {error}</p>}

      <section style={{ display: "flex", gap: 28, alignItems: "flex-start" }}>
        <div style={{ display: "flex", gap: 20 }}>
          <ImageWithOverlay sub={pair.a} label="Submission A" side="a" result={result} />
          <ImageWithOverlay sub={pair.b} label="Submission B" side="b" result={result} />
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          {!result ? (
            <p style={{ color: "#6b7280" }}>Running duplicate check in your browser…</p>
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 6 }}>
                <VerdictBadge verdict={result.verdict} />
                <span style={{ color: "#4b5563" }}>{result.verdict === "not-flagged" ? "" : "B vs A"}</span>
              </div>
              <p style={{ margin: "6px 0 14px", color: "#4b5563", fontSize: 13 }}>
                {verdictExplainer(result.verdict)} Both submissions are shown with their submit times; the engine does
                not tell who took the original screenshot.
              </p>

              <TechnicalDetails r={result} whatsDifferentShown={false} signals={<SignalsTable r={result} />} />

              <h2 style={{ fontSize: 15, margin: "16px 0 6px" }}>Matched areas</h2>
              {result.matches.regions.length === 0 ? (
                <p style={{ color: "#6b7280", margin: 0 }}>No matching areas.</p>
              ) : (
                <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px" }}>
                  {result.matches.regions.map((reg, i) => (
                    <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <span
                        style={{
                          width: 12,
                          height: 12,
                          borderRadius: 999,
                          border: `3px solid ${REGION_COLORS[i % REGION_COLORS.length]}`,
                        }}
                      />
                      Area {i + 1}: {reg.count} matches
                    </span>
                  ))}
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "#6b7280" }}>
                    <span style={{ width: 8, height: 8, borderRadius: 999, background: "#facc15" }} />
                    {result.matches.a.length} inlier points
                  </span>
                </div>
              )}
            </>
          )}

          <h2 style={{ fontSize: 15, margin: "22px 0 6px" }}>Review queue</h2>
          <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", color: "#6b7280", fontSize: 12, borderBottom: "1px solid #e5e7eb" }}>
                <th style={{ padding: "4px 6px" }}>Pair</th>
                <th style={{ padding: "4px 6px" }}>Submitters</th>
                <th style={{ padding: "4px 6px" }}>Verdict</th>
                <th style={{ padding: "4px 6px" }}>Hash</th>
                <th style={{ padding: "4px 6px" }}>Inliers</th>
                <th style={{ padding: "4px 6px" }}>Spread</th>
              </tr>
            </thead>
            <tbody>
              {DEMO_PAIRS.map((p) => {
                const r = results[p.id];
                const active = p.id === pair.id;
                return (
                  <tr
                    key={p.id}
                    onClick={() => setPairId(p.id)}
                    style={{ cursor: "pointer", background: active ? "#eef2ff" : undefined, borderBottom: "1px solid #f3f4f6" }}
                  >
                    <td style={{ padding: "5px 6px", whiteSpace: "nowrap" }}>
                      {p.a.id} · {p.b.id}
                    </td>
                    <td style={{ padding: "5px 6px" }}>
                      {p.a.handle}, {p.b.handle}
                    </td>
                    <td style={{ padding: "5px 6px" }}>
                      {r ? (
                        <span style={{ color: VERDICT_COLOR[r.verdict], fontWeight: 600 }}>{verdictLabel(r.verdict)}</span>
                      ) : (
                        <span style={{ color: "#9ca3af" }}>checking…</span>
                      )}
                    </td>
                    <td style={{ padding: "5px 6px" }}>{r?.metrics.hashDistance ?? ""}</td>
                    <td style={{ padding: "5px 6px" }}>{r?.metrics.contentInliers ?? ""}</td>
                    <td style={{ padding: "5px 6px" }}>{r ? `${r.metrics.stripSpread}/10` : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
