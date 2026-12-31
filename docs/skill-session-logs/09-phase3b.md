# 09: Phase 3B, preview changes then production (2026-12-31, ~10:25-10:45 UTC)

**The aws-amplify skill was loaded through the Skill tool** (`Skill` with skill name `aws-amplify`) at the start of
this session, before any other step, and that load was logged. References were then read from the installed skill.

Redacted: account ID, bucket names (`<preview-bucket>`, `<prod-bucket>`), the reviewer's email and password, the IP
hash secrets, the publishable key, presigned URLs, local paths, the phone-test campaign id.

## Skill references read
```
Skill tool: aws-amplify loaded
$ grep -n -i "production|plan|role-permissions|scoped" references/backend-environments.md references/deployment-deploy.md …
                                  # production = its own branch, created empty by its first deploy; deploy -e production after the user's yes
$ grep -n -i "verif" references/backend-auth-signup-email.md   # email verification off by default (requireEmailVerification)
$ grep -n "--prefix|_BUCKET" references/integration-overview.md # one integration per environment, no prefix: same BUCKET_NAME everywhere
$ sed -n 1,30p references/backend-endpoint.md                   # backend info -e <env> for the backend URL and publishable key
```

## Preview: limit 60 and cleanup on every start
```
$ aws amplifygen3 deploy -e preview
DeploymentID qav1162n5t created in Environment preview!
  ✓ Migrations applied in 25s (1 applied, 2 skipped)
  ✓ Deployment succeeded! (44s)
$ npx tsx scripts/check-phase3a.ts
PASS  5b: upload-start row older than 1 hour deleted with no stale uploads
PASS  2: 60 upload starts in an hour accepted  (all 200)
PASS  2: 61st upload start: 429 with a clear message  (429 Too many uploads from your network: at most 60 an hour. …)
…
36 passed, 0 failed
$ npx tsx scripts/check-phase2.ts
46 passed, 0 failed
$ aws amplifygen3 db lint --env preview --psql …
public  upload_starts  warning  no_api_grant  …   (1 row)
```

## Production (after Mohammed's yes)
```
$ aws amplifygen3 app get --app proofdesk            # production: no URL, no branch yet
$ aws amplifygen3 env get -e production              # Permissions: Scoped
$ aws s3api create-bucket --bucket <prod-bucket> … ; put-public-access-block … ; put-bucket-encryption … ;
  put-bucket-policy (DenyInsecureTransport) … ; put-bucket-lifecycle-configuration …
bucket-steps-ok   LocationConstraint eu-north-1   ["expire-proof-images-90d","abort-incomplete-uploads-1d"]
$ aws amplifygen3 integration connect s3 --name proof_images_prod --id <prod-bucket> --env production
✓ Created S3 integration 'proof_images_prod'
✓ Connected to production
$ <random 48 bytes> | aws amplifygen3 var set IP_HASH_SECRET --secret -e production
✓ Set IP_HASH_SECRET in production environment
$ aws amplifygen3 var list -e production --all
BUCKET_NAME=<prod-bucket>  # integration: proof_images_prod
BUCKET_REGION=eu-north-1   # integration: proof_images_prod
IP_HASH_SECRET=******
$ npm run build && npx vitest run && npx tsc --noEmit      # clean; 139 tests
$ aws amplifygen3 deploy -e production
DeploymentID 0adm6mvf37 created in Environment production!
  ✓ Migrations applied in 22s (3 applied)
  ✓ Deployment succeeded! (56s)
  Visit:    https://proofdesk.amplify.app
✓ Backend READY on branch production: 3 migrations applied …; /health answers 200 after 1s
$ aws s3api put-bucket-cors --bucket <prod-bucket> …  AllowedOrigins ["https://proofdesk.amplify.app"], headers content-type, if-none-match
cors-ok
$ aws amplifygen3 db lint --env production --psql …      # only no_api_grant on upload_starts
$ aws amplifygen3 deployment get --id 0adm6mvf37 -e production --output json   # SessionPolicy: s3 on <prod-bucket> only, Connect on production branches
$ curl https://proofdesk.amplify.app/api/health
{"ok":true,"db":"ok",…} 200
$ aws amplifygen3 backend info -e production --output json   # BackendUrlSource DEPLOYMENT (values not shown)
sign-up: ok, session=true, emailVerified=false
campaign created: ProofDesk phone test ends 2027-01-31
public campaign API: 200   submission page: 200   submissions in campaign: 0
$ curl -X OPTIONS https://<prod-bucket>.s3.eu-north-1.amazonaws.com/c/… -H "Origin: https://proofdesk.amplify.app" …
HTTP/1.1 200 OK   Access-Control-Allow-Headers: content-type, if-none-match     (preview origin: 403)
$ gh variable set HEALTH_URL --body https://proofdesk.amplify.app/api/health
$ gh workflow run health.yml      # run completed: success, "healthy: {"ok":true,"db":"ok",…}"
```
Stopped before the phone upload. Bedrock not started.
