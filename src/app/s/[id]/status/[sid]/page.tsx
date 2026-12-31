"use client";
/**
 * Phase 2: contributor status page for a cloud submission (flags are never shown: "Pending" until a reviewer decides).
 * Redo fix: "Redo requested" shows the reviewer's reason and, while the campaign is open, a "Submit a new proof" link
 * to the campaign's submit page (the new proof arrives as a new submission); once it has ended, says so instead.
 * Layout: the demo status page's card and coloured label; the submit time in the visitor's local time.
 */
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import Nav from "@/components/Nav";
import { RedoBox } from "@/components/RedoBox";
import { localSubmitTime } from "@/components/wording";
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
        <h1 style={{ margin: "4px 0 20px" }}>Your submission</h1>
        {/* same card and coloured status label as the demo status page (/c/<id>/status/<sid>) */}
        <div className="card" style={{ lineHeight: 1.6 }}>
          <span className={`pill st-${s.status}`} data-testid="contributor-status">{LABEL[s.status] ?? s.status}</span>
          {offer ? (
            <RedoBox offer={offer} reason={s.reason} campaignId={s.campaignId ?? id} />
          ) : (
            s.reason && <p style={{ margin: "8px 0 0" }}><strong>Reason:</strong> {s.reason}</p>
          )}
          <p className="muted" style={{ margin: "12px 0 0", fontSize: 13 }} data-testid="submitted-at">Submitted {localSubmitTime(s.submittedAt)}</p>
        </div>
        <p className="muted" style={{ fontSize: 13, marginTop: 28 }}>Keep this page&apos;s link to check your status.</p>
      </main>
    </>
  );
}
