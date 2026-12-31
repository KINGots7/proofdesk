/**
 * Phase 3A check against the deployed PREVIEW environment (never production). Same environment variables as
 * scripts/check-phase2.ts, plus AWS credentials allowed to connect to the preview backend as service_role (used only to
 * backdate a test row, bulk-insert test rows and reset the upload-start counter). Passwords are never printed.
 *
 *   npx tsx scripts/check-phase3a.ts [--with-expiry]
 *
 * Items: 1 cloud-only campaign creation and homepage text; 2 limits (60 starts/hour per hashed address (Phase 3B; was 10), 500
 * submissions per campaign, 20 campaigns per reviewer) enforced in Postgres with a clear 429; 3 single-use PUT
 * (If-None-Match: *); 4 image links (fresh link works; with --with-expiry an old link fails after 300 s); 5 stale
 * "uploading" rows deleted on upload start, and upload-start records older than 1 hour deleted on
 * every start even with no stale rows (Phase 3B); 6 /api/health. Every test campaign is deleted at the end.
 */
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";

const env = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} is not set`); return v; };
const URL_ = env("AMPLIFY_BACKEND_URL"), KEY = env("AMPLIFY_BACKEND_PUBLISHABLE_KEY"), APP = env("APP_URL").replace(/\/$/, "");
const acc = Object.fromEntries(readFileSync(env("ACCOUNTS_FILE"), "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
const withExpiry = process.argv.includes("--with-expiry");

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
const resetStarts = async () => { const { error } = await admin.from("upload_starts").delete().gte("id", 0); if (error) throw new Error(`reset upload_starts: ${error.code}`); };

async function start(campaignId: string, size: number, extraHeaders: Record<string, string> = {}) {
  const r = await fetch(`${APP}/api/public/submissions`, { method: "POST", headers: { "content-type": "application/json", ...extraHeaders }, body: JSON.stringify({ campaignId, name: "Test Contributor", handle: "@test_contributor", proofUrl: "", contentType: "image/jpeg", size }) });
  const j = (await r.json()) as { submissionId?: string; upload?: { url: string; headers: Record<string, string> }; error?: string };
  return { status: r.status, ...j };
}

async function main() {
  const A = await signIn(acc.A_EMAIL!, acc.A_PASSWORD!);
  const B = await signIn(acc.B_EMAIL!, acc.B_PASSWORD!);
  await resetStarts();
  const made: { who: typeof A; id: string }[] = [];
  const mk = async (who: typeof A, name: string) => {
    const r = await who.c.from("campaigns").insert({ name, rules: "test", ends_at: "2027-12-31" }).select("id").single();
    if (r.error) throw new Error(`create campaign: ${r.error.code}`);
    made.push({ who, id: r.data!.id as string });
    return r.data!.id as string;
  };

  // --- item 6: health
  const h = await fetch(`${APP}/api/health`);
  const hj = (await h.json()) as { ok?: boolean; db?: string };
  check("6: /api/health 200 with one database read ok", h.status === 200 && hj.ok === true && hj.db === "ok", JSON.stringify(hj));

  // --- item 1: create a campaign = sign in, then cloud
  const home = await (await fetch(`${APP}/`)).text();
  check("1: homepage 'Create a campaign' links to /cloud", /href="\/cloud"[^>]*>Create a campaign/.test(home));
  check("1: homepage no longer says data stays in this browser", !/stays in this browser/i.test(home));
  check("1: no link to /new on the homepage", !/href="\/new"/.test(home));
  const nw = await fetch(`${APP}/new`, { redirect: "manual" });
  const nwBody = nw.status === 200 ? await nw.text() : "";
  check("1: /new redirects to /cloud (no local creation form)", ([307, 308].includes(nw.status) && /\/cloud$/.test(nw.headers.get("location") ?? "")) || (nw.status === 200 && /\/cloud/.test(nwBody) && !/Campaign name/.test(nwBody)), `${nw.status} ${nw.headers.get("location") ?? ""}`);
  check("1: the static demo still loads", (await fetch(`${APP}/demo`)).status === 200 && (await fetch(`${APP}/demo/demo.json`)).status === 200);

  // --- item 3: one upload per link
  const CA = await mk(A, "Phase 3A test A");
  const img = readFileSync("public/demo/d005.jpg");
  const s1 = await start(CA, img.length);
  check("3: upload link asks for If-None-Match: *", s1.upload?.headers["If-None-Match"] === "*" && /if-none-match/i.test(decodeURIComponent(s1.upload?.url ?? "")));
  const noHdr = await fetch(s1.upload!.url, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: img });
  check("3: PUT without the signed If-None-Match header refused (403)", noHdr.status === 403, String(noHdr.status));
  const p1 = await fetch(s1.upload!.url, { method: "PUT", headers: s1.upload!.headers, body: img });
  check("3: first PUT 200", p1.status === 200, String(p1.status));
  const p2 = await fetch(s1.upload!.url, { method: "PUT", headers: s1.upload!.headers, body: img });
  check("3: second PUT to the same link fails (412 PreconditionFailed)", p2.status === 412, String(p2.status));
  const done = await fetch(`${APP}/api/public/submissions/${s1.submissionId}/complete`, { method: "POST" });
  check("3: complete 200 after the single upload", done.status === 200, String(done.status));
  // CORS preflight from the preview origin allows if-none-match
  const opt = await fetch(s1.upload!.url, { method: "OPTIONS", headers: { origin: APP, "access-control-request-method": "PUT", "access-control-request-headers": "content-type,if-none-match" } });
  check("3: S3 CORS preflight allows if-none-match from the preview origin", opt.status === 200 && /if-none-match/i.test(opt.headers.get("access-control-allow-headers") ?? ""), `${opt.status} ${opt.headers.get("access-control-allow-headers")}`);

  // --- item 4: image links
  const links = await fetch(`${APP}/api/reviewer/images`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${A.jwt}` }, body: JSON.stringify({ ids: [s1.submissionId] }) });
  const lu = ((await links.json()) as { urls: Record<string, string> }).urls[s1.submissionId!]!;
  check("4: GET link lasts 300 s (the browser refreshes after 240 s)", /X-Amz-Expires=300\b/.test(lu));
  const g = await fetch(lu);
  check("4: fresh GET link downloads the proof (byte-identical)", g.status === 200 && Buffer.from(await g.arrayBuffer()).equals(img));

  // --- item 5: stale "uploading" rows deleted on upload start
  const old = new Date(Date.now() - 61 * 60_000).toISOString(), recent = new Date(Date.now() - 10 * 60_000).toISOString();
  const ins = await admin.from("submissions").insert([
    { campaign_id: CA, name: "stale", handle: "@stale", image_type: "image/jpeg", image_size: 1, status: "uploading", submitted_at: old },
    { campaign_id: CA, name: "recent", handle: "@recent", image_type: "image/jpeg", image_size: 1, status: "uploading", submitted_at: recent },
    { campaign_id: CA, name: "old-pending", handle: "@oldpending", image_type: "image/jpeg", image_size: 1, status: "pending", submitted_at: old },
  ]).select("id, name");
  check("5: test rows inserted (service_role)", !ins.error && ins.data?.length === 3, code(ins.error));
  const byName = Object.fromEntries((ins.data ?? []).map((r) => [r.name, r.id as string]));
  const s5 = await start(CA, 1000);
  check("5: upload start 200", s5.status === 200, String(s5.status));
  const after = await admin.from("submissions").select("id").in("id", Object.values(byName));
  const left = new Set((after.data ?? []).map((r) => r.id as string));
  check("5: 'uploading' row older than 1 hour deleted", !left.has(byName.stale!));
  check("5: 'uploading' row 10 minutes old kept", left.has(byName.recent!));
  check("5: old row that is not 'uploading' kept", left.has(byName["old-pending"]!));
  // Phase 3B: with NO stale "uploading" rows left, a start still deletes upload_starts older than 1 hour.
  const staleLeft = await admin.from("submissions").select("id").eq("status", "uploading").lt("submitted_at", new Date(Date.now() - 60 * 60_000).toISOString());
  check("5b: no stale 'uploading' rows before this start", !staleLeft.error && (staleLeft.data?.length ?? -1) === 0, `${staleLeft.data?.length}`);
  const oldStart = await admin.from("upload_starts").insert({ ip_hash: "0".repeat(64), created_at: old }).select("id").single();
  const freshStart = await admin.from("upload_starts").insert({ ip_hash: "1".repeat(64) }).select("id").single();
  check("5b: backdated (61 min) and fresh upload-start rows inserted (service_role)", !oldStart.error && !freshStart.error, `${code(oldStart.error)} ${code(freshStart.error)}`);
  const s5b = await start(CA, 1000);
  check("5b: upload start 200", s5b.status === 200, String(s5b.status));
  const startsLeft = await admin.from("upload_starts").select("id").in("id", [oldStart.data?.id, freshStart.data?.id]);
  const sl = new Set((startsLeft.data ?? []).map((r) => r.id));
  check("5b: upload-start row older than 1 hour deleted with no stale uploads", !sl.has(oldStart.data?.id));
  check("5b: recent upload-start row kept", sl.has(freshStart.data?.id));

  // --- item 2: 500 submissions per campaign
  const CF = await mk(A, "Phase 3A full campaign");
  for (let i = 0; i < 500; i += 250) {
    const rows = Array.from({ length: 250 }, (_, k) => ({ campaign_id: CF, name: `bulk ${i + k}`, handle: "@bulk", image_type: "image/png", image_size: 1, status: "pending" }));
    const r = await admin.from("submissions").insert(rows);
    if (r.error) throw new Error(`bulk insert: ${r.error.code}`);
  }
  const over = await admin.from("submissions").insert({ campaign_id: CF, name: "501", handle: "@x", image_type: "image/png", image_size: 1, status: "pending" });
  check("2: database refuses the 501st submission even for service_role (PT429)", over.error?.code === "PT429", `${code(over.error)} ${over.status}`);
  const full = await start(CF, 1000);
  check("2: upload start to a full campaign: 429 with a clear message", full.status === 429 && /500 submissions/.test(full.error ?? ""), `${full.status} ${full.error}`);

  // --- item 2: 20 campaigns per reviewer (B)
  const bHas = (await B.c.from("campaigns").select("id")).data?.length ?? 0;
  for (let i = bHas; i < 20; i++) await mk(B, `Phase 3A B ${i}`);
  const b21 = await B.c.from("campaigns").insert({ name: "one too many", rules: "", ends_at: "2027-12-31" }).select("id");
  check("2: reviewer's 21st campaign refused by the database (PT429, HTTP 429)", b21.error?.code === "PT429" && b21.status === 429, `${code(b21.error)} ${b21.status}`);
  check("2: the message is clear", /20 campaigns/.test(b21.error?.message ?? ""), b21.error?.message ?? "");
  const aOk = await A.c.from("campaigns").insert({ name: "A still can", rules: "", ends_at: "2027-12-31" }).select("id").single();
  check("2: the limit is per reviewer (A can still create)", !aOk.error);
  if (aOk.data) made.push({ who: A, id: aOk.data.id as string });

  // --- item 2: 60 upload starts per hashed address per hour (Phase 3B; was 10)
  await resetStarts();
  const st: number[] = [];
  for (let i = 0; i < 60; i++) st.push((await start(CA, 1000)).status);
  check("2: 60 upload starts in an hour accepted", st.every((s) => s === 200), st.filter((s) => s !== 200).join(",") || "all 200");
  const over60 = await start(CA, 1000);
  check("2: 61st upload start: 429 with a clear message", over60.status === 429 && /at most 60 an hour/.test(over60.error ?? ""), `${over60.status} ${over60.error}`);
  // A made-up X-Forwarded-For is never the key (the server uses CloudFront-Viewer-Address). Checked from the stored
  // hashes, because this machine's outbound address rotates between connections (so "still 429" is not reliable).
  await start(CA, 1000, { "x-forwarded-for": "203.0.113.99" });
  const stored = await admin.from("upload_starts").select("ip_hash");
  const hashes = (stored.data ?? []).map((r) => r.ip_hash as string);
  check("2: only HMAC hashes stored (64 hex, no raw address)", hashes.length >= 61 && hashes.every((x) => /^[0-9a-f]{64}$/.test(x)), `${hashes.length} rows`);
  const secretFile = process.env.IP_HASH_SECRET_FILE;
  if (secretFile) {
    const spoofHash = createHmac("sha256", readFileSync(secretFile, "utf8")).update("203.0.113.99").digest("hex");
    check("2: a made-up X-Forwarded-For value is never used as the key", !hashes.includes(spoofHash));
  }
  const anonStarts = await createClient(URL_, KEY).from("upload_starts").select("ip_hash");
  check("2: anonymous cannot read upload_starts", !!anonStarts.error, code(anonStarts.error));
  const aStarts = await A.c.from("upload_starts").select("ip_hash");
  check("2: reviewers cannot read upload_starts", !!aStarts.error, code(aStarts.error));
  await resetStarts();

  if (withExpiry) {
    console.log("waiting 305 s for the GET link to expire…");
    await new Promise((r) => setTimeout(r, 305_000));
    const late = await fetch(lu);
    check("4: a GET link older than 300 s is refused (why the browser refreshes at 240 s)", late.status === 403, String(late.status));
  }

  // --- cleanup through the app's delete route
  let delOk = true;
  for (const m of made) {
    const r = await fetch(`${APP}/api/reviewer/campaigns/${m.id}`, { method: "DELETE", headers: { authorization: `Bearer ${m.who.jwt}` } });
    if (r.status !== 200) delOk = false;
  }
  check(`cleanup: ${made.length} test campaigns deleted through the route`, delOk);
  console.log(`\n${pass} passed, ${failN} failed`);
  process.exitCode = failN ? 1 : 0;
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
