# aws-amplify skill: cleaned session excerpts

Short excerpts from Claude Code sessions showing that the locally installed `aws-amplify` skill (v3, Amplify Gen 3) was loaded through the Skill tool and its `aws amplifygen3` commands were used. The raw `.jsonl` logs are kept outside this repository.

Redacted throughout: the AWS account ID (`<ACCOUNT_ID>`), ARNs that contain it, role session IDs, emails, local paths (shown as `<project>` or `~`), the smoke-test bucket name, presigned URLs and the throwaway smoke app's URL. No keys or tokens appear in the logs used here. Commands are shortened; outputs are trimmed with `…`.

| File | Session | What it shows |
|-|-|-|
| [01-smoke-deploy.md](01-smoke-deploy.md) | smoke (2026-12-30) | Skill loaded; fullstack Gen 3 app created and deployed to `preview`; write and read against Postgres |
| [02-s3-integration-test.md](02-s3-integration-test.md) | S3 smoke (2026-12-30) | Skill loaded; S3 integration connected; scoped session policy; presigned upload and download |
| [03-phase1-skill-check.md](03-phase1-skill-check.md) | Phase 1 resume (2026-12-31) | Skill loaded to check how ProofDesk deploys (no aws commands) |
| [04-proofdesk-deploy.md](04-proofdesk-deploy.md) | release (2026-12-31) | ProofDesk created and deployed to `preview` |
| [05-phase15.md](05-phase15.md) | Phase 1.5 (2026-12-31) | Skill loaded; Phase 1.5 redeployed to `preview`; live check of What's different, 390/600px layout, favicon |

All sessions used region `eu-north-1`, `preview` only, permissions `scoped`.
