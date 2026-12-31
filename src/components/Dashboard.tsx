"use client";
/**
 * Review queue for one campaign (was src/app/c/[id]/page.tsx). Store-agnostic since Phase 2:
 *  - mode "local": IndexedDB in this browser (demo, local campaigns), batch upload available;
 *  - mode "cloud": the signed-in reviewer's campaign in the backend (CloudStore). Contributors upload through the
 *    campaign's link (/s/<id>); this browser runs the duplicate check of new proofs from the stored images.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import Nav from "@/components/Nav";
import { STATUS_LABEL, useImageUrl } from "@/components/hooks";
import type { Store } from "@/data/store";
import { QUEUE_FILTERS, checkStoredSubmission, isChecked, recheckSubmission, uncheckedInOrder, allowedActions, inQueueFilter, laterMatches, ownMatches, review, submissionNumbers, sortByStrongestMatch, submissionVerdict, submitProof, verdictWord, sameHandleFlagMatch, sameHandleLabel, type QueueFilter, type ReviewAction } from "@/data/logic";
import type { Campaign, Submission } from "@/data/types";
import { csvFileName, parseMappingCsv, planBatch, submissionsCsv, type BatchPlanItem } from "@/data/csv";
import { engineChecker, ensureDemo } from "@/lib/check";
import { ImageWithOverlay, SignalsTable, fmtTime } from "@/app/review/ReviewClient";
import { CopyLinkRow } from "@/components/CopyLink";
import { TechnicalDetails, VerdictBadge, VerdictIntro, WhatsDifferent } from "@/components/verdict";
import { RulesCheck, aiRulesEnabled } from "@/components/RulesCheck";
import { parseMustInclude } from "@/lib/rules-check";

const FILTER_LABEL: Record<QueueFilter, string> = {
  all: "All", "likely-copy": "Likely copy", "needs-a-look": "Needs a look", pending: "Pending", approved: "Approved", rejected: "Rejected", "redo-requested": "Redo requested",
  "same-post": "Same post, different screenshot",
};
/** Redo fix: "Same handle as #N" when the proof is flagged against an earlier proof from the same handle (e.g. a new proof after a redo request). */
function SameHandle({ s, all, num, small }: { s: Submission; all: Submission[]; num: Map<string, number>; small?: boolean }) {
  const m = sameHandleFlagMatch(s, all);
  if (!m) return null;
  return <span className="pill" data-testid="same-handle" title="An earlier proof from the same X handle was flagged as a possible copy of this one: often the contributor's own earlier proof (for example before a redo request)." style={{ background: "#e0f2fe", color: "#075985", ...(small ? { fontSize: 11, marginLeft: 4 } : {}) }}>{sameHandleLabel(num.get(m.other.id))}</span>;
}

/** Phase 1.6: submissions whose strongest match is "Same post, different screenshot" (not flagged, never hidden). */
const isSamePost = (s: Submission) => submissionVerdict(s) === "same-post";

const StoreContext = createContext<Store | null>(null);
const useStore = () => {
  const st = useContext(StoreContext);
  if (!st) throw new Error("Dashboard store missing");
  return st;
};

function Side({ s, label, side, result, mode }: { s: Submission; label: string; side: "a" | "b"; result: Parameters<typeof ImageWithOverlay>[0]["result"]; mode: "matches" | "diff" }) {
  const src = useImageUrl(s, useStore());
  return <ImageWithOverlay sub={{ id: s.id, src, name: s.name, handle: s.handle, submittedAt: s.submittedAt }} label={label} side={side} result={result} width={250} mode={mode} />;
}

