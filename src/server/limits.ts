/**
 * Phase 3A limits, server side. The limits themselves are enforced in Postgres (migration
 * 20261231084912_phase3a_limits.sql, SQLSTATE PT429); this file hashes the client address and turns a limit error
 * into a clear 429 answer. Pure (node:crypto only) so it is unit-tested.
 */
import { createHmac } from "node:crypto";

export const UPLOADS_PER_IP_PER_HOUR = 10;
export const MAX_SUBMISSIONS_PER_CAMPAIGN = 500;
export const MAX_CAMPAIGNS_PER_REVIEWER = 20;
/** "uploading" rows older than this are abandoned and deleted on every upload start. */
export const STALE_UPLOAD_MS = 60 * 60 * 1000;

/**
 * The client's address as seen by the CDN. CloudFront appends the viewer's address to X-Forwarded-For, so the
 * entries a client sends itself come first: prefer CloudFront-Viewer-Address, else the LAST X-Forwarded-For entry
 * (the one the edge added), never the first (spoofable).
 */
export function clientIp(h: { get(name: string): string | null }): string {
  const viewer = h.get("cloudfront-viewer-address");
  if (viewer) return viewer.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  const xff = (h.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return xff.at(-1) ?? "unknown";
}

/** HMAC-SHA256 of the address with a server-side secret; the raw address is never stored. */
export function hashIp(ip: string, secret: string | undefined): string {
  if (!secret || secret.length < 16) throw new Error("IP_HASH_SECRET is not set (at least 16 characters)");
  return createHmac("sha256", secret).update(ip).digest("hex");
}

/** True for a database limit error (SQLSTATE PT429, which the Data API answers with HTTP 429). */
export function isLimitError(e: { code?: string; status?: number; message?: string } | null | undefined): boolean {
  return !!e && (e.code === "PT429" || e.status === 429);
}

/** The 429 response for a limit error, with the database's plain message. */
export function limitResponse(e: { message?: string } | null | undefined): Response {
  return Response.json({ error: e?.message || "Too many requests. Please try again later." }, { status: 429, headers: { "retry-after": "3600" } });
}
