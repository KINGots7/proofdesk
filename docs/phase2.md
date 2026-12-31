# Phase 2 (preview only): cloud campaigns, sign-in, private uploads, browser fingerprinting, deletion

Built on the Amplify Gen 3 backend (managed Postgres with sign-in, row level security and a Data API) and one
private S3 bucket connected through an Amplify Gen 3 S3 integration. Deployed to the `preview` environment only,
region eu-north-1, permissions `scoped`. Not deployed to production. No AI (Bedrock comes later, advisory only).

The local, in-browser mode (IndexedDB) and the demo are unchanged: `/new`, `/c/<id>`, `/demo`.

## What a reviewer and a contributor do

1. Reviewer: `/signin` (email and password) -> `/cloud` lists **their own** campaigns, creates one, deletes one.
2. Contributor (no account): opens the campaign link `/s/<campaign id>`, fills name, X handle, proof link, picks a
   screenshot. The browser asks `/api/public/submissions` for an upload link; the server checks the campaign exists
   and has not ended, the type (JPEG, PNG or WebP) and the size (at most 10 MB), creates the submission row
   ("uploading") and returns a **presigned PUT link valid for 120 s**. Content-Type and Content-Length are part of the
   signature, so S3 refuses another type or another size. The browser PUTs the file straight to S3, then calls
   `/complete`: the server checks the stored object's size and type and its first bytes (JPEG/PNG/WebP magic numbers);
   anything else is deleted (object and row). The contributor gets a status link (`/s/<id>/status/<submission id>`)
   that never shows flags ("Pending review" until a reviewer decides).
3. Reviewer opens the campaign (`/cloud/c/<id>`): **their browser** downloads each new proof through a short-lived
   GET link (`/api/reviewer/images`, 300 s, only for proofs row level security lets them read), fingerprints it with
   the same engine as before (opencv.js ORB, perceptual hashes, lazy clock OCR, the shipped difference check: the Phase 1.5 rule, because Phase 1.6 fell back), compares
   it with every earlier proof of the campaign (oldest first), and saves the fingerprint (`fingerprints`) and the
   result (`submissions.matches`, `status`, `checked`). Images never go through the app's server code.
4. Reviewer deletes a campaign: `/api/reviewer/campaigns/<id>` (DELETE) reads the campaign with the reviewer's own
   token (only the owner sees it), deletes every object under `c/<id>/` from S3, then deletes the campaign row as the
   reviewer; its submissions and fingerprints go with it (`on delete cascade`). The route reports how many images were
   deleted and how many are left (0).

## Database (migration `migrations/20261231053600_phase2_campaigns.sql`)

| Table | Who can do what (row level security on every table) |
|---|---|
| `campaigns` | signed-in reviewer: select / insert / update / delete **own** rows (`owner_id = auth.uid()`); `owner_id` comes from its default and is not writable (column grants: name, rules, ends_at) |
| `submissions` | reviewer: select / delete / update rows of **campaigns they own**; update only `status, reason, decided_at, checked, matches` (column grant); no insert (contributor rows come from the server route) |
| `fingerprints` | reviewer: select / insert / update / delete rows of campaigns they own; insert and update also require the submission to belong to that campaign |
| (all) | signed-out visitors (`anon`): **no grant** on any table (401, `42501`) |

The contributor routes use `service_role` (SigV4 with the environment's role, from server code only) and return
only what a contributor may see: a campaign's name, rules and end date; their own submission's status.

## S3

- Private bucket in eu-north-1, Block Public Access (all four settings) on, SSE-S3, a bucket policy that denies plain
  HTTP, object ownership "bucket owner enforced", versioning off (a delete is final).
- CORS: `PUT` and `GET` from the preview site's origin (and `http://localhost:3000` for local development), header
  `content-type` only.
- Object keys are built from ids only (`c/<campaign id>/<submission id>`), never from client input.
- **Lifecycle rule**: objects under `c/` expire 90 days after upload; incomplete multipart uploads are aborted after
  1 day. Deleting a campaign deletes its images at once; the rule removes anything left behind (abandoned campaigns).
- Connected to `preview` with `aws amplifygen3 integration connect s3`; the deployment's scoped session policy allows
  `s3:GetObject/PutObject/DeleteObject/ListBucket` on this bucket only.

## Limits and not done in Phase 2

- No rate limit on the contributor routes yet (firewall settings not checked); abandoned "uploading" rows are
  not cleaned up automatically (their images never arrive or expire with the lifecycle rule).
- Email verification is off on preview (the backend's default); turn on `requireEmailVerification` before production.
- Reviewer batch upload is local-mode only; cloud campaigns take uploads through the contributor link.
- Two reviewers cannot share a campaign (owner only).

## Results on preview (2026-12-31)

Deployment `y0a92ond6x` created the backend, applied the migration (1 applied, 0 pending) and deployed the app.
`aws amplifygen3 db lint --env preview`: **0 findings**. The deployment's session policy is `scoped`: logs, cache,
`s3:GetObject/PutObject/DeleteObject/ListBucket` on the proofs bucket only, `amplifygen3:Connect` to this backend.

Two reviewer test accounts (A, B) were created with `aws amplifygen3 backend user create --email-verified`; their
passwords are kept outside the repository. `scripts/check-phase2.ts` against preview: **46 passed, 0 failed**
(full run with the expiry wait; an earlier `--keep --skip-expiry` run: 43 passed, 0 failed).

| Area | Checked | Result |
|---|---|---|
| RLS: campaigns | A sees only A's; B cannot read, update or delete A's; nobody can set or change `owner_id` (42501) | pass |
| RLS: submissions | B cannot read, update or delete A's; A cannot move a row to another campaign (42501); reviewers cannot insert | pass |
| RLS: fingerprints | A saves; B cannot read A's, attach one to A's submission via B's campaign, or overwrite A's | pass |
| Anonymous visitor | cannot read or create campaigns, read submissions or fingerprints (42501); image route 401; delete route 401 | pass |
| Public routes | campaign route returns only name, rules, end date; contributor status hides flags | pass |
| Upload | start 200, PUT 200, complete 200; SVG and HTML refused; over 10 MB refused; unknown campaign refused | pass |
| Presigned PUT | PUT with another Content-Type: 403; another size: 403; link refused after 120 s: 403 | pass |
| Content sniff | declared PNG that is not an image: complete returns 415, object and row deleted | pass |
| Private bucket | unsigned GET of a stored proof: 403; A's GET link returns the exact bytes; B gets no links | pass |
| Delete | B cannot delete A's campaign through the route (404); A deletes: 2 images deleted, 0 left; rows gone | pass |

Browser check (headless Chrome, synthetic demo images d005 and its copy): signed in as A at `/signin`, opened the
kept campaign at `/cloud/c/<id>`. The browser fingerprinted both stored proofs and marked the second "Likely copy of
#1" (0 of 355 content areas differ, status bar matches). Read back as A: both submissions `checked = true`, the copy
`flagged` with one likely-copy match, 2 `fingerprints` rows (ORB, hashes, trim, size). Deleted from `/cloud` with the
confirm dialog: "2 screenshot(s) removed, 0 left"; `service_role` counts 0 rows in all three tables for that campaign,
and `list-objects-v2` shows 0 objects in the bucket. Screenshot: [phase2-cloud-queue.png](phase2-cloud-queue.png).

Lifecycle configuration read back from S3: `expire-proof-images-90d` (prefix `c/`, 90 days, Enabled) and
`abort-incomplete-uploads-1d` (Enabled). Public Access Block: all four on. Expiry itself was not observed (90 days).
