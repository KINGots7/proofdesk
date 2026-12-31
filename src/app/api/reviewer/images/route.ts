/**
 * Phase 2, reviewer: short-lived GET links for proof images. The submissions are read with the reviewer's own JWT,
 * so row level security decides which ones they may see; ids they cannot see get no link.
 */
import { userClient } from "@/server/backend";
import { presignGet } from "@/server/s3";
import { bearer, imageKey, isUuid } from "@/server/validate";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const jwt = bearer(req.headers.get("authorization"));
  if (!jwt) return Response.json({ error: "Sign in first" }, { status: 401 });
  let ids: string[] = [];
  try { ids = ((await req.json()) as { ids?: unknown }).ids as string[]; } catch { /* below */ }
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 200 || !ids.every(isUuid)) return Response.json({ error: "Invalid request" }, { status: 400 });
  const { data, error } = await userClient(jwt).from("submissions").select("id, campaign_id, status").in("id", ids);
  if (error) return Response.json({ error: error.message }, { status: error.code === "42501" ? 403 : 502 });
  const urls: Record<string, string> = {};
  for (const s of data ?? []) if (s.status !== "uploading") urls[s.id] = await presignGet(imageKey(s.campaign_id, s.id));
  return Response.json({ urls });
}
