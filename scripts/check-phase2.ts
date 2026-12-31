/**
 * Phase 2 check against a deployed PREVIEW environment: row level security with two reviewer accounts and one
 * anonymous visitor, contributor upload rules (presigned PUT: type, size, expiry), the reviewer routes, and campaign
 * deletion (rows and images). Never run against production.
 *
 *   ACCOUNTS_FILE=<chmod 600 file with A_EMAIL, A_PASSWORD, B_EMAIL, B_PASSWORD lines> \
 *   AMPLIFY_BACKEND_URL=... AMPLIFY_BACKEND_PUBLISHABLE_KEY=... APP_URL=https://<preview URL> \
 *   npx tsx scripts/check-phase2.ts [--keep] [--skip-expiry] [--no-delete]
 *
 * Passwords are read from the file and never printed. Test images are synthetic (eval/demoset). Every test campaign is
 * deleted at the end through the app's delete route unless --keep (then its id is printed for the browser check).
 */
import { readFileSync } from "node:fs";
import { createClient } from "@aws-amplifygen3/backend-client-js";

const env = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} is not set`); return v; };
const URL_ = env("AMPLIFY_BACKEND_URL"), KEY = env("AMPLIFY_BACKEND_PUBLISHABLE_KEY"), APP = env("APP_URL").replace(/\/$/, "");
const acc = Object.fromEntries(readFileSync(env("ACCOUNTS_FILE"), "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
const keep = process.argv.includes("--keep");
const skipExpiry = process.argv.includes("--skip-expiry");
// Phase 4: --no-delete keeps every test campaign (standing rule: no campaign is deleted); the three deletion items are skipped
const noDelete = process.argv.includes("--no-delete");

let pass = 0, failN = 0;
const results: string[] = [];
function check(name: string, ok: boolean, detail = "") {
  ok ? pass++ : failN++;
  const line = `${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`;
  results.push(line);
  console.log(line);
}
const code = (e: { code?: string } | null) => e?.code ?? "none";

async function signIn(email: string, password: string) {
  const c = createClient(URL_, KEY);
  const r = await c.auth.signIn.email({ email, password });
  if (r.error) throw new Error(`sign-in failed for reviewer ${email.split("@")[0]}: ${r.error.code}`);
  const { data } = await c.auth.getSession();
  return { c, jwt: data.session!.access_token as string, id: data.session!.user.id as string };
}

async function upload(campaignId: string, file: string, type = "image/jpeg") {
  const bytes = readFileSync(file);
  const r = await fetch(`${APP}/api/public/submissions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ campaignId, name: "Test Contributor", handle: "@test_contributor", proofUrl: "https://x.com/test/status/1", contentType: type, size: bytes.length }) });
  const j = (await r.json()) as { submissionId: string; upload: { url: string; headers: Record<string, string> } };
  const put = await fetch(j.upload.url, { method: "PUT", headers: j.upload.headers, body: bytes });
  const done = await fetch(`${APP}/api/public/submissions/${j.submissionId}/complete`, { method: "POST" });
  return { id: j.submissionId, start: r.status, put: put.status, complete: done.status, url: j.upload.url };
}

