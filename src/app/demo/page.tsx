"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import Nav from "@/components/Nav";
import { browserStore } from "@/data/idb";
import { ensureDemo } from "@/lib/check";

/** Demo hub: 1. the preloaded review queue (/c/demo), 2. "Try to fool it" (/demo/fool). */
export default function Demo() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const openQueue = async () => {
    setBusy(true);
    try { await ensureDemo(browserStore()); router.push("/c/demo"); } catch (e) { setError(String(e)); setBusy(false); }
  };
  return (
    <>
      <Nav />
      <main className="narrow" style={{ maxWidth: 760 }}>
        <h1 style={{ marginTop: 0 }}>Try the demo</h1>
        <p className="muted" style={{ lineHeight: 1.5 }}>
          A demo campaign with 100 synthetic proof screenshots: 90 fake contributors who each posted about a fake launch and
          screenshotted their own post, and 10 copies of some of those proofs. Every flag in the queue is what the engine
          produced; nothing was picked or removed. Everything runs in your browser.
        </p>
        <div className="card" style={{ marginBottom: 16 }}>
          <h2 style={{ fontSize: 18, margin: "0 0 6px" }}>1. Review the queue</h2>
          <p className="muted" style={{ margin: "0 0 12px", lineHeight: 1.5 }}>
            The reviewer dashboard with every submission already checked: <strong>Likely copy of #N</strong> and <strong>Needs a look</strong> items,
            the matched pair side by side, approve / reject / ask for a redo, CSV export.
          </p>
          <button className="btn primary" onClick={openQueue} disabled={busy} data-testid="open-queue">{busy ? "Loading…" : "Open the demo review queue"}</button>
          {error && <p className="error">{error}</p>}
        </div>
        <div className="card">
          <h2 style={{ fontSize: 18, margin: "0 0 6px" }}>2. Try to fool it</h2>
          <p className="muted" style={{ margin: "0 0 12px", lineHeight: 1.5 }}>
            Take one of the demo proofs, crop it, recompress it, frame it, or edit its status-bar clock, then upload it and see
            whether it gets flagged.
          </p>
          <Link href="/demo/fool" className="btn primary" data-testid="open-fool">Try to fool it</Link>
        </div>
      </main>
    </>
  );
}
