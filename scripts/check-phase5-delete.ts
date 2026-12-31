/**
 * Phase 5 step 4, PREVIEW only: deleting a campaign removes its proof, its image and its saved AI result.
 * Creates ONE new throwaway campaign as reviewer A (name "Phase 5 delete test <time>"), uploads one demo proof through
 * the contributor route, gives it a saved AI result by copying an existing saved reading of reviewer A (written as
 * service_role, like the route does; NO Bedrock call), checks that all three exist, deletes that campaign (and only
 * that one, by the id created in this run) through the app's delete route, and checks that all three are gone.
 * Same environment variables as scripts/check-phase2.ts (APP_URL, AMPLIFY_BACKEND_URL, AMPLIFY_BACKEND_PUBLISHABLE_KEY,
 * ACCOUNTS_FILE, BUCKET) plus AWS credentials for the preview backend (service_role) and the preview bucket.
 *
 *   npx tsx scripts/check-phase5-delete.ts
 */
import { readFileSync } from "node:fs";
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { HeadObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";

const env = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} is not set`); return v; };
const URL_ = env("AMPLIFY_BACKEND_URL"), KEY = env("AMPLIFY_BACKEND_PUBLISHABLE_KEY"), APP = env("APP_URL").replace(/\/$/, ""), BUCKET = env("BUCKET");
if (!APP.includes("preview")) throw new Error("preview only");
const acc = Object.fromEntries(readFileSync(env("ACCOUNTS_FILE"), "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
const admin = createClient(URL_, { awsCredentialsProvider: fromNodeProviderChain() });
const s3 = new S3Client({ region: process.env.AWS_REGION ?? "eu-north-1" });

let pass = 0, failN = 0;
function check(name: string, ok: boolean, detail = "") {
  ok ? pass++ : failN++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}
const count = async (table: string, col: string, val: string) => {
  const { count: n, error } = await admin.from(table).select(col, { count: "exact", head: true }).eq(col, val);
  if (error) throw new Error(`count ${table}: ${error.code}`);
  return n as number;
};
const headStatus = async (key: string) => {
  try { await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key })); return 200; } catch (e) { return (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode ?? 0; }
};
const prefixCount = async (prefix: string) => (await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix }))).KeyCount ?? 0;

async function main() {
  const c = createClient(URL_, KEY);
  const si = await c.auth.signIn.email({ email: acc.A_EMAIL!, password: acc.A_PASSWORD! });
  if (si.error) throw new Error(`sign-in failed: ${si.error.code}`);
  const jwt = (await c.auth.getSession()).data.session!.access_token as string;
  const usageBefore = (await admin.from("ai_check_usage").select("id", { count: "exact", head: true })).count;

  // an existing saved reading of reviewer A (read with A's own token, RLS) to copy: no model call
  const { data: src, error: se } = await c.from("rule_checks").select("reading, model_id, input_tokens, output_tokens").limit(1).single();
  if (se || !src) throw new Error(`no saved reading to reuse: ${se?.code}`);

  const name = `Phase 5 delete test ${new Date().toISOString().slice(0, 16)}`;
  const { data: camp, error: ce } = await c.from("campaigns").insert({ name, rules: "throwaway", ends_at: "2027-12-31" }).select("id, name").single();
  if (ce || !camp) throw new Error(`create campaign: ${ce?.code}`);
  const CID = camp.id as string;
  console.log(`created throwaway campaign ${CID} ("${name}")`);
  try {
    // one proof through the contributor route
    const bytes = readFileSync("public/demo/d001.jpg");
    const r = await fetch(`${APP}/api/public/submissions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ campaignId: CID, name: "Throwaway", handle: "@demo_throwaway", proofUrl: "https://x.com/test/status/1", contentType: "image/jpeg", size: bytes.length }) });
    const j = (await r.json()) as { submissionId: string; upload: { url: string; headers: Record<string, string> } };
    const put = await fetch(j.upload.url, { method: "PUT", headers: j.upload.headers, body: bytes });
    const done = await fetch(`${APP}/api/public/submissions/${j.submissionId}/complete`, { method: "POST" });
    const SID = j.submissionId;
    check("proof uploaded through the contributor route", r.status === 200 && put.status === 200 && done.status === 200, `${r.status}/${put.status}/${done.status}`);
    // saved AI result, written as service_role the way the route saves one
    const ins = await admin.from("rule_checks").insert({ submission_id: SID, campaign_id: CID, reading: src.reading, model_id: src.model_id, input_tokens: src.input_tokens, output_tokens: src.output_tokens });
    check("saved AI result added (copied reading, no model call)", !ins.error, ins.error?.code ?? "");
    const key = `c/${CID}/${SID}`;
    const g = await fetch(`${APP}/api/reviewer/rules-check?submissionId=${SID}`, { headers: { authorization: `Bearer ${jwt}` } });
    const gj = (await g.json()) as { saved?: boolean };
    check("before: the route returns the saved AI result", g.status === 200 && gj.saved === true, String(g.status));
    check("before: 1 proof row", (await count("submissions", "campaign_id", CID)) === 1);
    check("before: 1 saved AI result", (await count("rule_checks", "submission_id", SID)) === 1);
    check("before: the image is in the bucket", (await headStatus(key)) === 200);

    // delete this campaign (only this id) through the app's route
    const del = await fetch(`${APP}/api/reviewer/campaigns/${CID}`, { method: "DELETE", headers: { authorization: `Bearer ${jwt}` } });
    const dj = (await del.json()) as { imagesDeleted?: number; imagesLeft?: number };
    check("delete route 200, 1 image deleted, 0 left", del.status === 200 && dj.imagesDeleted === 1 && dj.imagesLeft === 0, JSON.stringify(dj));
    check("after: campaign row gone", (await count("campaigns", "id", CID)) === 0);
    check("after: proof row gone", (await count("submissions", "id", SID)) === 0);
    check("after: fingerprint row gone", (await count("fingerprints", "submission_id", SID)) === 0);
    check("after: saved AI result gone", (await count("rule_checks", "submission_id", SID)) === 0 && (await count("rule_checks", "campaign_id", CID)) === 0);
    check("after: image gone (HEAD 404, 0 objects under the campaign prefix)", (await headStatus(key)) === 404 && (await prefixCount(`c/${CID}/`)) === 0);
    const g2 = await fetch(`${APP}/api/reviewer/rules-check?submissionId=${SID}`, { headers: { authorization: `Bearer ${jwt}` } });
    check("after: the route answers 404 for the deleted proof", g2.status === 404, String(g2.status));
    const usageAfter = (await admin.from("ai_check_usage").select("id", { count: "exact", head: true })).count;
    check("no AI usage recorded (no model call)", usageAfter === usageBefore, `${usageBefore} -> ${usageAfter}`);
  } finally {
    const left = await count("campaigns", "id", CID);
    if (left) console.log(`NOTE  throwaway campaign ${CID} still exists`);
  }
  console.log(`\n${pass} passed, ${failN} failed`);
  process.exit(failN ? 1 : 0);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