async function main() {
  const A = await signIn(acc.A_EMAIL!, acc.A_PASSWORD!);
  const B = await signIn(acc.B_EMAIL!, acc.B_PASSWORD!);
  const anon = createClient(URL_, KEY);
  check("two different reviewer accounts", A.id !== B.id);

  // --- campaigns
  const ca = await A.c.from("campaigns").insert({ name: "RLS test A", rules: "test", ends_at: "2027-12-31" }).select("id, owner_id").single();
  const cb = await B.c.from("campaigns").insert({ name: "RLS test B", rules: "test", ends_at: "2027-12-31" }).select("id, owner_id").single();
  check("A creates a campaign (owner set by the database)", !ca.error && ca.data?.owner_id === A.id, code(ca.error));
  check("B creates a campaign", !cb.error && cb.data?.owner_id === B.id, code(cb.error));
  const CA = ca.data!.id as string, CB = cb.data!.id as string;
  const aList = await A.c.from("campaigns").select("id");
  check("A's list has A's campaign and not B's", !!aList.data?.some((r) => r.id === CA) && !aList.data?.some((r) => r.id === CB));
  const bSees = await B.c.from("campaigns").select("id").eq("id", CA);
  check("B cannot read A's campaign", !bSees.error && bSees.data?.length === 0, `rows ${bSees.data?.length}`);
  const bUpd = await B.c.from("campaigns").update({ name: "hijacked" }).eq("id", CA).select("id");
  check("B cannot update A's campaign", !bUpd.error && bUpd.data?.length === 0, `rows ${bUpd.data?.length} ${code(bUpd.error)}`);
  const bDel = await B.c.from("campaigns").delete().eq("id", CA).select("id");
  check("B cannot delete A's campaign", !bDel.error && bDel.data?.length === 0, `rows ${bDel.data?.length}`);
  const bOwner = await B.c.from("campaigns").insert({ name: "spoof", ends_at: "2027-12-31", owner_id: A.id }).select("id");
  check("B cannot create a campaign owned by A (owner_id not writable)", !!bOwner.error, code(bOwner.error));
  const aMove = await A.c.from("campaigns").update({ owner_id: B.id }).eq("id", CA).select("id");
  check("A cannot give a campaign to B (owner_id not writable)", !!aMove.error, code(aMove.error));
  const anonC = await anon.from("campaigns").select("id");
  check("anonymous cannot read campaigns", !!anonC.error && anonC.error.code === "42501", code(anonC.error));
  const anonI = await anon.from("campaigns").insert({ name: "anon", ends_at: "2027-12-31" });
  check("anonymous cannot create campaigns", !!anonI.error, code(anonI.error));

  // --- contributor upload (public routes) and its rules
  const pub = await fetch(`${APP}/api/public/campaigns/${CA}`);
  const pubJ = (await pub.json()) as Record<string, unknown>;
  // Phase 4: where the AI rule check is on (preview), the public route also returns the campaign's Must include list
  check("public campaign route returns only name, rules, endsAt (and mustInclude, Phase 4)", pub.status === 200 && ["endsAt,name,rules", "endsAt,mustInclude,name,rules"].includes(Object.keys(pubJ).sort().join()));
  const s1 = await upload(CA, "public/demo/d005.jpg");
  check("contributor upload: start 200, PUT 200, complete 200", s1.start === 200 && s1.put === 200 && s1.complete === 200, `${s1.start}/${s1.put}/${s1.complete}`);
  check("presigned PUT link expires in 120 s", /X-Amz-Expires=120\b/.test(s1.url));
  const s2 = await upload(CA, "public/demo/d005_a.jpg");
  check("second contributor upload (a copy of the first)", s2.complete === 200, `${s2.start}/${s2.put}/${s2.complete}`);
  const bad = async (body: Record<string, unknown>) => (await fetch(`${APP}/api/public/submissions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ campaignId: CA, name: "x", handle: "@x", proofUrl: "", contentType: "image/png", size: 1000, ...body }) })).status;
  check("type not allowed (image/svg+xml) refused", (await bad({ contentType: "image/svg+xml" })) === 400);
  check("type not allowed (text/html) refused", (await bad({ contentType: "text/html" })) === 400);
  check("over 10 MB refused", (await bad({ size: 10 * 1024 * 1024 + 1 })) === 400);
  check("unknown campaign refused", (await bad({ campaignId: "00000000-0000-4000-8000-000000000000" })) === 404);
  // PUT that breaks the signed type / size
  const r = await fetch(`${APP}/api/public/submissions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ campaignId: CA, name: "x", handle: "@x", proofUrl: "", contentType: "image/png", size: 1000 }) });
  const j = (await r.json()) as { submissionId: string; upload: { url: string } };
  const wrongType = await fetch(j.upload.url, { method: "PUT", headers: { "Content-Type": "text/html" }, body: new Uint8Array(1000) });
  check("PUT with another Content-Type refused by S3", wrongType.status === 403, String(wrongType.status));
  const wrongSize = await fetch(j.upload.url, { method: "PUT", headers: { "Content-Type": "image/png" }, body: new Uint8Array(5000) });
  check("PUT with another size refused by S3", wrongSize.status === 403, String(wrongSize.status));
  const okFake = await fetch(j.upload.url, { method: "PUT", headers: { "Content-Type": "image/png", "If-None-Match": "*" }, body: new Uint8Array(1000).fill(65) });
  const fakeDone = await fetch(`${APP}/api/public/submissions/${j.submissionId}/complete`, { method: "POST" });
  check("declared PNG that is not an image: PUT ok but complete refuses (415) and deletes it", okFake.status === 200 && fakeDone.status === 415, `${okFake.status}/${fakeDone.status}`);
  const unsigned = await fetch(s1.url.split("?")[0]!);
  check("unsigned GET of a stored image refused (bucket private)", unsigned.status === 403, String(unsigned.status));

  // --- submissions RLS
  const aSubs = await A.c.from("submissions").select("id, status").eq("campaign_id", CA);
  check("A reads the 2 submissions of A's campaign (the refused one is gone)", aSubs.data?.length === 2 && aSubs.data.every((x) => x.status === "pending"), `rows ${aSubs.data?.length}`);
  const bSubs = await B.c.from("submissions").select("id").eq("campaign_id", CA);
  check("B cannot read submissions of A's campaign", !bSubs.error && bSubs.data?.length === 0);
  const bSubU = await B.c.from("submissions").update({ status: "approved" }).eq("id", s1.id).select("id");
  check("B cannot update A's submission", !bSubU.error && bSubU.data?.length === 0, code(bSubU.error));
  const bSubD = await B.c.from("submissions").delete().eq("id", s1.id).select("id");
  check("B cannot delete A's submission", !bSubD.error && bSubD.data?.length === 0);
  const aMoveSub = await A.c.from("submissions").update({ campaign_id: CB }).eq("id", s1.id).select("id");
  check("A cannot move a submission to another campaign (column not writable)", !!aMoveSub.error, code(aMoveSub.error));
  const aIns = await A.c.from("submissions").insert({ campaign_id: CA, image_type: "image/png", image_size: 10 });
  check("reviewers cannot insert submissions directly", !!aIns.error, code(aIns.error));
  const anonS = await anon.from("submissions").select("id");
  check("anonymous cannot read submissions", !!anonS.error && anonS.error.code === "42501", code(anonS.error));

  // --- fingerprints RLS
  const fpA = await A.c.from("fingerprints").upsert({ submission_id: s1.id, campaign_id: CA, fp: { test: true } }, { onConflict: "submission_id" }).select("submission_id");
  check("A saves a fingerprint for A's submission", !fpA.error && fpA.data?.length === 1, code(fpA.error));
  const fpB = await B.c.from("fingerprints").select("submission_id").eq("submission_id", s1.id);
  check("B cannot read A's fingerprints", !fpB.error && fpB.data?.length === 0);
  const fpBIns = await B.c.from("fingerprints").insert({ submission_id: s2.id, campaign_id: CB, fp: { spoof: true } });
  check("B cannot attach a fingerprint to A's submission via B's campaign", !!fpBIns.error, code(fpBIns.error));
  const fpBUpd = await B.c.from("fingerprints").update({ fp: { spoof: true } }).eq("submission_id", s1.id).select("submission_id");
  check("B cannot overwrite A's fingerprint", !fpBUpd.error && fpBUpd.data?.length === 0);
  const anonF = await anon.from("fingerprints").select("submission_id");
  check("anonymous cannot read fingerprints", !!anonF.error && anonF.error.code === "42501", code(anonF.error));
  await A.c.from("fingerprints").delete().eq("submission_id", s1.id); // the browser check writes the real one

  // --- reviewer routes
  const img = async (jwt: string | null, ids: string[]) => {
    const res = await fetch(`${APP}/api/reviewer/images`, { method: "POST", headers: { "content-type": "application/json", ...(jwt ? { authorization: `Bearer ${jwt}` } : {}) }, body: JSON.stringify({ ids }) });
    return { status: res.status, urls: res.ok ? ((await res.json()) as { urls: Record<string, string> }).urls : {} };
  };
  const ia = await img(A.jwt, [s1.id, s2.id]);
  check("A gets image links for A's proofs", ia.status === 200 && Object.keys(ia.urls).length === 2);
  const got = await fetch(ia.urls[s1.id]!);
  check("A's image link downloads the proof (byte-identical)", got.status === 200 && Buffer.from(await got.arrayBuffer()).equals(readFileSync("public/demo/d005.jpg")));
  const ib = await img(B.jwt, [s1.id, s2.id]);
  check("B gets no image links for A's proofs", ib.status === 200 && Object.keys(ib.urls).length === 0);
  check("anonymous gets 401 from the image route", (await img(null, [s1.id])).status === 401);
  const del = async (jwt: string | null, id: string) => (await fetch(`${APP}/api/reviewer/campaigns/${id}`, { method: "DELETE", headers: jwt ? { authorization: `Bearer ${jwt}` } : {} })).status;
  check("B cannot delete A's campaign through the route (404)", (await del(B.jwt, CA)) === 404);
  check("anonymous cannot delete through the route (401)", (await del(null, CA)) === 401);
  check("contributor status hides flags", ((await (await fetch(`${APP}/api/public/submissions/${s2.id}`)).json()) as { status: string }).status === "pending");

  if (!skipExpiry) {
    const r2 = await fetch(`${APP}/api/public/submissions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ campaignId: CA, name: "x", handle: "@x", proofUrl: "", contentType: "image/jpeg", size: 1000 }) });
    const j2 = (await r2.json()) as { upload: { url: string } };
    console.log("waiting 125 s for the PUT link to expire…");
    await new Promise((res) => setTimeout(res, 125_000));
    const late = await fetch(j2.upload.url, { method: "PUT", headers: { "Content-Type": "image/jpeg", "If-None-Match": "*" }, body: new Uint8Array(1000).fill(255) });
    check("PUT link refused after 120 s", late.status === 403, String(late.status));
  }

  // --- deletion: B's campaign now; A's at the end (or kept for the browser check)
  if (noDelete) {
    console.log(`SKIP  deletion items (--no-delete): kept test campaigns ${CA} and ${CB}`);
    console.log(`\n${pass} passed, ${failN} failed, 3 skipped`);
    process.exitCode = failN ? 1 : 0;
    return;
  }
  const dB = await fetch(`${APP}/api/reviewer/campaigns/${CB}`, { method: "DELETE", headers: { authorization: `Bearer ${B.jwt}` } });
  check("B deletes B's own campaign", dB.status === 200);
  if (keep) {
    console.log(`kept A's campaign for the browser check: ${CA} (submissions ${s1.id}, ${s2.id})`);
  } else {
    const dA = await fetch(`${APP}/api/reviewer/campaigns/${CA}`, { method: "DELETE", headers: { authorization: `Bearer ${A.jwt}` } });
    const dj = (await dA.json()) as { imagesDeleted: number; imagesLeft: number };
    check("A deletes A's campaign: images deleted, none left", dA.status === 200 && dj.imagesDeleted >= 2 && dj.imagesLeft === 0, JSON.stringify(dj));
    const left = await A.c.from("submissions").select("id").eq("campaign_id", CA);
    check("A's campaign rows are gone (submissions cascade)", !left.error && left.data?.length === 0);
  }
  console.log(`\n${pass} passed, ${failN} failed`);
  process.exitCode = failN ? 1 : 0;
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
