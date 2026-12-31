# aws-amplify skill: cleaned session excerpts

Short excerpts from Claude Code sessions showing that the locally installed `aws-amplify` skill (v3, Amplify Gen 3) was loaded through the Skill tool and its `aws amplifygen3` commands were used. The raw `.jsonl` logs are kept outside this repository.

Redacted throughout: the AWS account ID (`<ACCOUNT_ID>`), ARNs that contain it, role session IDs, emails, local paths (shown as `<project>` or `~`), the smoke-test and Phase 2 bucket names, test-account emails and passwords, the publishable key, presigned URLs and the throwaway smoke app's URL. No keys or tokens appear in the logs used here. Commands are shortened; outputs are trimmed with `…`.

| File | Session | What it shows |
|-|-|-|
| [01-smoke-deploy.md](01-smoke-deploy.md) | smoke (2026-12-30) | Skill loaded; fullstack Gen 3 app created and deployed to `preview`; write and read against Postgres |
| [02-s3-integration-test.md](02-s3-integration-test.md) | S3 smoke (2026-12-30) | Skill loaded; S3 integration connected; scoped session policy; presigned upload and download |
| [03-phase1-skill-check.md](03-phase1-skill-check.md) | Phase 1 resume (2026-12-31) | Skill loaded to check how ProofDesk deploys (no aws commands) |
| [04-proofdesk-deploy.md](04-proofdesk-deploy.md) | release (2026-12-31) | ProofDesk created and deployed to `preview` |
| [05-phase15.md](05-phase15.md) | Phase 1.5 (2026-12-31) | Skill loaded; Phase 1.5 redeployed to `preview`; live check of What's different, 390/600px layout, favicon |
| [06-phase16.md](06-phase16.md) | Phase 1.6 (2026-12-31) | Skill read from its files; Phase 1.6 (fallback) redeployed to `preview`; live check of the queue and Rule rows |
| [07-phase2.md](07-phase2.md) | Phase 2 (2026-12-31) | Skill references read; backend added, private bucket, S3 integration, deploy with migration, db lint, scoped session policy, test users, RLS/upload/delete checks |
| [08-phase3a.md](08-phase3a.md) | Phase 3A (2026-12-31) | Skill loaded via the Skill tool; CORS if-none-match, IP hash secret, deploy with limits migration, client-address investigation, Phase 3A 31/31, RLS rerun 46/46, db lint; Phase 3B prepared only |
| [09-phase3b.md](09-phase3b.md) | Phase 3B (2026-12-31) | Skill loaded via the Skill tool; preview: limit 60 migration, cleanup on every start, Phase 3A 36/36, RLS 46/46; production: bucket, integration, secret, deploy, CORS, lint, health, reviewer sign-up and campaign; HEALTH_URL and health Action |
| [10-demo-503-fix.md](10-demo-503-fix.md) | /c/demo fix (2026-12-31) | Skill loaded via the Skill tool; runtime log showed `indexedDB is not defined`; lazy IndexedDB open; preview and production deploys; every page opened directly and refreshed, 15/15 on both; health Action page check |
| [11-phone-miss.md](11-phone-miss.md) | Phase 3C (2026-12-31) | Skill loaded via the Skill tool; read-only production fingerprint diagnosis; crop rescue rule pre-registered; Run check again / Not checked yet; preview and production deploys (scoped), 15/15 pages; rerun on the phone campaign: not flagged, reason measured (corrected in 12: #1 / #2 were two separate screenshots, so not a miss) |
| [12-phase3d.md](12-phase3d.md) | Phase 3D (2026-12-31) | Diagnosis correction (#1 / #2 two separate screenshots); rescueMinInliers 150 -> 40 pre-registered and kept (both marks met); wording/layout and copy link; screenshots at 390px and WebKit iPhone sizes |
| [13-redo-fix.md](13-redo-fix.md) | Redo fix (2026-12-31) | Skill loaded via the Skill tool; "Redo requested" shows the reason and "Submit a new proof" or "campaign has ended"; "Same handle as #N"; demo-style status card and local time; full redo flow on preview at 390px; preview and production deploys, 15/15 pages on both |
| [14-phase4.md](14-phase4.md) | Phase 4 (2026-12-31) | Skill loaded via the Skill tool; Bedrock integration (Nova Lite, eu-north-1, pinned, preview only), one test call; Check rules (ownership, saved readings, DB limits, RLS), Must include, demo saved AI results; pass marks pre-registered and missed (23/30 authors exact, 4 wrong Doesn't match), so Bedrock is left out; preview checks 32/32, RLS 43/43, pages 15/15 |
| [15-phase5.md](15-phase5.md) | Phase 5 (2026-12-31) | Skill loaded via the Skill tool; rules-check 404 without Bedrock; queue "Loading…" fix; README rewrite; deletion retest on one throwaway preview campaign (14/14, no model call); preview 3d0xd8r51a (Phase 2 43/43, Phase 4 32/32, pages 15/15); production 95bp1if6cj with the Phase 4 migration (pages 15/15, Test #1 counts unchanged, no AI feature shown); then frozen |

All sessions used region `eu-north-1` and permissions `scoped`; sessions 01-08 used `preview` only, sessions 09-13 also `production` (12 and 13: deploys and read-only page checks only); session 14 `preview` only; session 15 `preview` and `production` (production: deploy and read-only checks).
