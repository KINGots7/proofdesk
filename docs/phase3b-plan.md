# Phase 3B plan (production)

**Run on 2026-12-31 after Mohammed's yes, up to the phone upload: results in [phase3b.md](phase3b.md).** Original text below.

Before the yes, nothing below had been run. `aws amplifygen3 deploy -e production` and every production resource wait for Mohammed's
own explicit yes. Region eu-north-1, Amplify Basic plan only (no Pro, overages off), permissions `scoped`, email
verification stays off, no Bedrock (stop and report before it).

## What would be created

| Resource | Production | Preview (unchanged) |
|---|---|---|
| Database / sign-in users | the `production` backend branch (created empty by the first production deploy; its own database, users, publishable key and URL) | `source-upload` branch |
| Proof bucket | new private bucket `proofdesk-prod-proofs-<random 8 hex>` in eu-north-1 | existing preview bucket |
| S3 integration | `proof_images_prod`, connected to `production` only | `proof_images` on `preview` |
| Secret | `IP_HASH_SECRET` (new random value, production only) | its own value |
| Health check | repository variable `HEALTH_URL` can point at production later (non-secret) | preview URL |

## Exact commands (in order, after the yes)

```bash
export PATH=<aws-cli-dir>/bin:$PATH AWS_PAGER="" AWS_AMPLIFY_TELEMETRY=0 AWS_REGION=eu-north-1 AWS_DEFAULT_REGION=eu-north-1
aws amplifygen3 app list                                   # credentials
aws amplifygen3 app get --app proofdesk                    # confirm plan: Basic; no Pro, no overages
B=proofdesk-prod-proofs-$(openssl rand -hex 4)

# 1. Private bucket (same settings as preview)
aws s3api create-bucket --bucket "$B" --region eu-north-1 --create-bucket-configuration LocationConstraint=eu-north-1 --object-ownership BucketOwnerEnforced
aws s3api put-public-access-block --bucket "$B" --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-encryption --bucket "$B" --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"},"BucketKeyEnabled":true}]}'
aws s3api put-bucket-policy --bucket "$B" --policy '{"Version":"2012-10-17","Statement":[{"Sid":"DenyInsecureTransport","Effect":"Deny","Principal":"*","Action":"s3:*","Resource":["arn:aws:s3:::'"$B"'","arn:aws:s3:::'"$B"'/*"],"Condition":{"Bool":{"aws:SecureTransport":"false"}}}]}'
aws s3api put-bucket-lifecycle-configuration --bucket "$B" --lifecycle-configuration '{"Rules":[{"ID":"expire-proof-images-90d","Filter":{"Prefix":"c/"},"Status":"Enabled","Expiration":{"Days":90}},{"ID":"abort-incomplete-uploads-1d","Filter":{"Prefix":""},"Status":"Enabled","AbortIncompleteMultipartUpload":{"DaysAfterInitiation":1}}]}'

# 2. CORS: the production site only (take the URL from the production environment's output, never a template;
#    add the custom domain if one is set up). No localhost on production.
aws s3api put-bucket-cors --bucket "$B" --cors-configuration '{"CORSRules":[{"AllowedHeaders":["content-type","if-none-match"],"AllowedMethods":["PUT","GET"],"AllowedOrigins":["<production URL from CLI output>"],"MaxAgeSeconds":600}]}'

# 3. Connect the bucket to production only (scoped session policy: Get/Put/Delete/ListBucket on this bucket only)
aws amplifygen3 integration connect s3 --name proof_images_prod --id "$B" --env production

# 4. Production secret (new value, kept outside the repository)
openssl rand -base64 48 | tr -d '\n/+=' | aws amplifygen3 var set IP_HASH_SECRET --secret -e production

# 5. Deploy (applies both migrations to the empty production branch). NEEDS MOHAMMED'S YES.
npm run build && npx vitest run && npx tsc --noEmit
aws amplifygen3 deploy -e production

# 6. Verify
aws amplifygen3 db lint --env production --psql "$(command -v psql)"   # expect only no_api_grant on upload_starts
curl -fsS <production URL>/api/health
```

The production URL is only known from step 5's output if the environment has no site yet: then run step 2 right
after step 5 (uploads fail CORS until it is set), or take the URL from `aws amplifygen3 env get -e production` first.

## Full flow to run on production (after the deploy)

1. Sign up a new reviewer at `/signin` (email verification stays off).
2. Create a campaign at `/cloud`.
3. Upload a synthetic demo screenshot from a phone through the `/s/<id>` link; upload its copy (d005 and d005_a).
4. Reviewer opens the campaign: the copy is flagged "Likely copy of #1".
5. Review: approve #1, reject #2 with a reason; contributor status pages show the decisions (never the flag).
6. Delete the campaign: "2 screenshot(s) removed, 0 left"; `list-objects-v2` on the production bucket shows 0.

No production test script with service_role writes (the Phase 3A script backdates rows and resets counters: preview only).

## Stop point

Report after the flow. Bedrock (advisory AI) is not added; stop and report before it.
