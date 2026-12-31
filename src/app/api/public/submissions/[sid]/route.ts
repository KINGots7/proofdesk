/** Phase 2, contributor: the status of one's own submission (by its unguessable id). Flags are never shown. */
import { adminClient } from "@/server/backend";
import { contributorView, isUuid } from "@/server/validate";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ sid: string }> }) {
  const { sid } = await ctx.params;
  if (!isUuid(sid)) return Response.json({ error: "Submission not found" }, { status: 404 });
  const { data: s } = await adminClient().from("submissions").select("status, reason, submitted_at, campaign_id").eq("id", sid).maybeSingle();
  if (!s || s.status === "uploading") return Response.json({ error: "Submission not found" }, { status: 404 });
  const { data: c } = await adminClient().from("campaigns").select("name").eq("id", s.campaign_id).maybeSingle();
  const status = contributorView(s.status);
  return Response.json({ status, reason: status === "rejected" || status === "redo-requested" ? s.reason : null, submittedAt: s.submitted_at, campaign: c?.name ?? "" });
}
