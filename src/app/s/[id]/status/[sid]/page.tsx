"use client";
/**
 * Phase 2: contributor status page for a cloud submission (flags are never shown: "Pending" until a reviewer decides).
 * Redo fix: "Redo requested" shows the reviewer's reason and, while the campaign is open, a "Submit a new proof" link
 * to the campaign's submit page (the new proof arrives as a new submission); once it has ended, says so instead.
 */
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import Nav from "@/components/Nav";
import { RedoBox } from "@/components/RedoBox";
import { cloudRedoOffer } from "@/data/logic";

const LABEL: Record<string, string> = { pending: "Pending review", approved: "Approved", rejected: "Rejected", "redo-requested": "Redo requested" };

interface StatusView { status: string; reason: string | null; submittedAt: string; campaign: string; campaignId?: string; campaignEnded?: boolean }

export default function CloudStatus() {
  const { id, sid } = useParams<{ id: string; sid: string }>();
  const [s, setS] = useState<StatusView | null | undefined>(undefined);
  useEffect(() => { fetch(`/api/public/submissions/${sid}`).then(async (r) => setS(r.ok ? await r.json() : null)).catch(() => setS(null)); }, [sid]);
  if (s === undefined) return <><Nav /><main className="narrow muted">Loading…</main></>;
  if (!s) return <><Nav /><main className="narrow">Submission not found.</main></>;
  // an older server response without campaignEnded: treat the campaign as ended (never offer a link that may fail)
  const offer = cloudRedoOffer(s.status, s.campaignEnded ?? true);
  return (
    <>
      <Nav />
      <main className="narrow">
        <p className="muted" style={{ margin: 0 }}>{s.campaign}</p>
        <h1 style={{ margin: "4px 0 16px" }} data-testid="contributor-status">{LABEL[s.status] ?? s.status}</h1>
        <p>Submitted {new Date(s.submittedAt).toUTCString()}. Keep this page&apos;s link to check your status.</p>
        {offer ? (
          <RedoBox offer={offer} reason={s.reason} campaignId={s.campaignId ?? id} />
        ) : (
          s.reason && <p><strong>Reason:</strong> {s.reason}</p>
        )}
      </main>
    </>
  );
}
