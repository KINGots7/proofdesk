"use client";
/**
 * "Try to fool it": take a SYNTHETIC proof from the demo campaign, edit it in the browser (crop, resize, recompress,
 * border, status-bar clock) and check it against the 100 demo proofs with the real engine (opencv.js + hashes + lazy
 * clock OCR, exactly as for a new submission). The result is shown as it comes out, including when it is not caught.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadImageFromBlob } from "@/engine/browser";
import { fingerprint, init, type CompareResult, type Fingerprint, type ImageDataLike } from "@/engine/index";
import { unpackFingerprints } from "@/data/fingerprint-pack";
import { VERDICT_RANK, submissionNumbers, verdictLabel } from "@/data/logic";
import type { Submission } from "@/data/types";
import { EvidenceList, VerdictBadge, WhatsDifferent, verdictExplainer } from "@/components/verdict";
import { compareTwoStage } from "@/lib/ocr";
import { NO_EDITS, PRESETS, applyEdits, describeEdits, withPreset, type Edits } from "@/lib/edits";
import { ImageWithOverlay, SignalsTable } from "../../review/ReviewClient";

/** Originals from the synthetic demo set: the first proof of each phone model / theme in eval/demoset/labels.json. */
const SAMPLES = ["d002", "d006", "d003", "d004", "d001", "d017"];
const RANK = VERDICT_RANK;

let demoP: Promise<{ subs: Submission[]; fps: Record<string, Fingerprint> }> | null = null;
function demo() {
  demoP ??= (async () => {
    const [d, buf] = await Promise.all([
      fetch("/demo/demo.json").then((r) => r.json() as Promise<{ submissions: Submission[] }>),
      fetch("/demo/fingerprints.bin").then((r) => {
        if (!r.ok) throw new Error(`Could not load the demo fingerprints (${r.status})`);
        return r.arrayBuffer();
      }),
    ]);
    return { subs: d.submissions, fps: unpackFingerprints(buf) };
  })().catch((e) => { demoP = null; throw e; });
  return demoP;
}
const imgCache = new Map<string, Promise<ImageDataLike>>();
function demoImage(s: Submission): Promise<ImageDataLike> {
  let p = imgCache.get(s.id);
  if (!p) { p = fetch(s.imageSrc!).then((r) => r.blob()).then(loadImageFromBlob); imgCache.set(s.id, p); }
  return p;
}

interface Hit { sub: Submission; r: CompareResult }
interface Outcome { best: Hit; flagged: Hit[]; ms: number; edits: Edits; source: Submission; url: string }

function Slider({ label, value, min, max, step = 1, unit = "%", onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label style={{ display: "grid", gridTemplateColumns: "minmax(0, 120px) minmax(0, 1fr) 46px", alignItems: "center", gap: 8, fontSize: 13, margin: "6px 0" }}>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ width: "100%", minWidth: 0 }} />
      <span style={{ fontVariantNumeric: "tabular-nums", textAlign: "right" }}>{value}{unit}</span>
    </label>
  );
}

