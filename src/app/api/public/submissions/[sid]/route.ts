/**
 * Phase 2, contributor: the status of one's own submission (by its unguessable id). Flags are never shown.
 * Redo fix: also returns the campaign id and whether the campaign has ended (both already public through the campaign
 * link and /api/public/campaigns/<id>), so a "Redo requested" page can offer "Submit a new proof" while it is open.
 */
import { adminClient } from "@/server/backend";
import { campaignHasEnded, contributorView, isUuid } from "@/server/validate";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ sid: string }> }) {
  const { sid } = await ctx.params;
  if (!isUuid(sid)) return Response.json({ error: "Submission not found" }, { status: 404 });
  const { data: s } = await adminClient().from("submissions").select("status, reason, submitted_at, campaign_id").eq("id", sid).maybeSingle();
  if (!s || s.status === "uploading") return Response.json({ error: "Submission not found" }, { status: 404 });
  const { data: c } = await adminClient().from("campaigns").select("name, ends_at").eq("id", s.campaign_id).maybeSingle();
  const status = contributorView(s.status);
  return Response.json({
    status,
    reason: status === "rejected" || status === "redo-requested" ? s.reason : null,
    submittedAt: s.submitted_at,
    campaign: c?.name ?? "",
    campaignId: s.campaign_id,
    campaignEnded: c ? campaignHasEnded(c.ends_at) : true,
  });
}
