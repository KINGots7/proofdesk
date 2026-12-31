# 07: Phase 2 on preview: backend, S3 integration, RLS check (2026-12-31, ~05:33–06:21 UTC)

Phase 2 (Postgres tables with row level security, email sign-in, private S3 uploads with short-lived presigned PUT
links, fingerprinting in the reviewer's browser, campaign deletion and an S3 lifecycle rule) built and deployed to
`preview` in eu-north-1 only, permissions `scoped`. Production was not touched; no Bedrock. The skill was read from
its files with the shell; the Skill tool itself was not invoked in this session.

Redacted: account ID, bucket name (`<bucket>`), test-account emails and passwords (kept in a chmod 600 file outside
the repository), local paths (`<project>`), presigned URLs, the publishable key.

## Skill references read
```
$ cd ~/.claude/skills/aws-amplify/references
$ cat backend-overview.md backend-available.md backend-add.md
$ cat backend-start.md backend-deploy.md
$ cat backend-migrations-create.md backend-auth-grants-rls.md
$ cat backend-auth-policies.md backend-auth-users.md
$ cat backend-sdk-client.md backend-sdk-auth.md
$ cat backend-sdk-admin.md; awk '/^## Amazon S3/,/^## Amazon Bedrock/' integration-aws.md
$ cat backend-page-with-login.md; cat backend-auth-config.md
$ grep -rniE 'session ?policy' ~/.claude/skills/aws-amplify    # how to read a deployment's SessionPolicy
```

## Backend added
```
$ aws amplifygen3 local backend add
{"ok": true, "data": {"app": "proofdesk", "type": "fullstack", "config": "amplify.jsonc (updated)", …
 "client_sdk": "installed @aws-amplifygen3/backend-client-js, @aws-amplifygen3/auth-js, @aws-amplifygen3/postgrest-js, @aws-amplifygen3/db-js"},
 "next_steps": ["Add SQL files to migrations/", "aws amplifygen3 local run", "aws amplifygen3 deploy"]}
amplify.jsonc → "backend": {"auth": {"appName": "proofdesk", "emailAndPassword": {"enabled": true}}}
(no Docker on this machine, so no local stack: the preview backend was used for the checks)
```

## S3 bucket (private) and integration
```
$ aws s3api create-bucket --bucket <bucket> --region eu-north-1 --create-bucket-configuration LocationConstraint=eu-north-1 --object-ownership BucketOwnerEnforced
$ aws s3api put-public-access-block … BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true   → PAB-ok
$ aws s3api put-bucket-encryption … SSE-S3 (AES256), bucket key                                                                    → SSE-ok
$ aws s3api put-bucket-policy …  DenyInsecureTransport                                                                             → policy-ok
$ aws s3api put-bucket-cors …    PUT, GET from the preview origin and localhost:3000; header content-type; max age 600              → cors-ok
$ aws s3api put-bucket-lifecycle-configuration …
    expire-proof-images-90d (prefix c/, 90 days), abort-incomplete-uploads-1d                                                      → lifecycle-ok

$ aws amplifygen3 integration connect s3 --name proof_images --id <bucket> --env preview
✓ Created S3 integration 'proof_images' (arn:aws:s3:::<bucket>)
✓ Connected to preview
```

## Deploy (creates the backend, applies the migration)
```
$ aws amplifygen3 deploy -e preview
→ App "proofdesk" has no backend; creating it from amplify.jsonc...
DeploymentID y0a92ond6x created in Environment preview!
  ✓ Migrations applied in 21s (1 applied)
  ✓ Built in 21s
  ✓ Deployed in 7.9s
  ✓ Deployment succeeded! (52s)
✓ Backend READY …: 1 migration applied (20261231053600_phase2_campaigns); /health answers 200 after 1s
✓ https://preview-h4xl--proofdesk.amplify.app answers 200 after 1s
Warning: Security lint NOT run … (no verified local psql image)

$ aws amplifygen3 db lint --env preview --psql /usr/bin/psql
Warning: plpgsql_check extension not installed; skipping plpgsql function checks (catalog and security checks still run)
(0 rows)

$ aws amplifygen3 migration list --env preview
Migrations for environment 'preview' of app 'proofdesk': 1 applied, 0 pending

$ aws amplifygen3 deployment get --id y0a92ond6x -e preview --output json   # SessionPolicy (scoped)
  logs:* (CreateLogStream, CreateLogGroup, DescribeLogGroups, PutLogEvents)
  amplifygen3:StartCacheRevalidation, ResetCache  on this app's preview deployments
  s3:DeleteObject, GetObject, ListBucket, PutObject  on arn:aws:s3:::<bucket> and <bucket>/* only
  amplifygen3:Connect  on this app's preview branches
  signin:CreateOAuth2Token
```

## Test accounts and checks
```
$ printf %s "<generated password>" | aws amplifygen3 backend user create --env preview --email <reviewer-a>@example.com --email-verified
reviewer a: created
reviewer b: created            (emails and passwords only in a chmod 600 file outside the repository)

$ npx tsx scripts/check-phase2.ts --keep --skip-expiry      → 43 passed, 0 failed
$ npx tsx scripts/check-phase2.ts                           → 46 passed, 0 failed
  PASS  B cannot read A's campaign  (rows 0)
  PASS  anonymous cannot read campaigns  (42501)
  PASS  PUT with another Content-Type refused by S3  (403)
  PASS  PUT with another size refused by S3  (403)
  PASS  declared PNG that is not an image: PUT ok but complete refuses (415) and deletes it  (200/415)
  PASS  unsigned GET of a stored image refused (bucket private)  (403)
  PASS  B cannot attach a fingerprint to A's submission via B's campaign
  PASS  PUT link refused after 120 s  (403)
  PASS  A deletes A's campaign: images deleted, none left  ({"ok":true,"imagesDeleted":2,"imagesLeft":0})
  …

Headless Chrome as reviewer A: /signin → /cloud → /cloud/c/<id>
  queue: #2 "Likely copy · #1" (0 of 355 content areas differ), #1 Pending
  read back as A: both submissions checked = true; #2 flagged with 1 likely-copy match; 2 fingerprints rows
  Delete (confirm dialog) → Deleted "RLS test A": 2 screenshot(s) removed, 0 left.
  service_role: 0 rows in campaigns, submissions, fingerprints for that campaign
$ aws s3api list-objects-v2 --bucket <bucket>        → 0 objects
$ aws s3api get-bucket-lifecycle-configuration …     → both rules Enabled
```
