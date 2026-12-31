/**
 * Phase 2, reviewer: delete a campaign with its images and rows. The campaign is read with the reviewer's own JWT
 * (row level security: only the owner sees it); then every image under c/<id>/ is deleted from S3 and the campaign
 * row is deleted as the reviewer (submissions and fingerprints go with it: on delete cascade).
 */
import { userClient } from "@/server/backend";
import { countPrefix, deletePrefix } from "@/server/s3";
import { bearer, campaignPrefix, isUuid } from "@/server/validate";

export const dynamic = "force-dynamic";

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const jwt = bearer(req.headers.get("authorization"));
  if (!jwt) return Response.json({ error: "Sign in first" }, { status: 401 });
  if (!isUuid(id)) return Response.json({ error: "Campaign not found" }, { status: 404 });
  const user = userClient(jwt);
  const { data: c, error } = await user.from("campaigns").select("id").eq("id", id).maybeSingle();
  if (error) return Response.json({ error: error.message }, { status: 502 });
  if (!c) return Response.json({ error: "Campaign not found" }, { status: 404 });
  const images = await deletePrefix(campaignPrefix(id));
  const { data: gone, error: de } = await user.from("campaigns").delete().eq("id", id).select("id");
  if (de || !gone?.length) return Response.json({ error: de?.message ?? "Campaign not deleted" }, { status: 502 });
  const left = await countPrefix(campaignPrefix(id));
  return Response.json({ ok: true, imagesDeleted: images, imagesLeft: left });
}
