"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Nav from "@/components/Nav";
import { browserStore } from "@/data/idb";
import { submitProof } from "@/data/logic";
import type { Campaign } from "@/data/types";
import { engineChecker, ensureDemo } from "@/lib/check";

export default function Submit() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [campaign, setCampaign] = useState<Campaign | null | undefined>(undefined);
  const [f, setF] = useState({ name: "", handle: "", proofUrl: "" });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const store = browserStore();
    (id === "demo" ? ensureDemo(store) : Promise.resolve()).then(() => store.getCampaign(id)).then((c) => setCampaign(c ?? null));
  }, [id]);
  if (campaign === undefined) return <><Nav /><main className="narrow muted">Loading…</main></>;
  if (!campaign) return <><Nav /><main className="narrow">Campaign not found in this browser.</main></>;
  return (
    <>
      <Nav />
      <main className="narrow">
        <p className="muted" style={{ margin: 0 }}>Submit your proof</p>
        <h1 style={{ margin: "4px 0 16px" }}>{campaign.name}</h1>
        {campaign.rules && <div className="card" style={{ marginBottom: 28, whiteSpace: "pre-wrap", lineHeight: 1.5 }}><strong>Task</strong><br />{campaign.rules}<div className="muted" style={{ marginTop: 8, fontSize: 13 }}>Ends {campaign.endsAt}</div></div>}
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!file) return setError("Please choose a screenshot");
            setBusy(true);
            setError("");
            try {
              const store = browserStore();
              const s = await submitProof(store, id, { ...f, image: file }, engineChecker(store));
              router.push(`/c/${id}/status/${s.id}`);
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
              setBusy(false);
            }
          }}
        >
          <label className="field">Your name<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="field">X handle<input required value={f.handle} placeholder="@yourhandle" onChange={(e) => setF({ ...f, handle: e.target.value })} /></label>
          <label className="field">Proof link<input required type="url" value={f.proofUrl} placeholder="https://x.com/you/status/…" onChange={(e) => setF({ ...f, proofUrl: e.target.value })} /></label>
          <label className="field">Screenshot<input required type="file" accept="image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
          {error && <p className="error">{error}</p>}
          <button className="btn primary" disabled={busy}>{busy ? "Checking your screenshot…" : "Submit proof"}</button>
          <p className="muted" style={{ fontSize: 13, marginTop: 16 }}>Your screenshot is checked in your browser against earlier submissions. You will get a status link.</p>
        </form>
        <p style={{ marginTop: 32, fontSize: 13 }}><Link href={`/c/${id}`}>Reviewer dashboard</Link></p>
      </main>
    </>
  );
}
