# 02: S3 integration test (2026-12-30, ~23:10 UTC)

Same throwaway app `amplify-smoke`; a new private bucket in eu-north-1 connected through an Amplify Gen 3 S3 integration.

## Skill loaded
```
23:09:36  Skill {"skill": "aws-amplify"}
          → Launching skill: aws-amplify
23:09:39  cat references/integration-overview.md; sed -n '/S3/,$p' references/integration-aws.md
          → # Integrations Overview … Amplify Gen 3 handles IAM permissions and credential management automatically.
23:09:42  awk '/^## Amazon S3/,/^## Amazon Bedrock/' references/integration-aws.md
          → aws amplifygen3 integration connect s3 --name my_storage --id my-existing-bucket --env preview
```

## Commands and outcomes
```
# bucket: s3api create-bucket (LocationConstraint=eu-north-1), public access block (all 4 on),
#         SSE-S3 (AES256), bucket policy DenyInsecureTransport

$ aws amplifygen3 env get -e preview
Environment: preview   App: amplify-smoke   Active deployment: xr06js3fg6  SUCCEEDED   …

$ aws amplifygen3 integration connect s3 --name smoke_storage --id <bucket> --env preview
✓ Created S3 integration 'smoke_storage' (arn:aws:s3:::<bucket>)
✓ Connected to preview
Next: aws amplifygen3 deploy --env preview

$ aws amplifygen3 deploy -e preview
DeploymentID sk4z8fk3h1 created in Environment preview!
✓ Migrations applied (0 applied, 1 skipped) … succeeded (37 s)

$ aws amplifygen3 deployment get --id sk4z8fk3h1 -e preview --output json
SessionPolicy (scoped, not allow-all): s3:GetObject/PutObject/DeleteObject/ListBucket on the bucket and /* only,
plus CloudWatch logs, the app's cache actions, amplifygen3:Connect to preview's backend, signin:CreateOAuth2Token
$ aws amplifygen3 env get -e preview
Permissions: Scoped

# new route app/api/s3/route.ts returns presigned PUT and GET URLs (120 s)
$ npm run build && aws amplifygen3 deploy -e preview
DeploymentID zuc7hyobqo created in Environment preview! … succeeded (50 s)

GET /api/s3                  → 200 (presigned URLs, X-Amz-Expires=120; URLs not reproduced)
PUT presigned URL            → 200
GET presigned URL            → 200, SHA-256 of upload and download match
s3api head-object            → { "Size": 46, "SSE": "AES256" }
unsigned GET (HTTPS / HTTP)  → 403 AccessDenied
```

## Plan check in that session
```
$ aws amplifygen3 --help
aws: [ERROR]: Could not find executable named "groff or mandoc"
$ aws amplifygen3 plan
aws: [ERROR]: An error occurred (ParamValidation): Found invalid choice 'plan' for 'aws amplifygen3'.
$ aws amplifygen3 app get --output json   → top-level keys ['App', 'Backend', 'Environments', 'Security']; no plan field
```

Result (assistant summary): "the bucket is connected to preview, the upload and download through presigned URLs matched, and the bucket is not publicly readable. There were no permission, AccessDenied or assume-role errors… Permissions stayed in `scoped` mode, nothing went to production."
