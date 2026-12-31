# 08: Phase 3A on preview (2026-12-31, ~08:45–10:30 UTC)

**The aws-amplify skill was loaded through the Skill tool** (`Skill` with skill name `aws-amplify`) at the start of
this session, before any other step, and that load was logged. References were then read from the installed skill.
Preview only (eu-north-1, `scoped`); production not touched; no Bedrock.

Redacted: account ID, bucket name (`<bucket>`), test-account emails and passwords, the IP hash secret, presigned URLs,
the publishable key, local paths, client addresses (only truncated HMACs were ever logged, and only temporarily).

## Skill references read
```
Skill tool: aws-amplify loaded
$ grep -rniE "x-forwarded-for|client ip|PT4|429|If-None-Match" references/     # sign-in 429s, Data API THROTTLED
$ grep -niE secret references/core-var.md                                     # var set <KEY> --secret, server-only
$ grep -n "aws amplifygen3 logs" references/logs.md
$ sed -n 1,40p references/backend-environments.md                            # production = its own branch/database
```

## Bucket CORS and the IP hash secret
```
$ aws s3api put-bucket-cors --bucket <bucket> --cors-configuration file://cors.json
cors-ok
["content-type", "if-none-match"]
$ <random 48 bytes> | aws amplifygen3 var set IP_HASH_SECRET --secret -e preview
✓ Set IP_HASH_SECRET in preview environment
```

## Deploy (applies the Phase 3A migration)
```
$ aws amplifygen3 deploy -e preview
DeploymentID 3hhoi6ulo5 created in Environment preview!
  ✓ Migrations applied in 24s (1 applied, 1 skipped)
  ✓ Deployment succeeded! (45s)
✓ Backend READY on branch source-upload: 1 migration applied (20261231084912_phase3a_limits), 1 already applied
$ curl https://preview-h4xl--proofdesk.amplify.app/api/health
{"ok":true,"db":"ok","ms":438} 200
```

## First Phase 3A check: 29 passed, 2 failed
```
FAIL  2: a made-up X-Forwarded-For does not reset the count  (200)
FAIL  2: only HMAC hashes stored (64 hex), one address  (11 rows)
```
Investigated with temporary deployments: `avmg29fjy9` logged header **names**; one redeploy went out unchanged (my
edit script failed); the next logged truncated HMACs of each address candidate (no raw addresses), read with `aws amplifygen3 logs get -e preview
--filter ...`. Findings: `cloudfront-viewer-address` is present; with two made-up X-Forwarded-For entries it equals the
entry CloudFront appended after them (so it is the real peer); the last X-Forwarded-For entry is the same internal hop
for every request. This machine's outbound address rotates between connections (several different
checkip results in a row), which is why "still 429 after a spoofed header" failed. Fix: use only
`CloudFront-Viewer-Address` (no header: one shared "unknown" bucket); the check now asserts that the spoofed value's
HMAC is never stored. Debug logging removed.

## Final deploy and checks
```
$ aws amplifygen3 deploy -e preview
DeploymentID q71tes0t7x created in Environment preview!
  ✓ Migrations applied in 22s (0 applied, 2 skipped)
  ✓ Deployment succeeded! (40s)
$ npx tsx scripts/check-phase3a.ts
31 passed, 0 failed
$ npx tsx scripts/check-phase3a.ts --with-expiry
PASS  4: a GET link older than 300 s is refused (why the browser refreshes at 240 s)  (403)
32 passed, 0 failed
$ npx tsx scripts/check-phase2.ts          # full RLS / upload / delete rerun, with the 120 s expiry wait
46 passed, 0 failed
$ aws amplifygen3 db lint --env preview --psql /usr/bin/psql
public  upload_starts  warning  no_api_grant  neither anon nor authenticated has a privilege on it ...
(1 row)                                       # intended: server-only table
$ npx vitest run    → 14 files, 135 tests passed
$ npx tsc --noEmit  → clean;  npm run build → clean
```

## Phase 3B
Prepared only ([../phase3b-plan.md](../phase3b-plan.md)); not run. Waiting for Mohammed's yes.
