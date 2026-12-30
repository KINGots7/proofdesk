"use client";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import Nav from "@/components/Nav";
import { STATUS_LABEL } from "@/components/hooks";
import { browserStore } from "@/data/idb";
import { canRedo, contributorStatus, submitRedo } from "@/data/logic";
import type { Campaign, Submission } from "@/data/types";
import { engineChecker } from "@/lib/check";

const MESSAGE: Record<Submission["status"], string> = {
  pending: "Received. A reviewer will look at it.",
  flagged: "Received. It is waiting for a reviewer.",
  approved: "Approved. Thank you!",
  rejected: "Not accepted.",
  "redo-requested": "The reviewer asked you to submit your proof again.",
};

export default function Status() {
  const { id, sid } = useParams<{ id: string; sid: string }>();
  const [s, setS] = useState<Submission | null | undefined>(undefined);
  const [c, setC] = useState<Campaign | undefined>();
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    browserStore().getSubmission(sid).then((x) => setS(x ?? null));
    browserStore().getCampaign(id).then(setC);
  }, [id, sid]);
  if (s === undefined) return <><Nav /><main className="narrow muted">Loading…</main></>;
  if (!s) return <><Nav /><main className="narrow">Submission not found in this browser.</main></>;
  // Contributors never see "flagged", "Likely copy" or "Needs a look": they are internal reviewer signals.
  const shown = contributorStatus(s);
  return (
    <>
      <Nav />
      <main className="narrow">
        <p className="muted" style={{ margin: 0 }}>{c?.name}</p>
        <h1 style={{ margin: "4px 0 20px" }}>Your submission</h1>
        <div className="card" style={{ lineHeight: 1.6 }}>
          <span className={`pill st-${shown}`}>{STATUS_LABEL[shown]}</span>
          <p style={{ margin: "10px 0 0", fontSize: 17 }}>{MESSAGE[shown]}</p>
          {s.reason && (s.status === "rejected" || s.status === "redo-requested") && <p style={{ margin: "8px 0 0" }}><strong>Reason:</strong> {s.reason}</p>}
          <p className="muted" style={{ margin: "12px 0 0", fontSize: 13 }}>
            {s.name} {s.handle} · submitted {new Date(s.submittedAt).toLocaleString()} · <a href={s.proofUrl}>proof link</a>
            {s.redoCount > 0 && " · redo used"}
          </p>
        </div>
        {canRedo(s) && (
          <form
            style={{ marginTop: 28 }}
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError("");
              try {
                const store = browserStore();
                setS(await submitRedo(store, s.id, { proofUrl: url, image: file ?? undefined }, engineChecker(store)));
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
              }
              setBusy(false);
            }}
          >
            <h2 style={{ fontSize: 18 }}>Submit a redo</h2>
            <p className="muted">You can submit one redo. It replaces your proof and is checked again.</p>
            <label className="field">New proof link<input type="url" value={url} placeholder={s.proofUrl} onChange={(e) => setUrl(e.target.value)} /></label>
            <label className="field">New screenshot<input required type="file" accept="image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
            {error && <p className="error">{error}</p>}
            <button className="btn primary" disabled={busy}>{busy ? "Checking…" : "Submit redo"}</button>
          </form>
        )}
        <p className="muted" style={{ fontSize: 13, marginTop: 28 }}>Bookmark this page to check your status later.</p>
      </main>
    </>
  );
}
