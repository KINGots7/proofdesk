/**
 * Phase 4 check against the deployed PREVIEW environment (never production): "Check rules" ownership, saved results,
 * row level security on the new tables, the Must include column, the AI-check limits (enforced in Postgres) and that a
 * proof's status never changes. Same environment variables as scripts/check-phase2.ts, plus AWS credentials allowed to
 * connect to the preview backend as service_role (used only to count usage rows and to add and remove synthetic usage
 * rows for the limit checks; no model call is made for them). No campaign is deleted (standing rule): the test campaign
 * is kept and its id printed.
 *
 *   npx tsx scripts/check-phase4.ts            # makes 1 real Bedrock call (proof #1's first check)
 *   npx tsx scripts/check-phase4.ts --reuse <campaign>,<proof1>,<proof2>   # rerun on the kept campaign: no model call
 */
import { readFileSync } from "node:fs";
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";

const env = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} is not set`); return v; };
const URL_ = env("AMPLIFY_BACKEND_URL"), KEY = env("AMPLIFY_BACKEND_PUBLISHABLE_KEY"), APP = env("APP_URL").replace(/\/$/, "");
const acc = Object.fromEntries(readFileSync(env("ACCOUNTS_FILE"), "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
const SYNTH = "00000000-0000-4000-8000-0000000000f4"; // submission_id of synthetic usage rows (limit checks only)

let pass = 0, failN = 0;
function check(name: string, ok: boolean, detail = "") {
  ok ? pass++ : failN++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}
const code = (e: { code?: string } | null) => e?.code ?? "none";

async function signIn(email: string, password: string) {
  const c = createClient(URL_, KEY);
  const r = await c.auth.signIn.email({ email, password });
  if (r.error) throw new Error(`sign-in failed for reviewer ${email.split("@")[0]}: ${r.error.code}`);
  const { data } = await c.auth.getSession();
  return { c, jwt: data.session!.access_token as string, id: data.session!.user.id as string };
}
const admin = createClient(URL_, { awsCredentialsProvider: fromNodeProviderChain() });

async function upload(campaignId: string, file: string, handle: string) {
  const bytes = readFileSync(file);
  const r = await fetch(`${APP}/api/public/submissions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ campaignId, name: "Test Contributor", handle, proofUrl: "https://x.com/test/status/1", contentType: "image/jpeg", size: bytes.length }) });
  const j = (await r.json()) as { submissionId: string; upload: { url: string; headers: Record<string, string> } };
  const put = await fetch(j.upload.url, { method: "PUT", headers: j.upload.headers, body: bytes });
  const done = await fetch(`${APP}/api/public/submissions/${j.submissionId}/complete`, { method: "POST" });
  return { id: j.submissionId, ok: r.status === 200 && put.status === 200 && done.status === 200 };
}
const post = async (jwt: string | null, submissionId: string) => {
  const r = await fetch(`${APP}/api/reviewer/rules-check`, { method: "POST", headers: { "content-type": "application/json", ...(jwt ? { authorization: `Bearer ${jwt}` } : {}) }, body: JSON.stringify({ submissionId }) });
  return { status: r.status, j: (await r.json().catch(() => ({}))) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const get = async (jwt: string | null, submissionId: string) => {
  const r = await fetch(`${APP}/api/reviewer/rules-check?submissionId=${submissionId}`, { headers: jwt ? { authorization: `Bearer ${jwt}` } : {} });
  return { status: r.status, j: (await r.json().catch(() => ({}))) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const usage = async (filter: (q: any) => any = (q) => q) => { // eslint-disable-line @typescript-eslint/no-explicit-any
  const { count, error } = await filter(admin.from("ai_check_usage").select("id", { count: "exact", head: true }));
  if (error) throw new Error(`count usage: ${error.code}`);
  return count as number;
};
const dayStart = () => new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z").toISOString();
/** n synthetic usage rows; owner "<prefix>-<k>" with at most 40 rows per owner unless `one` (the per-reviewer limit is 50). */
async function addSynthetic(n: number, owner: string, createdAt?: string, one = false) {
  for (let i = 0; i < n; i += 500) {
    const rows = Array.from({ length: Math.min(500, n - i) }, (_, k) => ({ owner_id: one ? owner : `${owner}-${Math.floor((i + k) / 40)}`, submission_id: SYNTH, ...(createdAt ? { created_at: createdAt } : {}) }));
    const { error } = await admin.from("ai_check_usage").insert(rows);
    if (error) throw new Error(`synthetic usage: ${error.code} ${error.message}`);
  }
}
const removeSynthetic = async () => { const { error } = await admin.from("ai_check_usage").delete().eq("submission_id", SYNTH); if (error) throw new Error(`cleanup: ${error.code}`); };

async function main() {
  const A = await signIn(acc.A_EMAIL!, acc.A_PASSWORD!);
  const B = await signIn(acc.B_EMAIL!, acc.B_PASSWORD!);
  const anon = createClient(URL_, KEY);
  await removeSynthetic();

  const reuse = process.argv.includes("--reuse") ? process.argv[process.argv.indexOf("--reuse") + 1]!.split(",") : null;
  // --- Must include column
  const bad = await A.c.from("campaigns").insert({ name: "P4 bad", ends_at: "2027-12-31", must_include: ["not a tag"] }).select("id");
  check("Must include refuses an item that is not @handle or #hashtag (check constraint)", !!bad.error, code(bad.error));
  const ca = reuse
    ? await A.c.from("campaigns").select("id, must_include").eq("id", reuse[0]!).single()
    : await A.c.from("campaigns").insert({ name: "Phase 4 rules test A", rules: "Post about the test vault.", ends_at: "2027-12-31", must_include: ["@fakechain_demo", "#testvault"] }).select("id, must_include").single();
  check("A creates a campaign with Must include", !ca.error && ca.data?.must_include?.length === 2, code(ca.error));
  const CA = ca.data!.id as string;
  const pub = (await (await fetch(`${APP}/api/public/campaigns/${CA}`)).json()) as { mustInclude?: string[] };
  check("submission page data shows Must include", pub.mustInclude?.join(" ") === "@fakechain_demo #testvault");
  const bUpd = await B.c.from("campaigns").update({ must_include: ["#hijack"] }).eq("id", CA).select("id");
  check("B cannot change A's Must include", !bUpd.error && bUpd.data?.length === 0, code(bUpd.error));

  // --- proofs: #1 an honest proof (rules30 r03, author = submitted), #2 a second proof for the limit check
  const labels = JSON.parse(readFileSync("eval/rules30/labels.json", "utf8")) as { labels: { id: string; submittedHandle: string }[] };
  const r03 = labels.labels.find((l) => l.id === "r03")!;
  const p1 = reuse ? { id: reuse[1]!, ok: true } : await upload(CA, "eval/rules30/images/r03.jpg", r03.submittedHandle);
  const p2 = reuse ? { id: reuse[2]!, ok: true } : await upload(CA, "eval/rules30/images/r05.jpg", labels.labels.find((l) => l.id === "r05")!.submittedHandle);
  check("two contributor uploads into A's campaign", p1.ok && p2.ok);
  const statusOf = async (id: string) => (await A.c.from("submissions").select("status").eq("id", id).single()).data?.status as string;
  const before = await statusOf(p1.id);

  // --- ownership and anonymous
  const u0 = await usage();
  check("anonymous POST gets 401", (await post(null, p1.id)).status === 401);
  check("anonymous GET gets 401", (await get(null, p1.id)).status === 401);
  check("B (not the owner) POST gets 404", (await post(B.jwt, p1.id)).status === 404);
  check("B (not the owner) GET gets 404", (await get(B.jwt, p1.id)).status === 404);
  check("invalid id gets 400", (await post(A.jwt, "not-a-uuid")).status === 400);
  check("no usage counted for refused requests", (await usage()) === u0, `${u0} -> ${await usage()}`);
  if (!reuse) check("A's GET before any check: not saved, no model call", (await get(A.jwt, p1.id)).j.saved === false);
  else check("A's GET on the kept proof #2: not saved", (await get(A.jwt, p2.id)).j.saved === false);

  // --- first check (1 real model call), then saved
  const t0 = Date.now();
  const first = await post(A.jwt, p1.id);
  const ms = Date.now() - t0;
  check(reuse ? "A's Check rules on the kept proof: 200, saved result (reused run, no model call)" : "A's first Check rules: 200, read and saved", first.status === 200 && first.j.saved === true && first.j.cached === !!reuse, `${first.status} ${first.j.error ?? ""} ${ms} ms`);
  console.log(`      reading: author ${first.j.reading?.postAuthorHandle}, overall ${first.j.result?.overall}, tokens ${first.j.inputTokens}/${first.j.outputTokens}`);
  const inc = reuse ? 0 : 1;
  check(reuse ? "no usage counted for a saved result" : "usage counted once", (await usage()) === u0 + inc);
  const again = await post(A.jwt, p1.id);
  check("second Check rules returns the saved result (no model call, no usage)", again.status === 200 && again.j.cached === true && (await usage()) === u0 + inc);
  const g = await get(A.jwt, p1.id);
  check("A's GET returns the saved result", g.status === 200 && g.j.saved === true && g.j.result?.overall === first.j.result?.overall);
  check("proof status unchanged by Check rules", (await statusOf(p1.id)) === before, `${before} -> ${await statusOf(p1.id)}`);

  // --- RLS on the new tables
  const aRows = await A.c.from("rule_checks").select("submission_id").eq("submission_id", p1.id);
  check("A can read A's saved reading", !aRows.error && aRows.data?.length === 1, code(aRows.error));
  const bRows = await B.c.from("rule_checks").select("submission_id").eq("submission_id", p1.id);
  check("B cannot read A's saved reading", !bRows.error && bRows.data?.length === 0, code(bRows.error));
  const anonRows = await anon.from("rule_checks").select("submission_id");
  check("anonymous cannot read saved readings", !!anonRows.error, code(anonRows.error));
  const aIns = await A.c.from("rule_checks").insert({ submission_id: p2.id, campaign_id: CA, reading: {}, model_id: "fake" });
  check("A cannot write a reading directly (server only)", !!aIns.error, code(aIns.error));
  const aUpd = await A.c.from("rule_checks").update({ model_id: "fake" }).eq("submission_id", p1.id).select("submission_id");
  check("A cannot edit a saved reading", !!aUpd.error || aUpd.data?.length === 0, code(aUpd.error));
  for (const [who, c] of [["A", A.c], ["B", B.c], ["anonymous", anon]] as const) {
    const r = await c.from("ai_check_usage").select("id");
    const w = await c.from("ai_check_usage").insert({ owner_id: "x", submission_id: SYNTH });
    check(`${who} cannot read or write AI usage`, !!r.error && !!w.error, `${code(r.error)}/${code(w.error)}`);
  }

  // --- limits (synthetic usage rows; no model call)
  try {
    const mine = await usage((q) => q.eq("owner_id", A.id).gte("created_at", dayStart()));
    await addSynthetic(50 - mine, A.id, undefined, true);
    const over = await post(A.jwt, p2.id);
    check("reviewer limit: 51st check today answers 429 (no model call)", over.status === 429 && /50 AI rule checks/.test(over.j.error ?? ""), `${over.status} ${over.j.error}`);
    check("the refused check saved nothing", (await get(A.jwt, p2.id)).j.saved === false);
    await removeSynthetic();
    const today = await usage((q) => q.gte("created_at", dayStart()));
    await addSynthetic(200 - today, "p4-synthetic-other");
    const appDay = await admin.from("ai_check_usage").insert({ owner_id: "p4-synthetic-other2", submission_id: SYNTH });
    check("app limit: 201st check today refused (PT429)", appDay.error?.code === "PT429" && /200 AI rule checks/.test(appDay.error.message), `${code(appDay.error)} ${appDay.error?.message}`);
    const overB = await post(B.jwt, p1.id);
    check("…and B is not given another reviewer's proof meanwhile (404 before any limit)", overB.status === 404);
    await removeSynthetic();
    const all = await usage();
    await addSynthetic(2000 - all, "p4-synthetic-old", new Date(Date.now() - 3 * 86400_000).toISOString());
    const total = await admin.from("ai_check_usage").insert({ owner_id: "p4-synthetic-other3", submission_id: SYNTH });
    check("app total: 2,001st check refused (PT429)", total.error?.code === "PT429" && /2,000 AI rule checks/.test(total.error.message), `${code(total.error)} ${total.error?.message}`);
    const overTotal = await post(A.jwt, p2.id);
    check("…and the route answers 429 for it", overTotal.status === 429, `${overTotal.status} ${overTotal.j.error}`);
  } finally {
    await removeSynthetic();
    check("synthetic usage rows removed", (await usage((q) => q.eq("submission_id", SYNTH))) === 0);
  }
  console.log(`kept test campaign ${CA} (proofs ${p1.id} with a saved reading, ${p2.id} without); no campaign deleted`);
  console.log(`\n${pass} passed, ${failN} failed`);
  process.exitCode = failN ? 1 : 0;
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
