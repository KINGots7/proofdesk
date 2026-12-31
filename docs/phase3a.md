# Phase 3A (preview only): cloud-only campaigns, database limits, single-use uploads, link refresh, cleanup, health

Deployed to `preview` only (eu-north-1, permissions `scoped`, Basic plan). Production not touched. No Bedrock.
Final deployment: `q71tes0t7x` (migration `20261231084912_phase3a_limits` applied by `3hhoi6ulo5`).

## What changed

1. **Create a campaign = sign in, then a cloud campaign.** The homepage and nav "Create a campaign" go to `/cloud`,
   which sends a signed-out visitor to `/signin` (sign in or create an account) and back. Local, in-browser campaign
   creation is gone: `/new` only redirects to `/cloud`. The static demo (`/demo`, `/c/demo`, `/demo/fool`) is unchanged.
   The homepage no longer says data stays in this browser; it says creating a campaign needs a reviewer account and
   that ProofDesk works best when each contributor submits their own post. Same statement in [pitch.md](pitch.md).
2. **Limits enforced in Postgres** (migration `migrations/20261231084912_phase3a_limits.sql`), each a `BEFORE INSERT`
   trigger that raises SQLSTATE `PT429` (the Data API answers HTTP 429 with the message) under a transaction advisory
   lock, without `SECURITY DEFINER`:
   - 10 upload starts per hashed client address per hour (`public.upload_starts`: `ip_hash` = HMAC-SHA256 of the
     address with the server secret `IP_HASH_SECRET`, an Amplify secret on preview; raw addresses are never stored).
     RLS on, no grant to `anon` or `authenticated` (only the server route writes it). The address is
     `CloudFront-Viewer-Address`, never `X-Forwarded-For` (checked on preview: a client's own X-Forwarded-For values
     come first and CloudFront's entry follows them).
   - 500 submissions per campaign (counts every row, so it holds for service_role too).
   - 20 campaigns per reviewer.
   The upload route turns `PT429` into a 429 with the plain message ("Too many uploads from your network: at most 10 an
   hour…", "This campaign is full: it already has 500 submissions."); the reviewer page shows "You already have 20
   campaigns (the limit). Delete one to create another."
3. **Upload once only:** the presigned PUT signs `If-None-Match: *` (with Content-Type and Content-Length); the bucket
   CORS allows the `if-none-match` header. A second PUT to the same link gets 412; a PUT without the header 403.
4. **Image links:** GET links last 300 s; the reviewer's browser reuses a link only while it is younger than 240 s and
   otherwise asks for a new one. A failed download gets a new link and is retried once (`src/data/cloud-store.ts`).
5. **Cleanup:** every upload start first deletes `uploading` rows older than 1 hour (and any object such a row left in
   S3), and upload-start records older than 1 hour.
6. **`/api/health`:** one small database read (one campaign id, never returned): `200 {"ok":true,"db":"ok"}` or 503.
   `.github/workflows/health.yml` calls the public preview URL daily (06:17 UTC; also manual), retries 3 times, then
   fails with an error annotation. No secrets; the URL can be overridden with the non-secret repository variable
   `HEALTH_URL`.

## Results on preview (2026-12-31)

| Check | Result |
|---|---|
| `npx vitest run` | 14 files, 135 tests passed (15 new in `tests/phase3a.test.ts`) |
| `npx tsc --noEmit`, `npm run build` | clean |
| `scripts/check-phase2.ts` (all RLS, upload, delete checks, with the 120 s expiry wait) | **46 passed, 0 failed** |
| `scripts/check-phase3a.ts` | **31 passed, 0 failed** (items 1-6, cleanup); with `--with-expiry`: **32 passed, 0 failed** |
| `aws amplifygen3 db lint --env preview` | 1 warning: `no_api_grant` on `upload_starts`, intended (server-only table) |

Per item (from `check-phase3a.ts`):
1. Homepage links "Create a campaign" to `/cloud`, has no `/new` link and no "stays in this browser"; `/new` sends
   the visitor to `/cloud`; `/demo` and its data still load.
2. Upload starts 1-10 accepted, 11th 429 "at most 10 an hour"; only 64-hex hashes stored; a made-up X-Forwarded-For
   value is never the key; anon and reviewers cannot read `upload_starts` (42501). With 500 rows, the database refuses
   a 501st even for service_role (PT429) and the upload route answers 429 "500 submissions". Reviewer B's 21st
   campaign: PT429, HTTP 429, clear message; reviewer A can still create.
3. The link asks for `If-None-Match: *`; PUT without it 403; first PUT 200; second PUT to the same link **412**;
   complete 200; S3 CORS preflight from the preview origin allows `if-none-match`.
4. GET links say 300 s and download the exact bytes; with `--with-expiry`, the same link after 305 s is refused (403). Refresh at 240 s and one retry are unit-tested (fake clock and
   fetch: link reused at 200 s, new link at 241 s; 403 then 200 succeeds with a new link; 403 twice gives up).
5. An `uploading` row 61 minutes old is deleted on the next upload start; one 10 minutes old and an old `pending` row
   are kept.
6. `/api/health` 200 `{"ok":true,"db":"ok"}`.

Every test campaign was deleted through the app's delete route at the end of each run; the upload-start counter was
reset with service_role (preview only).

## Not checked

- The daily GitHub Action has not run on schedule yet (first run: next 06:17 UTC); its manual run is not done here.
- Link refresh and retry were checked in unit tests, not watched in a real browser session longer than 5 minutes.
- The 10-per-hour limit groups people behind one shared address (office, mobile carrier NAT); 10 is a starting value.
