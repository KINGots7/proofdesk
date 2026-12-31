"use client";
/** Phase 2: the signed-in reviewer's cloud campaigns: create, open, delete (rows and images). */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import Nav from "@/components/Nav";
import { CloudStore } from "@/data/cloud-store";
import type { Campaign } from "@/data/types";
import { accessToken, backend, cloudEnabled, currentUser } from "@/lib/backend";
import { aiRulesEnabled } from "@/components/RulesCheck";
import { parseMustInclude } from "@/lib/rules-check";

export default function CloudCampaigns() {
  const router = useRouter();
  const store = useMemo(() => new CloudStore(), []);
  const [user, setUser] = useState<{ id: string; email?: string } | null | undefined>(undefined);
  const [list, setList] = useState<Campaign[]>([]);
  const [f, setF] = useState({ name: "", rules: "", endsAt: "", must: "" });
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => setList(await store.listCampaigns()), [store]);
  useEffect(() => {
    if (!cloudEnabled()) { setUser(null); return; }
    currentUser().then((u) => {
      if (!u) { router.replace("/signin"); return; }
      setUser(u);
      load().catch((e) => setMsg(String(e instanceof Error ? e.message : e)));
    });
  }, [router, load]);
  if (user === undefined) return <><Nav /><main className="narrow muted">Checking sign-in…</main></>;
  if (!user) return <><Nav /><main className="narrow">Cloud campaigns are not available in this build.</main></>;
  const del = async (c: Campaign) => {
    if (!window.confirm(`Delete "${c.name}"? This permanently deletes the campaign, every submission and every uploaded screenshot.`)) return;
    setBusy(true);
    try {
      const jwt = await accessToken();
      const r = await fetch(`/api/reviewer/campaigns/${c.id}`, { method: "DELETE", headers: { authorization: `Bearer ${jwt}` } });
      const j = (await r.json()) as { ok?: boolean; imagesDeleted?: number; imagesLeft?: number; error?: string };
      setMsg(r.ok ? `Deleted "${c.name}": ${j.imagesDeleted} screenshot(s) removed, ${j.imagesLeft} left.` : `Not deleted: ${j.error}`);
      await load();
    } finally { setBusy(false); }
  };
  return (
    <>
      <Nav />
      <main className="narrow" data-ready="true">
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <h1 style={{ margin: 0, flex: 1 }}>Your cloud campaigns</h1>
          <span className="muted" style={{ fontSize: 13 }} data-testid="signed-in-as">{user.email}</span>
          <button className="btn" style={{ fontSize: 13 }} onClick={async () => { await backend().auth.signOut(); router.push("/signin"); }}>Sign out</button>
        </div>
        {msg && <p data-testid="cloud-msg">{msg}</p>}
        <ul style={{ paddingLeft: 0, listStyle: "none" }} data-testid="campaign-list">
          {list.map((c) => (
            <li key={c.id} className="card" style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 10, flexWrap: "wrap" }}>
              <div style={{ flex: 1, minWidth: 0 }}><Link href={`/cloud/c/${c.id}`} style={{ fontWeight: 600 }}>{c.name}</Link><div className="muted" style={{ fontSize: 13 }}>Ends {c.endsAt}</div></div>
              <Link className="btn" href={`/s/${c.id}`} style={{ fontSize: 13 }}>Submission link</Link>
              <button className="btn" style={{ fontSize: 13, color: "#b42318" }} disabled={busy} onClick={() => del(c)}>Delete</button>
            </li>
          ))}
          {list.length === 0 && <li className="muted">No campaigns yet.</li>}
        </ul>
        <h2 style={{ fontSize: 18 }}>New campaign</h2>
        <form onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            const m = parseMustInclude(aiRulesEnabled() ? f.must : "");
            if (!m.ok) { setMsg(`Must include: ${m.error}`); setBusy(false); return; }
            const c = await store.createCampaign({ name: f.name, rules: f.rules, endsAt: f.endsAt, mustInclude: m.items });
            router.push(`/cloud/c/${c.id}`);
          }
          catch (err) { setMsg(err instanceof Error ? err.message : String(err)); setBusy(false); }
        }}>
          <label className="field">Campaign name<input required maxLength={200} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="field">Task rules <span className="muted" style={{ fontWeight: 400 }}>(shown to contributors)</span><textarea rows={4} maxLength={5000} value={f.rules} onChange={(e) => setF({ ...f, rules: e.target.value })} /></label>
          {aiRulesEnabled() && <label className="field">Must include <span className="muted" style={{ fontWeight: 400 }}>(optional: @handles and #hashtags the post must show, for Check rules)</span><input data-testid="must-include" maxLength={1300} placeholder="@yourproject #YourTag" value={f.must} onChange={(e) => setF({ ...f, must: e.target.value })} /></label>}
          <label className="field">End date<input type="date" required value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} /></label>
          <button className="btn primary" disabled={busy}>Create campaign</button>
        </form>
      </main>
    </>
  );
}
