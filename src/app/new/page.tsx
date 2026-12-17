"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import Nav from "@/components/Nav";
import { browserStore } from "@/data/idb";
import { createCampaign } from "@/data/logic";

export default function NewCampaign() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [rules, setRules] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Nav />
      <main className="narrow">
        <h1 style={{ marginTop: 0 }}>Create a campaign</h1>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              const c = await createCampaign(browserStore(), { name, rules, endsAt });
              router.push(`/c/${c.id}`);
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
              setBusy(false);
            }
          }}
        >
          <label className="field">Campaign name<input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Quote-post our launch" /></label>
          <label className="field">
            Task rules <span className="muted" style={{ fontWeight: 400 }}>(shown to contributors)</span>
            <textarea rows={5} value={rules} onChange={(e) => setRules(e.target.value)} placeholder="Quote-post the launch announcement with your own comment, then submit a screenshot and the link." />
          </label>
          <label className="field">End date<input type="date" required value={endsAt} onChange={(e) => setEndsAt(e.target.value)} /></label>
          {error && <p className="error">{error}</p>}
          <button className="btn primary" disabled={busy}>Create campaign</button>
        </form>
      </main>
    </>
  );
}
