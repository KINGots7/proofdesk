/**
 * Redo fix: the contributor's "Redo requested" box on a cloud status page (/s/<id>/status/<sid>). Shows the reviewer's
 * reason and, while the campaign is open, a "Submit a new proof" link to the campaign's submit page (the new proof
 * arrives as a new submission); once the campaign has ended, says so instead. Rendered inside the status card.
 */
export function RedoBox({ offer, reason, campaignId }: { offer: "submit-new" | "ended"; reason: string | null; campaignId: string }) {
  return (
    <div data-testid="redo-box">
      <p style={{ margin: "10px 0 0", fontSize: 17 }}>The reviewer asked you to submit your proof again.</p>
      {reason && <p style={{ margin: "8px 0 0" }} data-testid="redo-reason"><strong>Reason:</strong> {reason}</p>}
      {offer === "submit-new" ? (
        <>
          <a className="btn primary" data-testid="submit-new-proof" href={`/s/${campaignId}`} style={{ marginTop: 14 }}>Submit a new proof</a>
          <p className="muted" style={{ margin: "10px 0 0", fontSize: 13 }}>Your new proof is sent as a new submission with its own status link. This one stays as it is.</p>
        </>
      ) : (
        <p style={{ margin: "12px 0 0" }} data-testid="campaign-ended"><strong>This campaign has ended</strong>, so a new proof can no longer be submitted.</p>
      )}
    </div>
  );
}
