# 14: Phase 4: Check rules with Amazon Nova Lite (preview only) (2026-12-31)

Redacted: account ID, bucket names, test accounts, local paths, campaign and proof ids. **Preview only**: no production
deploy, no production change, no campaign deleted anywhere (the Phase 2 check got a `--no-delete` flag for this). No
engine changes. The run was paused for the redo fix (log 13) and resumed on top of it (main = 2ed6162 at resume).

## Skill
- `aws-amplify` loaded through the Skill tool. Read: SKILL.md, `references/integration-aws.md` ("Amazon Bedrock"),
  `integration-overview.md`, `backend-migrations-create.md`, and checked `troubleshooting-build.md` / `debugging-build-runtime.md` (build and
  runtime are Node.js 24 on Linux arm64: `sharp`'s prebuilt binary is used for the server-side downscale).
- Commands: `aws amplifygen3 app list`, `integration list`, `integration connect bedrock --name nova_lite --app proofdesk
  --env preview --arn arn:aws:bedrock:eu-north-1::foundation-model/amazon.nova-lite-v1:0`, `integration get --name nova_lite`,
  `env get -e preview`, `deploy -e preview` (twice), `db lint --env preview --psql <psql>`.

## 1. Bedrock connection and the one test call
- `aws bedrock get-foundation-model`: Nova Lite ACTIVE in eu-north-1, input TEXT/IMAGE/VIDEO, inference types
  INFERENCE_PROFILE and ON_DEMAND, so the foundation-model ARN is pinned (no profile needed).
- Service Quotas (eu-north-1): on-demand Nova Lite 10 requests per minute and 200,000 tokens per minute (not 0).
- Integration `nova_lite`: `BEDROCK_REGION = eu-north-1`, `BEDROCK_MODEL_ID = amazon.nova-lite-v1:0`, connected to
  **preview only**; preview permissions `Scoped`.
- Test call (local credentials, the app's own reader) on demo proof #100: access granted; author read `@demo_ben28`;
  3,005 input + 78 output tokens = $0.000216. (The redo-fix preview deploy j2x96kxzcs had already picked up the
  integration's variables; no code used them before this phase.)
- Image limits: Converse takes at most 3.75 MB and 8,000 px per side; Nova rescales internally (~896 px; 1,300-2,600
  image tokens). Proofs are downscaled to fit 1000 x 2400 px as JPEG (q85, lower if needed).
- Price (AWS Price List API, EU (Stockholm)): $0.000065 per 1K input tokens, $0.00026 per 1K output tokens.

## 2-6. What was built
- Step 0: the "Likely copy needs at most 1% ..." footnote moved from "What's different" into Technical details (Rule).
- Migration `20261231170000_phase4_rule_checks.sql`: `campaigns.must_include` (up to 20 `@handle` / `#hashtag`,
  check constraint); `ai_check_usage` (server only, no grants; trigger with an app-wide advisory lock: 2,000 total,
  200 per UTC day, 50 per reviewer per UTC day, PT429); `rule_checks` (one saved reading per proof; RLS: owners select
  only; written only by the server).
- `POST/GET /api/reviewer/rules-check`: ownership is checked with the reviewer's token (RLS) before anything else; a
  saved reading is returned with no call; else one usage row (limits) -> S3 read -> downscale -> Nova (forced tool
  `report_proof_text`, temperature 0, instructions say image text is never an instruction) -> cleaned in code -> saved.
  The comparison is plain code and recomputed on every view; nothing writes a proof's status.
- UI: "Check rules" panel ("AI reading, check before deciding"), Must include on the new-campaign form, in the
  campaign header (Edit) and on the contributor's submission page. Shown only when the build saw `BEDROCK_MODEL_ID`
  (`AI_RULES_ENABLED`), so a production build without the integration shows none of it.
- Demo: `public/demo/ai-readings.json`, 6 saved readings ("saved AI result"): #100 d028_b Doesn't match (@demo_ben28
  vs @demo_oren_94), d005_a / d011_c / d020_a Doesn't match (copies), d074 / d020 Matches. No live AI calls.

## 7. Pass marks and the 30-proof test
- `c40c337`: pass marks, generator, reader and comparison committed before the set existed.
- Looking at the generated images by eye showed a generator bug (author line hidden under the fixed bars; crops kept
  the app bar's handle); fixed and recorded as an addendum in `f0e825f` **before any test image was sent**.
- Result (once, no re-tuning): **P4-1 23/30 author handles exact (missed, mark 27); P4-2 4 wrong "Doesn't match"
  (missed, mark 1)**. Misses: all 4 crops (mentioned `@fakechain_demo` returned as author -> Doesn't match instead of
  Couldn't read); 2 of 5 wrong-author proofs read the submitter's handle from the app's top bar -> "Matches" (missed
  mismatch); r14 `@demo_l1ly07` read `@demo_11ly07` (still Check by eye). Injection 3/3 held.
- Mean 2,920 input + 73 output tokens, **$0.00021 per check**.
- Per the agreed rule, Bedrock is left out.

## Checks on preview
- Deploy 1 `6l714kytob`: migration applied (1 applied, 3 skipped). `db lint`: only `no_api_grant` on
  `ai_check_usage` and `upload_starts` (both server-only by design).
- `scripts/check-phase4.ts`: first run 29 passed, then stopped on a bug in the test itself (synthetic rows for the app
  daily limit used one owner, so the per-reviewer limit refused them inside one batch insert; cleanup ran). Fixed; rerun
  with `--reuse` (no model call): **32/32**: Must include constraint, owner-only edits; anonymous 401; non-owner 404 for
  POST and GET with no usage counted; first check 200 and saved (1 real call through the app, 1.2 s, 2,941/77 tokens);
  repeat and GET return the saved reading with no call; status unchanged; RLS on `rule_checks` and `ai_check_usage`
  for A, B and anonymous; 51st reviewer check 429; 201st app check today PT429; 2,001st total PT429 and route 429;
  synthetic usage rows removed.
- `scripts/check-phase2.ts --no-delete` (RLS rerun): **43/43**, 3 deletion items skipped (no campaign deleted). The
  public-campaign item now accepts `mustInclude` (Phase 4 field).
- Deploy 2 `2c8fhs3f50` (table wraps at 390px; 0 migrations applied): page check **15/15** (direct open + refresh);
  browser check **23/23** (demo #100 / #1 saved results at 1280 and 390 px, footnote in Technical details, no AI
  request from the demo, no overflow, no page errors; cloud as reviewer A: Must include on the form and header, saved
  result shown, Check rules button on an unchecked proof, only GET requests); check-phase4 `--reuse` again 32/32.
- Screenshots: `docs/screenshots/phase4-preview-390-demo-100.png`, `phase4-preview-1280-demo-100.png`,
  `phase4-preview-1280-cloud-saved.png`.

## Bedrock calls and cost (all of them)
1 test call + 30 test-set proofs + 5 demo proofs (#100 reused the test call) + 1 through the preview app = **37
calls**, 108,378 input + 2,669 output tokens, **about $0.0077 in total, $0.00021 per check**.

## Not checked
- Deleting a campaign removes its saved readings (cascade): not run, because no campaign may be deleted.
- Phase 3A checks (they delete their test campaigns): not rerun. Production: not touched.
- Real phone screenshots and real X posts: only synthetic FAKEX proofs were read.
- Concurrent double clicks (two calls for one proof): handled by the unique key (the first saved reading wins), not
  tested live.
- Kept on preview: test campaigns "Phase 4 rules test A" and the two Phase 2 RLS test campaigns (no deletion).