function Detail({ s, all, num, onChange, onSelect, campaign, mode: storeMode }: { s: Submission; all: Submission[]; num: Map<string, number>; onChange: () => void; onSelect: (id: string) => void; campaign: Campaign; mode: "local" | "cloud" }) {
  const ms = useMemo(() => ownMatches(s, all), [s, all]);
  const later = useMemo(() => laterMatches(s, all), [s, all]);
  const [k, setK] = useState(0);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [view, setView] = useState<"diff" | "matches">("diff");
  const store = useStore();
  const src = useImageUrl(s, store);
  useEffect(() => { setK(0); setReason(""); setError(""); }, [s.id]);
  const m = ms[Math.min(k, ms.length - 1)];
  const mode = view === "diff" && m?.ref.result.difference ? "diff" : "matches";
  const act = async (a: ReviewAction) => {
    try { await review(store, s.id, a, reason); setError(""); setReason(""); onChange(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const acts = allowedActions(s);
  const n = (x: Submission) => num.get(x.id);
  const [rechecking, setRechecking] = useState(false);
  const canRecheck = isChecked(s) && s.source !== "demo";
  const recheck = async () => {
    setRechecking(true);
    try { await recheckSubmission(store, s.id, engineChecker(store)); setError(""); onChange(); }
    catch (e) { setError(`Check failed: ${e instanceof Error ? e.message : String(e)}`); }
    finally { setRechecking(false); }
  };
  return (
    <div data-testid="detail">
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
        <h2 style={{ margin: 0, fontSize: 19 }}><span className="muted" style={{ fontWeight: 400 }}>#{n(s)}</span> {s.name} <span className="muted" style={{ fontWeight: 400 }}>{s.handle}</span></h2>
        {s.status === "flagged" && m ? <VerdictBadge verdict={m.verdict} otherNumber={n(m.other)} /> : <span className={`pill st-${s.status}`}>{STATUS_LABEL[s.status]}</span>}
        {!isChecked(s) && <span className="pill" data-testid="not-checked" style={{ background: "#f1f5f9", color: "#475569" }}>Not checked yet</span>}
        {s.status !== "flagged" && m && <VerdictBadge verdict={m.verdict} otherNumber={n(m.other)} small />}
        <SameHandle s={s} all={all} num={num} />
        <a href={s.proofUrl} style={{ fontSize: 13 }} target="_blank" rel="noreferrer">proof link</a>
        {s.redoCount > 0 && <span className="muted" style={{ fontSize: 13 }}>redo used</span>}
      </div>
      {s.reason && <p style={{ margin: "0 0 12px" }}><strong>Reason given:</strong> {s.reason}</p>}
      {m ? (
        <>
          {ms.length > 1 && (
            <p style={{ margin: "0 0 10px" }}>
              Matches {ms.length} earlier submissions:{" "}
              {ms.map((x, i) => (
                <button key={x.other.id} className="btn" style={{ padding: "2px 10px", marginRight: 6, background: i === k ? "#eef2ff" : undefined }} onClick={() => setK(i)}>
                  #{n(x.other)} {x.other.handle} · {verdictWord(x.verdict)}
                </button>
              ))}
            </p>
          )}
          <div className="pair-layout">
            <div>
              <div className="seg" role="tablist" aria-label="Overlay">
                <button role="tab" aria-selected={mode === "diff"} className={mode === "diff" ? "on" : ""} disabled={!m.ref.result.difference} onClick={() => setView("diff")} data-testid="view-diff">What&apos;s different</button>
                <button role="tab" aria-selected={mode === "matches"} className={mode === "matches" ? "on" : ""} onClick={() => setView("matches")} data-testid="view-matches">Matching features</button>
              </div>
              <div className="pair-images">
                {/* Left = the earlier submission this one matched; right = this (later) submission. Neither is assumed to be the owner. */}
                <Side s={m.other} label={`#${n(m.other)} · submitted earlier`} side="a" result={m.ref.result} mode={mode} />
                <Side s={s} label={`#${n(s)} · this submission`} side="b" result={m.ref.result} mode={mode} />
              </div>
            </div>
            <div className="pair-info">
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <VerdictBadge verdict={m.verdict} otherNumber={n(m.other)} />
                <span className="muted">vs #{n(m.other)} {m.other.handle}</span>
              </div>
              <VerdictIntro r={{ ...m.ref.result, verdict: m.verdict }} extra="Submit order does not tell who took the original screenshot: check both contributors and their proof links." />
              <h3 style={{ fontSize: 14, margin: "12px 0 6px" }}>What&apos;s different</h3>
              <WhatsDifferent r={m.ref.result} />
              <TechnicalDetails r={m.ref.result} whatsDifferentShown signals={<SignalsTable r={m.ref.result} />} />
            </div>
          </div>
        </>
      ) : (
        <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {src && <img src={src} alt="" style={{ width: 300, maxWidth: "100%", border: "1px solid #e5e7eb", borderRadius: 6 }} />}
          <p className="muted">{isChecked(s) ? "No match with earlier submissions." : "Not checked yet: the duplicate check has not run on this proof."} Submitted {fmtTime(s.submittedAt)}.</p>
        </div>
      )}
      {later.length > 0 && (
        <p className="muted" style={{ fontSize: 13, marginTop: 14 }} data-testid="later-matches">
          Later submissions that match this one (a match flags only the later submission, never this one):{" "}
          {later.map((x) => (
            <button key={x.other.id} className="btn" style={{ padding: "1px 8px", marginRight: 6, fontSize: 12 }} onClick={() => onSelect(x.other.id)}>
              #{n(x.other)} {x.other.handle} · {verdictWord(x.verdict)}
            </button>
          ))}
        </p>
      )}
      {aiRulesEnabled() && <RulesCheck s={s} campaign={campaign} mode={storeMode} />}
      <div className="card" style={{ marginTop: 20, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required to reject, shown to the contributor)" className="reason" style={{ padding: "9px 12px", font: "inherit", border: "1px solid #d1d5db", borderRadius: 8 }} />
        <button className="btn primary" disabled={!acts.includes("approve")} onClick={() => act("approve")}>Approve</button>
        <button className="btn" disabled={!acts.includes("reject")} onClick={() => act("reject")}>Reject</button>
        <button className="btn" disabled={!acts.includes("redo")} onClick={() => act("redo")}>Ask for redo</button>
        {canRecheck && (
          <button className="btn" data-testid="recheck" disabled={rechecking} onClick={recheck}
            title="Checks this proof again against the earlier submissions with the current duplicate check. Other proofs keep their result.">
            {rechecking ? "Checking…" : "Run check again"}
          </button>
        )}
        {error && <span className="error" style={{ width: "100%" }}>{error}</span>}
      </div>
    </div>
  );
}

/** Queue status cell: the verdict badge while flagged (or pending with a "same post" match), otherwise the decision. */
function QueueStatus({ s, all, num }: { s: Submission; all: Submission[]; num: Map<string, number> }) {
  if (s.status === "pending" && isSamePost(s)) {
    const top = ownMatches(s, all)[0];
    if (top) return <VerdictBadge verdict="same-post" otherNumber={num.get(top.other.id)} small />;
  }
  if (s.status === "pending" && !isChecked(s)) return <span className="pill" data-testid="not-checked" style={{ background: "#f1f5f9", color: "#475569" }}>Not checked yet</span>;
  if (s.status !== "flagged") return <span className={`pill st-${s.status}`}>{STATUS_LABEL[s.status]}</span>;
  const top = ownMatches(s, all)[0];
  return top ? <><VerdictBadge verdict={top.verdict} otherNumber={num.get(top.other.id)} small /><SameHandle s={s} all={all} num={num} small /></> : <span className={`pill st-${s.status}`}>{STATUS_LABEL[s.status]}</span>;
}

function downloadCsv(c: Campaign, subs: Submission[]) {
  const blob = new Blob([submissionsCsv(subs)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = csvFileName(c.name);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Batch upload: screenshots + optional CSV (filename,name,handle,proof_link), preview, then import. */
function BatchPanel({ busy, onImport, onClose }: { busy: boolean; onImport: (files: File[], plan: BatchPlanItem[]) => void; onClose: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [csvName, setCsvName] = useState("");
  const [mapping, setMapping] = useState<ReturnType<typeof parseMappingCsv> | null>(null);
  const plan = useMemo(() => planBatch(files.map((f) => f.name), mapping?.entries ?? null), [files, mapping]);
  const unmatched = plan.items.filter((x) => !x.fromCsv);
  const cell = { padding: "4px 8px", borderBottom: "1px solid #f3f4f6", maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } as const;
  return (
    <div className="card" style={{ marginBottom: 20 }} data-testid="batch-panel">
      <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
        <strong>Batch upload</strong>
        <label className="btn" style={{ fontSize: 13, padding: "6px 12px" }}>
          Choose screenshots{files.length ? ` (${files.length})` : ""}
          <input type="file" multiple accept="image/*" style={{ display: "none" }} onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
        </label>
        <label className="btn" style={{ fontSize: 13, padding: "6px 12px" }}>
          {csvName ? `CSV: ${csvName}` : "Optional: contributor CSV"}
          <input type="file" accept=".csv,text/csv" style={{ display: "none" }} onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setCsvName(f.name);
            setMapping(parseMappingCsv(await f.text()));
          }} />
        </label>
        {csvName && <button className="btn" style={{ fontSize: 13, padding: "6px 12px" }} onClick={() => { setCsvName(""); setMapping(null); }}>Remove CSV</button>}
        <span style={{ flex: 1 }} />
        <button className="btn primary" style={{ fontSize: 13, padding: "6px 14px" }} disabled={!files.length || busy} onClick={() => onImport(files, plan.items)}>
          Import {files.length || ""} screenshot{files.length === 1 ? "" : "s"}
        </button>
        <button className="btn" style={{ fontSize: 13, padding: "6px 12px" }} onClick={onClose} disabled={busy}>Close</button>
      </div>
      <p className="muted" style={{ fontSize: 12, margin: "8px 0 0" }}>
        CSV columns: filename, name, handle (or x_handle), proof_link. Files not in the CSV get their handle from the file name (&quot;@handle_anything.jpg&quot;).
      </p>
      {mapping?.warnings.map((w) => <p key={w} className="error" style={{ fontSize: 13, margin: "6px 0 0" }}>{w}</p>)}
      {files.length > 0 && (
        <div style={{ marginTop: 12, maxHeight: 220, overflow: "auto", border: "1px solid var(--line)", borderRadius: 8 }}>
          <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 13 }}>
            <thead><tr>{["File", "Name", "X handle", "Proof link", "From"].map((h) => <th key={h} style={{ ...cell, textAlign: "left", color: "var(--muted)", fontSize: 12 }}>{h}</th>)}</tr></thead>
            <tbody>
              {plan.items.map((x) => (
                <tr key={x.fileName} style={{ background: mapping && !x.fromCsv ? "#fffbeb" : undefined }}>
                  <td style={cell}>{x.fileName}</td><td style={cell}>{x.name}</td><td style={cell}>{x.handle}</td><td style={cell}>{x.proofUrl}</td>
                  <td style={cell} className="muted">{x.fromCsv ? "CSV" : "file name"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {mapping && files.length > 0 && (
        <p style={{ fontSize: 13, margin: "8px 0 0" }}>
          {plan.items.length - unmatched.length} of {plan.items.length} files matched the CSV.
          {unmatched.length > 0 && <> Not in the CSV: {unmatched.map((x) => x.fileName).join(", ")}.</>}
          {plan.unusedRows.length > 0 && <span className="muted"> CSV rows without an uploaded file: {plan.unusedRows.join(", ")}.</span>}
        </p>
      )}
    </div>
  );
}

/**
 * Phase 5: read the campaign and its submissions (newest first) and return them together, so the queue is never shown
 * with a campaign but without its submissions ("All (0)", "No submissions yet" while they are still loading).
 */
export async function loadQueue(store: Pick<Store, "getCampaign" | "listSubmissions">, id: string): Promise<{ campaign: Campaign | null; list: Submission[] }> {
  const [campaign, list] = await Promise.all([store.getCampaign(id), store.listSubmissions(id)]);
  return { campaign: campaign ?? null, list: [...list].sort((a, b) => b.submittedAt.localeCompare(a.submittedAt)) };
}

/** The queue's empty row: "Loading…" until the submissions are in, then "No submissions yet". */
export function EmptyQueueRow({ loaded }: { loaded: boolean }) {
  return <tr><td colSpan={3} className="muted">{loaded ? "No submissions yet. Share the submission link." : "Loading…"}</td></tr>;
}

export default function Dashboard({ id, store, mode }: { id: string; store: Store; mode: "local" | "cloud" }) {
  const [c, setC] = useState<Campaign | null | undefined>(undefined);
  const [subs, setSubs] = useState<Submission[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [filter, setFilter] = useState<QueueFilter>("all");
  const [batch, setBatch] = useState("");
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [origin, setOrigin] = useState("");
  const [sameOpen, setSameOpen] = useState(false);
  const [checking, setChecking] = useState("");
  const [loadError, setLoadError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => {
    if (mode === "local" && id === "demo") await ensureDemo(store);
    // Phase 5: the campaign and its submissions are shown together, so the page says "Loading…" until both are in
    // (it used to show the campaign with "All (0)" and "No submissions yet" while the submissions were loading).
    const { campaign, list } = await loadQueue(store, id);
    setSubs(list);
    setLoaded(true);
    setC(campaign);
    const sel0 = new URLSearchParams(window.location.search).get("sel");
    setSel((cur) => cur ?? (sel0 && list.some((x) => x.id === sel0) ? sel0 : null) ?? list.find((x) => x.status === "flagged")?.id ?? list[0]?.id ?? null);
  }, [id, store, mode]);
  useEffect(() => { setOrigin(window.location.origin); load().catch((e) => { setLoadError(e instanceof Error ? e.message : String(e)); setC(null); }); }, [load]);
  // Phase 2 (cloud): duplicate check of newly uploaded proofs, in this browser, from the stored images, oldest first
  const running = useRef(false);
  const halted = useRef(false); // after an error: no automatic retry until the page is reloaded
  useEffect(() => {
    if (mode !== "cloud" || running.current || halted.current) return;
    const todo = uncheckedInOrder(subs);
    if (!todo.length) return;
    running.current = true;
    (async () => {
      try {
        let all = subs;
        for (let i = 0; i < todo.length; i++) {
          setChecking(`Checking new proof ${i + 1} of ${todo.length} for duplicates (in this browser)…`);
          const done = await checkStoredSubmission(store, todo[i]!, all, engineChecker(store));
          all = all.map((x) => (x.id === done.id ? done : x));
        }
        setChecking("");
      } catch (e) {
        halted.current = true;
        setChecking(`Duplicate check stopped: ${e instanceof Error ? e.message : String(e)}. Reload the page to try again.`);
      } finally {
        await load().catch(() => undefined);
        running.current = false;
      }
    })();
  }, [subs, mode, store]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(() => Object.fromEntries(QUEUE_FILTERS.map((f) => [f, subs.filter((s) => inQueueFilter(s, f)).length])), [subs]);
  const num = useMemo(() => submissionNumbers(subs), [subs]);
  const filtered = subs.filter((s) => inQueueFilter(s, filter));
  // Phase 1.6 fallback: "Needs a look" is sorted by strongest match (closest pairs first); other filters newest first
  const shown = filter === "needs-a-look" ? sortByStrongestMatch(filtered, subs) : filtered;
  // Phase 1.6: outside their own filter, "same post" submissions sit in a collapsed group at the end of the list (count always shown)
  const grouped = filter !== "same-post";
  const mainRows = grouped ? shown.filter((s) => !isSamePost(s)) : shown;
  const sameRows = grouped ? shown.filter(isSamePost) : [];
  const current = subs.find((s) => s.id === sel);
  const row = (s: Submission) => (
    <tr key={s.id} className={s.id === sel ? "sel" : ""} onClick={() => setSel(s.id)}>
      <td><div style={{ fontWeight: 600 }}><span className="muted" style={{ fontWeight: 400 }}>#{num.get(s.id)}</span> {s.name || s.handle}</div><div className="muted" style={{ fontSize: 12 }}>{s.handle}</div></td>
      <td className="muted" style={{ fontSize: 12, whiteSpace: "nowrap" }}>{new Date(s.submittedAt).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })}</td>
      <td><QueueStatus s={s} all={subs} num={num} /></td>
    </tr>
  );
  if (c === undefined) return <><Nav /><main className="wrap muted">Loading…</main></>;
  if (!c) return <><Nav /><main className="wrap">{loadError ? `Could not load the campaign: ${loadError}` : mode === "cloud" ? "Campaign not found (or it belongs to another reviewer)." : "Campaign not found in this browser."}</main></>;
  const submitPath = mode === "cloud" ? `/s/${c.id}` : `/c/${c.id}/submit`;

  const onBatch = async (files: File[], plan: BatchPlanItem[]) => {
    setBatchBusy(true);
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i]!;
        const p = plan[i]!;
        setBatch(`Checking ${i + 1} of ${files.length}: ${f.name}`);
        await submitProof(store, id, { name: p.name, handle: p.handle, proofUrl: p.proofUrl, image: f, source: "batch" }, engineChecker(store));
        await load();
      }
      setBatch(`Done: ${files.length} screenshots checked`);
      setBatchOpen(false);
    } catch (e) {
      setBatch(`Batch upload stopped: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBatchBusy(false);
    }
  };

  return (
    <StoreContext.Provider value={store}>
      <Nav />
      <main className="wrap" data-ready={loaded && subs.length ? "true" : "false"} data-loaded={loaded ? "true" : "false"}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 24, flexWrap: "wrap", marginBottom: 20 }}>
          <div style={{ flex: "1 1 300px", minWidth: 0 }}>
            <h1 style={{ margin: "0 0 4px", fontSize: 26 }}>{c.name}</h1>
            <p className="muted" style={{ margin: 0 }}>{c.demo ? "Demo campaign · synthetic screenshots, fake submitters · " : ""}{mode === "cloud" ? "Cloud campaign (only you can see it) · " : ""}Ends {c.endsAt}</p>
            {aiRulesEnabled() && mode === "cloud" && (
              <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }} data-testid="must-include-line">
                Must include: {c.mustInclude?.length ? c.mustInclude.join(" ") : "nothing set"}{" "}
                <button className="linkish" style={{ background: "none", border: 0, padding: 0, font: "inherit", color: "var(--accent)", cursor: "pointer" }} onClick={async () => {
                  const t = window.prompt("Must include (@handles and #hashtags, separated by spaces):", (c.mustInclude ?? []).join(" "));
                  if (t === null) return;
                  const m = parseMustInclude(t);
                  if (!m.ok) { window.alert(m.error); return; }
                  try { await store.putCampaign({ ...c, mustInclude: m.items }); await load(); } catch (e) { window.alert(e instanceof Error ? e.message : String(e)); }
                }}>Edit</button>
              </p>
            )}
          </div>
          <div style={{ fontSize: 13, flex: "1 1 320px", minWidth: 0, maxWidth: "100%" }}>
            <div className="muted" style={{ marginBottom: 4 }}>Submission link for contributors</div>
            <CopyLinkRow url={`${origin}${submitPath}`} href={submitPath} />
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            {mode === "local" && <button className="btn" style={{ fontSize: 13 }} onClick={() => setBatchOpen((o) => !o)}>Batch upload</button>}
            <button className="btn" style={{ fontSize: 13 }} disabled={!subs.length} onClick={() => downloadCsv(c, subs)}>Download CSV</button>
          </div>
        </div>
        {batchOpen && <BatchPanel busy={batchBusy} onImport={onBatch} onClose={() => setBatchOpen(false)} />}
        {batch && <p className="muted">{batch}</p>}
        {checking && <p className="muted" data-testid="cloud-checking">{checking}</p>}
        <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
          {!loaded ? <span className="muted" data-testid="queue-loading">Loading…</span> : QUEUE_FILTERS.filter((f) => f !== "same-post").map((f) => (
            <button key={f} className="btn" style={{ padding: "5px 12px", fontSize: 13, background: filter === f ? "var(--accent-soft)" : undefined, borderColor: filter === f ? "var(--accent)" : undefined }} onClick={() => setFilter(f)}>
              {FILTER_LABEL[f]} ({counts[f]}){f === "needs-a-look" && filter === f ? " · strongest match first" : ""}
            </button>
          ))}
          {(counts["same-post"] ?? 0) > 0 && <><span aria-hidden style={{ borderLeft: "1px solid var(--line)", margin: "0 4px" }} />
          <button className="btn" data-testid="filter-same-post" title="Not flagged: the first check matched these, the difference check found clear differences. Shown so you can check."
            style={{ padding: "5px 12px", fontSize: 13, color: "#334155", borderStyle: "dashed", background: filter === "same-post" ? "#f1f5f9" : undefined, borderColor: filter === "same-post" ? "#475569" : undefined }}
            onClick={() => { setFilter("same-post"); setSameOpen(true); }}>
            {FILTER_LABEL["same-post"]} ({counts["same-post"]}) · not flagged
          </button></>}
        </div>
        <div className="dash-grid">
          <div className="queue">
            <table className="q">
              <thead><tr><th>Contributor</th><th>Submitted</th><th>Status</th></tr></thead>
              <tbody>
                {mainRows.map(row)}
                {sameRows.length > 0 && (
                  <tr className="group" data-testid="same-post-group">
                    <td colSpan={3} style={{ background: "#f8fafc" }}>
                      <button className="linkish" aria-expanded={sameOpen} onClick={() => setSameOpen((o) => !o)} style={{ background: "none", border: 0, padding: 0, font: "inherit", fontSize: 13, color: "#334155", cursor: "pointer", fontWeight: 600 }}>
                        {sameOpen ? "▾" : "▸"} Same post, different screenshot ({sameRows.length}) <span className="muted" style={{ fontWeight: 400 }}>· not flagged, click to {sameOpen ? "collapse" : "show"}</span>
                      </button>
                    </td>
                  </tr>
                )}
                {sameOpen && sameRows.map(row)}
                {shown.length === 0 && <EmptyQueueRow loaded={loaded} />}
              </tbody>
            </table>
          </div>
          <div style={{ minWidth: 0 }}>{current ? <Detail s={current} all={subs} num={num} onChange={load} onSelect={setSel} campaign={c} mode={mode} /> : <p className="muted">Select a submission.</p>}</div>
        </div>
      </main>
    </StoreContext.Provider>
  );
}