export default function FoolClient() {
  const [subs, setSubs] = useState<Submission[]>([]);
  const [loadErr, setLoadErr] = useState("");
  const [sampleId, setSampleId] = useState(SAMPLES[0]!);
  const [edits, setEdits] = useState<Edits>(NO_EDITS);
  const [preview, setPreview] = useState<{ url: string; blob: Blob; w: number; h: number } | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [out, setOut] = useState<Outcome | null>(null);
  const [view, setView] = useState<"diff" | "matches">("diff");
  const imgEl = useRef<HTMLImageElement | null>(null);
  const urls = useRef<string[]>([]);
  useEffect(() => () => { for (const u of urls.current) URL.revokeObjectURL(u); }, []);

  useEffect(() => { demo().then((d) => setSubs(d.subs), (e) => setLoadErr(String(e))); }, []);
  const num = useMemo(() => submissionNumbers(subs), [subs]);
  const byId = useMemo(() => new Map(subs.map((s) => [s.id, s])), [subs]);
  const source = byId.get(sampleId);

  // load the chosen sample as an <img> (same origin, so the canvas stays readable)
  useEffect(() => {
    const im = new Image();
    im.onload = () => { imgEl.current = im; setEdits((e) => ({ ...e })); };
    im.src = `/demo/${sampleId}.jpg`;
    imgEl.current = null;
  }, [sampleId]);

  // live preview of the edited file (debounced)
  useEffect(() => {
    const im = imgEl.current;
    if (!im) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const blob = await applyEdits(im, edits);
        if (cancelled) return;
        const bmp = await createImageBitmap(blob);
        const { width: w, height: h } = bmp;
        bmp.close();
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        urls.current.push(url); // revoked on unmount only: a result panel may still show an older preview
        setPreview({ url, blob, w, h });
      } catch (e) { setErr(String(e)); }
    }, 150);
    return () => { cancelled = true; clearTimeout(t); };
  }, [edits, sampleId]);

  const set = (k: keyof Edits) => (v: number | string) => setEdits((e) => ({ ...e, [k]: v }));

  const check = useCallback(async () => {
    const im = imgEl.current;
    if (!im || !source) return;
    setErr(""); setOut(null);
    const t0 = performance.now();
    try {
      setBusy("Saving the edited file…");
      // encode from the current edits (the live preview may still be catching up)
      const blob = await applyEdits(im, edits);
      const url = URL.createObjectURL(blob);
      urls.current.push(url);
      setBusy("Loading the engine…");
      await init();
      const d = await demo();
      const img = await loadImageFromBlob(blob);
      const fp = fingerprint(img);
      // The edited proof is submitted now: it is the LATER submission of every pair (A = demo proof, B = upload).
      const hits: Hit[] = [];
      const others = [...d.subs].sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
      for (let i = 0; i < others.length; i++) {
        const s = others[i]!;
        setBusy(`Comparing with demo proof ${i + 1} of ${others.length}…`);
        const efp = d.fps[s.id];
        if (!efp) continue;
        const r = await compareTwoStage(efp, fp, { a: () => demoImage(s), b: async () => img });
        hits.push({ sub: s, r });
        if (i % 5 === 4) await new Promise((res) => setTimeout(res, 0)); // keep the page responsive
      }
      const strength = (h: Hit) => RANK[h.r.verdict] * 1e6 + h.r.metrics.contentInliers;
      hits.sort((a, b) => strength(b) - strength(a));
      setOut({ best: hits[0]!, flagged: hits.filter((h) => h.r.verdict !== "not-flagged"), ms: performance.now() - t0, edits, source, url });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
    setBusy("");
  }, [source, edits]);

  if (loadErr) return <p className="error">{loadErr}</p>;
  const n = (s: Submission) => num.get(s.id);
  const v = out?.best.r.verdict;

  return (
    <div>
      <h2 style={{ fontSize: 17, margin: "0 0 8px" }}>1. Pick a proof from the demo campaign</h2>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 20 }}>
        {SAMPLES.map((id) => {
          const s = byId.get(id);
          return (
            <button key={id} onClick={() => { setSampleId(id); setOut(null); }} className="btn" data-testid={`sample-${id}`}
              style={{ padding: 4, width: 96, borderColor: id === sampleId ? "var(--accent)" : undefined, background: id === sampleId ? "var(--accent-soft)" : undefined }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/demo/${id}.jpg`} alt="" style={{ width: "100%", borderRadius: 4, display: "block" }} />
              <div style={{ fontSize: 12, marginTop: 4 }}>#{s ? n(s) : "…"} {s?.handle.replace("@demo_", "")}</div>
            </button>
          );
        })}
      </div>

      <div className="fool-grid">
        <div>
          <h2 style={{ fontSize: 17, margin: "0 0 8px" }}>2. Edit it like a copier would</h2>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
            {PRESETS.map((p) => (
              <button key={p.id} className="btn" title={p.note} data-testid={`preset-${p.id}`} style={{ padding: "4px 10px", fontSize: 13 }} onClick={() => { setEdits(withPreset(p)); setOut(null); }}>{p.label}</button>
            ))}
            <button className="btn" style={{ padding: "4px 10px", fontSize: 13 }} onClick={() => { setEdits(NO_EDITS); setOut(null); }}>Reset</button>
          </div>
          <div className="card" style={{ padding: "12px 16px" }}>
            <Slider label="Crop top" value={edits.cropTop} min={0} max={40} onChange={set("cropTop")} />
            <Slider label="Crop bottom" value={edits.cropBottom} min={0} max={40} onChange={set("cropBottom")} />
            <Slider label="Crop left" value={edits.cropLeft} min={0} max={40} onChange={set("cropLeft")} />
            <Slider label="Crop right" value={edits.cropRight} min={0} max={40} onChange={set("cropRight")} />
            <Slider label="Resize" value={edits.scale} min={20} max={100} onChange={set("scale")} />
            <Slider label="JPEG quality" value={edits.quality} min={10} max={100} unit="" onChange={set("quality")} />
            <Slider label="Border" value={edits.border} min={0} max={20} onChange={set("border")} />
            <label style={{ display: "grid", gridTemplateColumns: "minmax(0, 120px) minmax(0, 1fr)", alignItems: "center", gap: 8, fontSize: 13, margin: "6px 0" }}>
              <span>Border colour</span>
              <input type="color" value={edits.borderColor} onChange={(e) => set("borderColor")(e.target.value)} style={{ width: 60 }} />
            </label>
            <label style={{ display: "grid", gridTemplateColumns: "minmax(0, 120px) minmax(0, 1fr)", alignItems: "center", gap: 8, fontSize: 13, margin: "6px 0" }}>
              <span>Status-bar clock</span>
              <input value={edits.clock} placeholder="unchanged (type e.g. 9:41)" onChange={(e) => set("clock")(e.target.value)} data-testid="clock-input"
                style={{ padding: "5px 8px", font: "inherit", border: "1px solid #d1d5db", borderRadius: 6, width: "100%", minWidth: 0 }} />
            </label>
          </div>
          <button className="btn primary" style={{ marginTop: 14 }} disabled={!source || !!busy || !subs.length} onClick={check} data-testid="check">
            {busy ? "Checking…" : "3. Upload and check"}
          </button>
          {busy && <p className="muted" style={{ fontSize: 13 }}>{busy}</p>}
          {err && <p className="error">{err}</p>}
          <p className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
            Runs entirely in your browser: the edited file is fingerprinted and compared with all {subs.length || 100} demo proofs by
            the same engine that checks real submissions (ORB features with opencv.js, perceptual hashes, status-bar clock OCR
            only when it could change the result, then the difference check on flagged pairs to set the level). Nothing is uploaded to a server. The demo proofs are synthetic.
          </p>
        </div>
        <div>
          {!out && preview && (
            <figure style={{ margin: 0 }}>
              <figcaption className="muted" style={{ fontSize: 13, marginBottom: 6 }}>Your edited file: {preview.w}×{preview.h}, {(preview.blob.size / 1024).toFixed(0)} KB</figcaption>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={preview.url} alt="Edited proof preview" style={{ width: 300, maxWidth: "100%", border: "1px solid #d1d5db", borderRadius: 6 }} />
            </figure>
          )}
          {out && (
            <div data-testid="fool-result">
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 6 }}>
                <VerdictBadge verdict={out.best.r.verdict} otherNumber={v === "not-flagged" ? undefined : n(out.best.sub)} />
                <strong style={{ fontSize: 16 }}>
                  {v === "not-flagged" ? "Not flagged: you fooled it." : v === "likely-copy" ? "Caught." : v === "same-post" ? "Not flagged, but shown: Same post, different screenshot." : "Caught, at the lower level: a reviewer would look at it."}
                </strong>
              </div>
              <p className="muted" style={{ fontSize: 13, margin: "4px 0 10px", lineHeight: 1.5 }}>
                You edited #{n(out.source)} ({describeEdits(out.edits).join("; ")}).{" "}
                {v === "not-flagged"
                  ? `No comparison with the ${subs.length} demo proofs was strong enough to flag. Closest: #${n(out.best.sub)} with ${out.best.r.metrics.contentInliers} matching features (hash distance ${out.best.r.metrics.hashDistance}).`
                  : `${verdictExplainer(out.best.r.verdict)}${out.best.sub.id !== out.source.id ? ` The strongest match is #${n(out.best.sub)}; the proof you edited is #${n(out.source)}${out.flagged.some((h) => h.sub.id === out.source.id) ? " (also matched, see below)" : " (not matched)"}.` : ""}`}
                {" "}Checked in {(out.ms / 1000).toFixed(1)} s.
              </p>
              {out.best.r.difference && (
                <div className="seg" role="tablist" aria-label="Overlay">
                  <button className={view === "diff" ? "on" : ""} onClick={() => setView("diff")}>What&apos;s different</button>
                  <button className={view === "matches" ? "on" : ""} onClick={() => setView("matches")}>Matching features</button>
                </div>
              )}
              <div className="pair-images" style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
                <ImageWithOverlay sub={{ id: out.best.sub.id, src: out.best.sub.imageSrc!, name: `#${n(out.best.sub)} ${out.best.sub.name}`, handle: out.best.sub.handle, submittedAt: out.best.sub.submittedAt }}
                  label={v === "not-flagged" ? "Closest demo proof (not a match)" : "Demo proof (submitted earlier)"} side="a" result={out.best.r} width={250} mode={view} />
                <ImageWithOverlay sub={{ id: "upload", src: out.url, name: "Your edited upload", handle: "", submittedAt: new Date().toISOString() }}
                  label="This submission (later)" side="b" result={out.best.r} width={250} mode={view} />
              </div>
              {v !== "not-flagged" && (
                <>
                  <h3 style={{ fontSize: 14, margin: "14px 0 6px" }}>What&apos;s different</h3>
                  <WhatsDifferent r={out.best.r} />
                </>
              )}
              <h3 style={{ fontSize: 14, margin: "14px 0 6px" }}>Evidence (measured)</h3>
              <EvidenceList r={out.best.r} />
              <h3 style={{ fontSize: 14, margin: "14px 0 6px" }}>Signals</h3>
              <div className="xscroll"><SignalsTable r={out.best.r} /></div>
              {out.flagged.length > 1 && (
                <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
                  Also matched: {out.flagged.slice(1).map((h) => `#${n(h.sub)} (${verdictLabel(h.r.verdict).toLowerCase()})`).join(", ")}. In a campaign the
                  reviewer sees the strongest one first.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
      <p style={{ marginTop: 28, fontSize: 14 }}>
        <Link href="/demo">← Back to the demo</Link>
      </p>
    </div>
  );
}
