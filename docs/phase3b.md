# Phase 3B: production (2026-12-31), run up to the phone upload

Mohammed approved the production deploy after the preview changes and checks below passed. eu-north-1, Gen 3,
permissions `scoped`, email verification off, no Bedrock. The Amplify plan isn't shown by the CLI. Mohammed checks
the usage page (Basic plan, no Pro, overages off) himself.

## Free-tier proof

Mohammed's Amplify usage page, 2026-12-31: plan **Basic**, **Overages** switched off, every metric far under the
Basic allowance (Active CPU 3%, everything else 0%). No account ID on the screenshot.

![Amplify usage page: Basic plan, overages off](amplify-basic-plan.png)

## Before production, on preview

1. **Upload limit 10 -> 60 starts per hashed address per hour**: new migration
   `migrations/20261231120000_phase3b_upload_limit_60.sql` (`create or replace` of `enforce_upload_start_limit`, same
   advisory lock and PT429, message "at most 60 an hour", execute revoked again; no SECURITY DEFINER). The applied
   Phase 3A migration is unchanged. `UPLOADS_PER_IP_PER_HOUR = 60`.
2. **Old upload-start records are deleted on every upload start.** Before, `cleanupStaleUploads` returned early when
   there were no stale `uploading` rows, so `upload_starts` was only trimmed when an abandoned upload existed. The delete
   (`created_at` older than 1 hour) now runs first, every time.
3. Tests: `tests/phase3b.test.ts` (new): the migration, the 429 message through the route, and the upload route with a
   fake service_role client: **with no stale rows** the old `upload_starts` are deleted before the new start is
   recorded; with stale rows both are cleaned. `scripts/check-phase3a.ts`: 60 accepted / 61st 429; new live check 5b.

| Check (preview, deployment `qav1162n5t`) | Result |
|---|---|
| `npx vitest run` | 15 files, 139 tests passed |
| `npx tsc --noEmit`, `npm run build` | clean |
| `scripts/check-phase3a.ts` (with the IP-hash secret file) | **36 passed, 0 failed** (incl. 60 accepted, 61st 429 "at most 60 an hour"; 5b: with 0 stale uploads a 61-minute-old upload-start row is deleted, a fresh one kept) |
| `scripts/check-phase2.ts` (RLS, upload, delete, 120 s expiry wait) | **46 passed, 0 failed** |
| `aws amplifygen3 db lint --env preview` | 1 warning, `no_api_grant` on `upload_starts` (intended: server-only table) |

## Production

| Item | Result |
|---|---|
| Deployment | `0adm6mvf37`, 3 migrations applied to the new `production` branch, backend READY |
| URL (from the CLI output) | https://proofdesk.amplify.app |
| Permissions | `Scoped`. Session policy: S3 Get/Put/Delete/ListBucket on the production bucket only, `amplifygen3:Connect` on production branches only, logs, cache |
| Bucket | new private `proofdesk-prod-proofs-<8 hex>` (eu-north-1): public access blocked, SSE-S3, HTTPS-only policy, lifecycle (90-day expiry under `c/`, abort incomplete uploads after 1 day) |
| Integration | `proof_images_prod` connected to `production` only; production env vars show only that bucket |
| Secret | `IP_HASH_SECRET`, a new value for production only |
| CORS | origin `https://proofdesk.amplify.app` only; PUT, GET; headers `content-type`, `if-none-match`. Preflight from production 200; from the preview origin 403 |
| `db lint --env production` | same single intended `no_api_grant` warning |
| `/api/health` | 200 `{"ok":true,"db":"ok"}` |
| `HEALTH_URL` | repository variable (not a secret) = `https://proofdesk.amplify.app/api/health`; manual run of the health Action: success ("healthy") |

### Flow on production

1. Done: signed up a new reviewer (email verification off, so sign-up returns a session at once; `emailVerified` false).
2. Done: created the campaign "ProofDesk phone test" (ends 2027-01-31) as that reviewer through the Data API, the same
   insert the `/cloud` page makes. The public campaign API and its `/s/<id>` submission page answer 200; 0 submissions.
3. **Stopped here: phone upload.** Mohammed uploads from his phone through the submission link (sent to him directly,
   not put in this repository). Nothing was uploaded to production and the bucket is empty.
4. Not done yet: flag check, approve/reject, status pages, campaign delete with 0 objects left.

## Not checked

- The Amplify plan (Basic, no overages): not shown by the CLI; Mohammed's usage page screenshot is the proof (see Free-tier proof).
- Phone upload and flow steps 3-6 on production.
- No production upload, 429 or service_role tests (preview only, as planned).
- The production sign-up was done through the SDK, not by clicking through `/signin` in a browser.
