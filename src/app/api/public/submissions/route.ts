/**
 * Contributor (signed out): start an upload. Phase 2: validates the campaign (exists, not ended), the file type
 * (JPEG/PNG/WebP) and size (<= 10 MB), creates the submission row (status "uploading") and returns a presigned PUT
 * link valid for 120 s whose signature fixes Content-Type, Content-Length and If-None-Match: * (one upload only).
 * Phase 3A: first deletes abandoned "uploading" rows older than 1 hour (and any object they left) and, on every start
 * (even with no stale rows), upload-start records older than 1 hour; then records the start under the client's hashed
 * address. Postgres enforces 60 starts per address per hour (migration 20261231120000) and 500 submissions per
 * campaign (SQLSTATE PT429); either limit returns a clear 429.
 */
import { adminClient } from "@/server/backend";
import { clientIp, hashIp, isLimitError, limitResponse, STALE_UPLOAD_MS } from "@/server/limits";
import { deleteObject, presignPut } from "@/server/s3";
import { imageKey, normaliseHandleForServer, validateUploadRequest } from "@/server/validate";

export const dynamic = "force-dynamic";

/** Delete "uploading" rows older than 1 hour and their objects (if a PUT happened without /complete). */
async function cleanupStaleUploads(admin: ReturnType<typeof adminClient>): Promise<number> {
  const cutoff = new Date(Date.now() - STALE_UPLOAD_MS).toISOString();
  // Upload-start records older than 1 hour no longer count towards the limit: delete them on every start, whether or
  // not there are stale "uploading" rows.
  await admin.from("upload_starts").delete().lt("created_at", cutoff);
  const { data, error } = await admin.from("submissions").select("id, campaign_id").eq("status", "uploading").lt("submitted_at", cutoff).limit(200);
  if (error || !data?.length) return 0;
  for (const r of data) await deleteObject(imageKey(r.campaign_id, r.id)).catch(() => undefined);
  const { data: gone } = await admin.from("submissions").delete().in("id", data.map((r) => r.id)).eq("status", "uploading").select("id");
  return gone?.length ?? 0;
}

export async function POST(req: Request) {
  let body: unknown;
  try { body = await req.json(); } catch { return Response.json({ error: "Invalid request" }, { status: 400 }); }
  const v = validateUploadRequest(body);
  if (!v.ok) return Response.json({ error: v.error }, { status: 400 });
  const u = v.value;
  const admin = adminClient();

  let ipHash: string;
  try { ipHash = hashIp(clientIp(req.headers), process.env.IP_HASH_SECRET); }
  catch { return Response.json({ error: "Uploads are not available right now" }, { status: 503 }); }
  const cleaned = await cleanupStaleUploads(admin).catch(() => 0);
  if (cleaned) console.log(JSON.stringify({ event: "stale_uploads_deleted", count: cleaned }));
  const { error: le } = await admin.from("upload_starts").insert({ ip_hash: ipHash });
  if (le) return isLimitError(le) ? limitResponse(le) : Response.json({ error: "Could not start the upload" }, { status: 502 });

  const { data: c, error: ce } = await admin.from("campaigns").select("id, ends_at").eq("id", u.campaignId).maybeSingle();
  if (ce) return Response.json({ error: "Could not load the campaign" }, { status: 502 });
  if (!c) return Response.json({ error: "Campaign not found" }, { status: 404 });
  if (new Date(`${c.ends_at}T23:59:59Z`).getTime() < Date.now()) return Response.json({ error: "This campaign has ended" }, { status: 410 });
  const { data: s, error: se } = await admin
    .from("submissions")
    .insert({ campaign_id: u.campaignId, name: u.name || u.handle, handle: normaliseHandleForServer(u.handle), proof_url: u.proofUrl, image_type: u.contentType, image_size: u.size, status: "uploading" })
    .select("id")
    .single();
  if (se || !s) return isLimitError(se) ? limitResponse(se) : Response.json({ error: "Could not save the submission" }, { status: 502 });
  const put = await presignPut(imageKey(u.campaignId, s.id), u.contentType, u.size);
  return Response.json({ submissionId: s.id, upload: { method: "PUT", url: put.url, headers: put.headers, expiresIn: 120 } });
}
