/**
 * Phase 2, contributor: finish an upload. The object must exist with exactly the declared size and type and start
 * with JPEG / PNG / WebP magic bytes; then the submission becomes "pending" (the reviewer's browser runs the duplicate
 * check). Anything else: the object and the row are deleted.
 */
import { adminClient } from "@/server/backend";
import { deleteObject, headObject, readHead } from "@/server/s3";
import { imageKey, isUuid, sniffImageType } from "@/server/validate";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ sid: string }> }) {
  const { sid } = await ctx.params;
  if (!isUuid(sid)) return Response.json({ error: "Submission not found" }, { status: 404 });
  const admin = adminClient();
  const { data: s } = await admin.from("submissions").select("id, campaign_id, status, image_type, image_size").eq("id", sid).maybeSingle();
  if (!s) return Response.json({ error: "Submission not found" }, { status: 404 });
  if (s.status !== "uploading") return Response.json({ ok: true, status: s.status === "flagged" ? "pending" : s.status });
  const key = imageKey(s.campaign_id, s.id);
  const head = await headObject(key);
  if (!head) return Response.json({ error: "The upload did not arrive; please try again" }, { status: 409 });
  const sniffed = head.size === s.image_size ? sniffImageType(await readHead(key)) : null;
  if (head.size !== s.image_size || head.contentType !== s.image_type || sniffed !== s.image_type) {
    await deleteObject(key);
    await admin.from("submissions").delete().eq("id", s.id);
    return Response.json({ error: "The file is not a valid JPEG, PNG or WebP screenshot" }, { status: 415 });
  }
  const { error } = await admin.from("submissions").update({ status: "pending" }).eq("id", s.id).eq("status", "uploading");
  if (error) return Response.json({ error: "Could not save the submission" }, { status: 502 });
  return Response.json({ ok: true, status: "pending" });
}
