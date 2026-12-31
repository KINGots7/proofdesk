/**
 * Phase 2, contributor (signed out): start an upload. Validates the campaign (exists, not ended), the file type
 * (JPEG/PNG/WebP) and size (<= 10 MB), creates the submission row (status "uploading") and returns a presigned PUT
 * link valid for 120 s whose signature fixes the Content-Type and Content-Length.
 */
import { adminClient } from "@/server/backend";
import { presignPut } from "@/server/s3";
import { imageKey, normaliseHandleForServer, validateUploadRequest } from "@/server/validate";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let body: unknown;
  try { body = await req.json(); } catch { return Response.json({ error: "Invalid request" }, { status: 400 }); }
  const v = validateUploadRequest(body);
  if (!v.ok) return Response.json({ error: v.error }, { status: 400 });
  const u = v.value;
  const admin = adminClient();
  const { data: c, error: ce } = await admin.from("campaigns").select("id, ends_at").eq("id", u.campaignId).maybeSingle();
  if (ce) return Response.json({ error: "Could not load the campaign" }, { status: 502 });
  if (!c) return Response.json({ error: "Campaign not found" }, { status: 404 });
  if (new Date(`${c.ends_at}T23:59:59Z`).getTime() < Date.now()) return Response.json({ error: "This campaign has ended" }, { status: 410 });
  const { data: s, error: se } = await admin
    .from("submissions")
    .insert({ campaign_id: u.campaignId, name: u.name || u.handle, handle: normaliseHandleForServer(u.handle), proof_url: u.proofUrl, image_type: u.contentType, image_size: u.size, status: "uploading" })
    .select("id")
    .single();
  if (se || !s) return Response.json({ error: "Could not save the submission" }, { status: 502 });
  const put = await presignPut(imageKey(u.campaignId, s.id), u.contentType, u.size);
  return Response.json({ submissionId: s.id, upload: { method: "PUT", url: put.url, headers: put.headers, expiresIn: 120 } });
}
