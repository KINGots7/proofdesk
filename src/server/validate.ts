/**
 * Phase 2 upload rules, pure (no AWS imports) so they are unit-tested. Used by the server routes before a presigned
 * PUT link is handed out, and again after the upload (size, declared type and the file's first bytes).
 */
export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type AllowedImageType = (typeof ALLOWED_IMAGE_TYPES)[number];
/** Largest proof screenshot accepted (10 MB; phone screenshots are 0.2-4 MB). Also a check constraint in the table. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** Lifetime of presigned PUT (upload) and GET (reviewer view) links, in seconds. */
export const PUT_URL_SECONDS = 120;
export const GET_URL_SECONDS = 300;
/** The browser refreshes GET links this long after receiving them, well before they expire (Phase 3A). */
export const GET_URL_REFRESH_MS = 240_000;

/** Headers the browser must send with the presigned PUT (all are signed). */
export const putHeaders = (contentType: string): Record<string, string> => ({ "Content-Type": contentType, "If-None-Match": "*" });

export interface UploadRequest {
  campaignId: string;
  name: string;
  handle: string;
  proofUrl: string;
  contentType: string;
  size: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === "string" && UUID.test(s);

/** Validate a contributor's upload request; returns the cleaned request or an error message (shown to the contributor). */
export function validateUploadRequest(body: unknown): { ok: true; value: UploadRequest } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Invalid request" };
  const b = body as Record<string, unknown>;
  const str = (k: string, max: number) => (typeof b[k] === "string" ? (b[k] as string).trim().slice(0, max) : "");
  if (!isUuid(b.campaignId)) return { ok: false, error: "Campaign not found" };
  const contentType = str("contentType", 50).toLowerCase();
  if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(contentType)) return { ok: false, error: "Only JPEG, PNG or WebP screenshots are accepted" };
  const size = b.size;
  if (typeof size !== "number" || !Number.isInteger(size) || size <= 0) return { ok: false, error: "Invalid file size" };
  if (size > MAX_IMAGE_BYTES) return { ok: false, error: `The screenshot is too large (max ${MAX_IMAGE_BYTES / 1024 / 1024} MB)` };
  const handle = str("handle", 100);
  if (!handle) return { ok: false, error: "Your X handle is required" };
  const proofUrl = str("proofUrl", 500);
  if (proofUrl && !/^https:\/\/\S+$/i.test(proofUrl)) return { ok: false, error: "The proof link must start with https://" };
  return { ok: true, value: { campaignId: b.campaignId, name: str("name", 200), handle, proofUrl, contentType, size } };
}

/** Image type from the file's first bytes (magic numbers), or null when it is not JPEG, PNG or WebP. */
export function sniffImageType(head: Uint8Array): AllowedImageType | null {
  const at = (i: number, bytes: number[]) => bytes.every((v, k) => head[i + k] === v);
  if (at(0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return "image/webp";
  return null;
}

/** S3 key of a proof image. Built from ids only (never from client input), so a key cannot point into another campaign. */
export const imageKey = (campaignId: string, submissionId: string) => `c/${campaignId}/${submissionId}`;
export const campaignPrefix = (campaignId: string) => `c/${campaignId}/`;

/** What a contributor may see of their submission: flags are internal, so "flagged" shows as "pending". */
export function contributorView(status: string): string {
  return status === "flagged" ? "pending" : status;
}

/** Bearer token from an Authorization header, or null. */
export function bearer(h: string | null): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(h ?? "");
  return m ? m[1]! : null;
}

/** "@handle" from a handle or an x.com / twitter.com profile link (same as the app's normaliseHandle). */
export function normaliseHandleForServer(h: string): string {
  const t = h.trim().replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, "").replace(/^@/, "");
  return t ? `@${t}` : "";
}

/**
 * A campaign has ended once its end date (UTC) is over: it accepts proofs until 23:59:59 UTC on `ends_at`. Shared by
 * the upload route (410 after the end) and the contributor's status page (redo fix: no "Submit a new proof" after it).
 */
export function campaignHasEnded(endsAt: string, now = Date.now()): boolean {
  return new Date(`${endsAt}T23:59:59Z`).getTime() < now;
}
