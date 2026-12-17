"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import Nav from "@/components/Nav";
import { STATUS_LABEL, useImageUrl } from "@/components/hooks";
import { browserStore } from "@/data/idb";
import { allowedActions, matchesFor, review, submitProof, type ReviewAction } from "@/data/logic";
import type { Campaign, Submission } from "@/data/types";
import { engineChecker, ensureDemo } from "@/lib/check";
import { ImageWithOverlay, OutcomeBadge, SignalsTable, fmtTime } from "../../review/ReviewClient";

const FILTERS = ["all", "flagged", "pending", "approved", "rejected", "redo-requested"] as const;

function Side({ s, label, side, result }: { s: Submission; label: string; side: "a" | "b"; result: Parameters<typeof ImageWithOverlay>[0]["result"] }) {
  const src = useImageUrl(s);
  return <ImageWithOverlay sub={{ id: s.id, src, name: s.name, handle: s.handle, submittedAt: s.submittedAt }} label={label} side={side} result={result} width={250} />;
}

function Detail({ s, all, onChange }: { s: Submission; all: Submission[]; onChange: () => void }) {
  const ms = useMemo(() => matchesFor(s, all), [s, all]);
  const [k, setK] = useState(0);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const src = useImageUrl(s);
  useEffect(() => { setK(0); setReason(""); setError(""); }, [s.id]);
  const m = ms[Math.min(k, ms.length - 1)];
  const act = async (a: ReviewAction) => {
    try { await review(browserStore(), s.id, a, reason); setError(""); setReason(""); onChange(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const acts = allowedActions(s);
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
        <h2 style={{ margin: 0, fontSize: 19 }}>{s.name} <span className="muted" style={{ fontWeight: 400 }}>{s.handle}</span></h2>
        <span className={`pill st-${s.status}`}>{STATUS_LABEL[s.status]}</span>
        <a href={s.proofUrl} style={{ fontSize: 13 }} target="_blank" rel="noreferrer">proof link</a>
        {s.redoCount > 0 && <span className="muted" style={{ fontSize: 13 }}>redo used</span>}
      </div>
      {s.reason && <p style={{ margin: "0 0 12px" }}><strong>Reason given:</strong> {s.reason}</p>}
      {m ? (
        <>
          {ms.length > 1 && (
            <p style={{ margin: "0 0 10px" }}>
              Matches {ms.length} other submissions:{" "}
              {ms.map((x, i) => <button key={x.other.id} className="btn" style={{ padding: "2px 10px", marginRight: 6, background: i === k ? "#eef2ff" : undefined }} onClick={() => setK(i)}>{x.other.handle}</button>)}
            </p>
          )}
          <div style={{ display: "flex", gap: 28, alignItems: "flex-start" }}>
            <div style={{ display: "flex", gap: 16 }}>
              {/* A is the earlier submission of the compared pair; neither side is assumed to be the owner. */}
              <Side s={m.sIsA ? s : m.other} label={`Submitted earlier${m.sIsA ? " (this submission)" : ""}`} side="a" result={m.ref.result} />
              <Side s={m.sIsA ? m.other : s} label={`Submitted later${m.sIsA ? "" : " (this submission)"}`} side="b" result={m.ref.result} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}><OutcomeBadge outcome={m.ref.result.outcome} /><span className="muted">Flagged for review</span></div>
              <p className="muted" style={{ fontSize: 13, lineHeight: 1.5 }}>
                These two proofs match. Submit order does not tell who took the original screenshot: check both contributors and their proof links before deciding.
              </p>
              <h3 style={{ fontSize: 14, margin: "12px 0 6px" }}>Why</h3>
              <ul style={{ margin: 0, paddingLeft: 20, lineHeight: 1.5 }}>
                {m.ref.result.reasons.map((r, i) => <li key={i} style={{ fontWeight: r.flagged ? 600 : 400, color: r.flagged ? undefined : "#6b7280" }}>{r.text}</li>)}
              </ul>
              <h3 style={{ fontSize: 14, margin: "14px 0 6px" }}>Signals</h3>
              <SignalsTable r={m.ref.result} />
            </div>
          </div>
        </>
      ) : (
        <div style={{ display: "flex", gap: 24 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {src && <img src={src} alt="" style={{ width: 300, border: "1px solid #e5e7eb", borderRadius: 6 }} />}
          <p className="muted">No match with other submissions. Submitted {fmtTime(s.submittedAt)}.</p>
        </div>
      )}
      <div className="card" style={{ marginTop: 20, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required to reject, shown to the contributor)" style={{ flex: 1, minWidth: 280, padding: "9px 12px", font: "inherit", border: "1px solid #d1d5db", borderRadius: 8 }} />
        <button className="btn primary" disabled={!acts.includes("approve")} onClick={() => act("approve")}>Approve</button>
        <button className="btn" disabled={!acts.includes("reject")} onClick={() => act("reject")}>Reject</button>
        <button className="btn" disabled={!acts.includes("redo")} onClick={() => act("redo")}>Ask for redo</button>
        {error && <span className="error" style={{ width: "100%" }}>{error}</span>}
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { id } = useParams<{ id: string }>();
  const [c, setC] = useState<Campaign | null | undefined>(undefined);
  const [subs, setSubs] = useState<Submission[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const [batch, setBatch] = useState("");
  const [origin, setOrigin] = useState("");
  const load = useCallback(async () => {
    const store = browserStore();
    if (id === "demo") await ensureDemo(store);
    setC((await store.getCampaign(id)) ?? null);
    const list = (await store.listSubmissions(id)).sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
    setSubs(list);
    setSel((cur) => cur ?? list.find((x) => x.status === "flagged")?.id ?? list[0]?.id ?? null);
  }, [id]);
  useEffect(() => { setOrigin(window.location.origin); load(); }, [load]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f, f === "all" ? subs.length : subs.filter((s) => s.status === f).length])), [subs]);
  const shown = subs.filter((s) => filter === "all" || s.status === filter);
  const current = subs.find((s) => s.id === sel);
  if (c === undefined) return <><Nav /><main className="wrap muted">Loading…</main></>;
  if (!c) return <><Nav /><main className="wrap">Campaign not found in this browser.</main></>;

  const onBatch = async (files: FileList | null) => {
    if (!files?.length) return;
    const store = browserStore();
    let i = 0;
    for (const f of Array.from(files)) {
      setBatch(`Checking ${++i} of ${files.length}: ${f.name}`);
      // Optional handle from the file name: "@handle_anything.jpg" or "handle.jpg"
      const handle = f.name.replace(/\.[^.]+$/, "").split(/[\s_-]+/)[0] ?? "";
      await submitProof(store, id, { name: handle, handle, proofUrl: "", image: f, source: "batch" }, engineChecker(store));
      await load();
    }
    setBatch(`Done: ${files.length} screenshots checked`);
  };

  return (
    <>
      <Nav />
      <main className="wrap" data-ready={subs.length ? "true" : "false"}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 24, flexWrap: "wrap", marginBottom: 20 }}>
          <div style={{ flex: 1, minWidth: 320 }}>
            <h1 style={{ margin: "0 0 4px", fontSize: 26 }}>{c.name}</h1>
            <p className="muted" style={{ margin: 0 }}>{c.demo ? "Demo campaign · synthetic screenshots, fake submitters · " : ""}Ends {c.endsAt}</p>
          </div>
          <div style={{ fontSize: 13 }}>
            <div className="muted" style={{ marginBottom: 4 }}>Submission link for contributors</div>
            <code className="link">{origin}/c/{c.id}/submit</code> <Link href={`/c/${c.id}/submit`} className="btn" style={{ padding: "5px 12px", marginLeft: 6 }}>Open</Link>
          </div>
          <label className="btn" style={{ fontSize: 13 }}>
            Batch upload screenshots
            <input type="file" multiple accept="image/*" style={{ display: "none" }} onChange={(e) => onBatch(e.target.files)} />
          </label>
        </div>
        {batch && <p className="muted">{batch}</p>}
        <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
          {FILTERS.map((f) => (
            <button key={f} className="btn" style={{ padding: "5px 12px", fontSize: 13, background: filter === f ? "var(--accent-soft)" : undefined, borderColor: filter === f ? "var(--accent)" : undefined }} onClick={() => setFilter(f)}>
              {f === "all" ? "All" : STATUS_LABEL[f]} ({counts[f]})
            </button>
          ))}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "300px 1fr", gap: 28, alignItems: "start" }}>
          <div style={{ maxHeight: "calc(100vh - 220px)", overflow: "auto", border: "1px solid var(--line)", borderRadius: 10 }}>
            <table className="q">
              <thead><tr><th>Contributor</th><th>Submitted</th><th>Status</th></tr></thead>
              <tbody>
                {shown.map((s) => (
                  <tr key={s.id} className={s.id === sel ? "sel" : ""} onClick={() => setSel(s.id)}>
                    <td><div style={{ fontWeight: 600 }}>{s.name || s.handle}</div><div className="muted" style={{ fontSize: 12 }}>{s.handle}</div></td>
                    <td className="muted" style={{ fontSize: 12, whiteSpace: "nowrap" }}>{new Date(s.submittedAt).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })}</td>
                    <td><span className={`pill st-${s.status}`}>{STATUS_LABEL[s.status]}</span></td>
                  </tr>
                ))}
                {shown.length === 0 && <tr><td colSpan={3} className="muted">No submissions yet. Share the submission link.</td></tr>}
              </tbody>
            </table>
          </div>
          <div>{current ? <Detail s={current} all={subs} onChange={load} /> : <p className="muted">Select a submission.</p>}</div>
        </div>
      </main>
    </>
  );
}
