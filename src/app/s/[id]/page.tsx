"use client";
/**
 * Phase 2: contributor upload for a cloud campaign (no sign-in). The screenshot goes straight from this browser to the
 * private S3 bucket with a presigned PUT link valid for 2 minutes; the server fixes its type (JPEG/PNG/WebP) and size
 * (<= 10 MB) and checks the file after the upload. The duplicate check runs later in the reviewer's browser.
 */
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Nav from "@/components/Nav";

const TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX = 10 * 1024 * 1024;

export default function CloudSubmit() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [c, setC] = useState<{ name: string; rules: string; endsAt: string; mustInclude?: string[] } | null | undefined>(undefined);
  const [f, setF] = useState({ name: "", handle: "", proofUrl: "" });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    fetch(`/api/public/campaigns/${id}`).then(async (r) => setC(r.ok ? await r.json() : null)).catch(() => setC(null));
  }, [id]);
  if (c === undefined) return <><Nav /><main className="narrow muted">Loading…</main></>;
  if (!c) return <><Nav /><main className="narrow">Campaign not found.</main></>;
  return (
    <>
      <Nav />
      <main className="narrow">
        <p className="muted" style={{ margin: 0 }}>Submit your proof</p>
        <h1 style={{ margin: "4px 0 16px" }}>{c.name}</h1>
        {c.rules && <div className="card" style={{ marginBottom: 28, whiteSpace: "pre-wrap", lineHeight: 1.5 }}><strong>Task</strong><br />{c.rules}{c.mustInclude?.length ? <div style={{ marginTop: 8 }} data-testid="must-include-public"><strong>Your post must include:</strong> {c.mustInclude.join(" ")}</div> : null}<div className="muted" style={{ marginTop: 8, fontSize: 13 }}>Ends {c.endsAt}</div></div>}
        <form onSubmit={async (e) => {
          e.preventDefault();
          if (!file) return setError("Please choose a screenshot");
          if (!TYPES.includes(file.type)) return setError("Only JPEG, PNG or WebP screenshots are accepted");
          if (file.size > MAX) return setError("The screenshot is too large (max 10 MB)");
          setError("");
          try {
            setBusy("Preparing the upload…");
            const r = await fetch("/api/public/submissions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ campaignId: id, ...f, contentType: file.type, size: file.size }) });
            const j = (await r.json()) as { submissionId?: string; upload?: { url: string; headers: Record<string, string> }; error?: string };
            if (!r.ok || !j.upload) throw new Error(j.error ?? `Upload refused (${r.status})`);
            setBusy("Uploading your screenshot…");
            const put = await fetch(j.upload.url, { method: "PUT", headers: j.upload.headers, body: file });
            if (!put.ok) throw new Error(`The upload failed (${put.status}). Please try again.`);
            setBusy("Checking the file…");
            const done = await fetch(`/api/public/submissions/${j.submissionId}/complete`, { method: "POST" });
            if (!done.ok) throw new Error(((await done.json()) as { error?: string }).error ?? "The file was not accepted");
            router.push(`/s/${id}/status/${j.submissionId}`);
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
            setBusy("");
          }
        }}>
          <label className="field">Your name<input required maxLength={200} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="field">X handle<input required maxLength={100} value={f.handle} placeholder="@yourhandle" onChange={(e) => setF({ ...f, handle: e.target.value })} /></label>
          <label className="field">Proof link<input required type="url" pattern="https://.*" maxLength={500} value={f.proofUrl} placeholder="https://x.com/you/status/…" onChange={(e) => setF({ ...f, proofUrl: e.target.value })} /></label>
          <label className="field">Screenshot (JPEG, PNG or WebP, max 10 MB)<input required type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
          {error && <p className="error" data-testid="submit-error">{error}</p>}
          <button className="btn primary" disabled={!!busy}>{busy || "Submit proof"}</button>
          <p className="muted" style={{ fontSize: 13, marginTop: 16 }}>Your screenshot is stored privately for this campaign&apos;s reviewer. You will get a status link.</p>
        </form>
      </main>
    </>
  );
}
