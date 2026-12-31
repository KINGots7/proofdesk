/** Phase 2: the private proof-image bucket (S3 integration: BUCKET_NAME / BUCKET_REGION). Server-side only. */
import { DeleteObjectsCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { GET_URL_SECONDS, PUT_URL_SECONDS, putHeaders } from "./validate";

let client: S3Client | null = null;
function s3() {
  client ??= new S3Client({ region: process.env.BUCKET_REGION || process.env.AWS_REGION || "eu-north-1" });
  return client;
}
function bucket() {
  const b = process.env.BUCKET_NAME;
  if (!b) throw new Error("BUCKET_NAME is not set (S3 integration not connected)");
  return b;
}

/**
 * Short-lived presigned PUT link. Content-Type, Content-Length and If-None-Match: * are part of the signature, so S3
 * refuses an upload with another type or another size (403 SignatureDoesNotMatch), and a second PUT to the same key
 * (412 PreconditionFailed): each link uploads once only. The bucket's CORS allows the if-none-match header.
 */
export async function presignPut(key: string, contentType: string, size: number): Promise<{ url: string; headers: Record<string, string> }> {
  const cmd = new PutObjectCommand({ Bucket: bucket(), Key: key, ContentType: contentType, ContentLength: size, IfNoneMatch: "*" });
  const url = await getSignedUrl(s3(), cmd, { expiresIn: PUT_URL_SECONDS, signableHeaders: new Set(["content-type", "content-length", "if-none-match"]) });
  return { url, headers: putHeaders(contentType) };
}

export async function presignGet(key: string): Promise<string> {
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn: GET_URL_SECONDS });
}

export async function headObject(key: string): Promise<{ size: number; contentType: string } | null> {
  try {
    const r = await s3().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
    return { size: Number(r.ContentLength ?? 0), contentType: r.ContentType ?? "" };
  } catch (e) {
    if ((e as { name?: string }).name === "NotFound" || (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
    throw e;
  }
}

export async function readHead(key: string, n = 16): Promise<Uint8Array> {
  const r = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key, Range: `bytes=0-${n - 1}` }));
  return new Uint8Array(await r.Body!.transformToByteArray());
}

export async function deleteObject(key: string): Promise<void> {
  await s3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
}

/** Delete every object under a prefix (a campaign's images); returns how many were deleted. */
export async function deletePrefix(prefix: string): Promise<number> {
  let deleted = 0;
  let token: string | undefined;
  do {
    const page = await s3().send(new ListObjectsV2Command({ Bucket: bucket(), Prefix: prefix, ContinuationToken: token }));
    const keys = (page.Contents ?? []).map((o) => ({ Key: o.Key! }));
    if (keys.length) {
      const r = await s3().send(new DeleteObjectsCommand({ Bucket: bucket(), Delete: { Objects: keys, Quiet: true } }));
      if (r.Errors?.length) throw new Error(`S3 refused to delete ${r.Errors.length} object(s): ${r.Errors[0]!.Code}`);
      deleted += keys.length;
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return deleted;
}

export async function countPrefix(prefix: string): Promise<number> {
  const page = await s3().send(new ListObjectsV2Command({ Bucket: bucket(), Prefix: prefix, MaxKeys: 1000 }));
  return page.KeyCount ?? 0;
}

/** Phase 4: the whole object (a proof image, at most MAX_IMAGE_BYTES by the upload rules), for the AI rule check. */
export async function readObject(key: string, maxBytes: number): Promise<Uint8Array> {
  const r = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  if (Number(r.ContentLength ?? 0) > maxBytes) throw new Error("The image is larger than allowed");
  return new Uint8Array(await r.Body!.transformToByteArray());
}
