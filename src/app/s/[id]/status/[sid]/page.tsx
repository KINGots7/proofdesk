"use client";
/** Phase 2: contributor status page for a cloud submission (flags are never shown: "Pending" until a reviewer decides). */
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import Nav from "@/components/Nav";

const LABEL: Record<string, string> = { pending: "Pending review", approved: "Approved", rejected: "Rejected", "redo-requested": "Redo requested" };

export default function CloudStatus() {
  const { sid } = useParams<{ id: string; sid: string }>();
  const [s, setS] = useState<{ status: string; reason: string | null; submittedAt: string; campaign: string } | null | undefined>(undefined);
  useEffect(() => { fetch(`/api/public/submissions/${sid}`).then(async (r) => setS(r.ok ? await r.json() : null)).catch(() => setS(null)); }, [sid]);
  if (s === undefined) return <><Nav /><main className="narrow muted">Loading…</main></>;
  if (!s) return <><Nav /><main className="narrow">Submission not found.</main></>;
  return (
    <>
      <Nav />
      <main className="narrow">
        <p className="muted" style={{ margin: 0 }}>{s.campaign}</p>
        <h1 style={{ margin: "4px 0 16px" }} data-testid="contributor-status">{LABEL[s.status] ?? s.status}</h1>
        <p>Submitted {new Date(s.submittedAt).toUTCString()}. Keep this page&apos;s link to check your status.</p>
        {s.reason && <p><strong>Reason:</strong> {s.reason}</p>}
      </main>
    </>
  );
}
