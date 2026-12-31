# 15: Phase 5: final cleanup, production deploy, freeze (2026-12-31)

Redacted: account ID, bucket names, test accounts and their credentials, backend URL and publishable key, local paths,
campaign and proof ids. Reviewer decision: Bedrock stays out, no second attempt, no engine changes. No Bedrock call was
made in this session. Only one campaign was deleted: the new throwaway campaign created for step 4 on preview.

## Skill
- `aws-amplify` loaded through the Skill tool. Read: SKILL.md (Critical Rules: production deploy only with the
  user's yes, here given by the forwarded reviewer brief), `references/backend-endpoint.md` (`backend info -e <env>`
  for the production backend URL used by the read-only count check).
- Commands: `aws amplifygen3 app list`, `integration list`, `integration get --name nova_lite` (referenced by
  `preview` only), `env list`, `env get -e production` (Permissions: Scoped), `deployment list -e production`,
  `deploy -e preview`, `deploy -e production`, `backend info -e production`, `db lint --env production --psql <psql>`.

## 1. Rules-check without Bedrock
- `bedrockConnected()` (`src/server/rules-check-route.ts`): true only when `BEDROCK_MODEL_ID` and `BEDROCK_REGION`
  are set at runtime. `POST` and `GET /api/reviewer/rules-check` return 404 as their first line, before reading the
  request, the sign-in token or any database, bucket or model client.
- Tests (`tests/phase5.test.ts`): with the variables unset, POST and GET (with and without a token, with a bad body)
  answer 404 and the mocked database, bucket and model are never called; with them set the route goes on as before.
- Production after the deploy: POST 404, GET `?submissionId=` 404 (with and without a token). Preview (connected):
  POST with no token 401. (A GET with a request body gets 403 from the managed firewall on both environments.)

## 2. "Loading…" instead of "All (0)"
- Cause: the queue stored the campaign before the submissions had loaded, so for a moment it showed the campaign with
  "All (0)" and "No submissions yet".
- Fix (`src/components/Dashboard.tsx`): `loadQueue()` reads the campaign and its submissions together and both are
  stored at once; until then the page says "Loading…". The filter bar and the empty row also say "Loading…" until the
  submissions are in.
- Tests: `loadQueue` does not resolve before the submissions do; empty row "Loading…" vs "No submissions yet"; first
  render (cloud and local) shows only "Loading…".
- Browser check on preview 3d0xd8r51a, with every submission-list request delayed 2 s: a cloud campaign (signed in as
  reviewer A) and `/c/demo`: "Loading…" seen, "All (0)" and "No submissions yet" never seen, then "All (n)".

## 3. README
- Rewritten: what it does, live demo link, one production screenshot
  (`docs/screenshots/phase5-prod-1280-demo.png`), how it works, test results, known limits, how to run it. The Phase 4
  miss is one short paragraph. Outdated lines removed ("it will be deployed", "Not on production; no Bedrock yet").
- Phase history moved to `docs/history.md` (with a Phase 5 entry); "How it decides" and the code layout moved to
  `docs/how-it-works.md`; one-line update in `docs/architecture.md` (Bedrock left out).

## 4. Deletion retest (preview, `scripts/check-phase5-delete.ts`)
- Created one NEW campaign "Phase 5 delete test <time>" as reviewer A; uploaded one demo proof through the contributor
  route; gave it a saved AI result by copying an existing saved reading of reviewer A (written as service_role, the way
  the route saves one): **no model call**, AI usage count unchanged (1 -> 1).
- Before: the route returned the saved result, 1 proof row, 1 saved result, image in the bucket.
- Deleted that campaign (by the id created in the run) through the app's delete route: 200, 1 image deleted, 0 left.
- After: campaign, proof, fingerprint and saved AI result rows gone; image HEAD 404 and 0 objects under the campaign
  prefix; the route answers 404 for the deleted proof. **14/14 passed.**

## 5. Checks and deploys
- Local: `npx vitest run` 21 files, **203 tests passed**; `npx tsc --noEmit` ok; `npm run build` ok.
- Preview deploy **3d0xd8r51a** (0 migrations applied, 4 skipped).
  - `check-phase2.ts --no-delete` (RLS, uploads, expired upload link): **43/43**, 3 deletion items skipped (a first run
    with `--skip-expiry` gave 42/42; rerun in full). Each run keeps its two "RLS test" campaigns.
  - `check-phase4.ts --reuse` on "Phase 4 rules test A": **32/32**, no model call.
  - Page check: **15/15** (direct open + refresh).
  - Not rerun: `check-phase3a.ts`, because it creates and deletes its own test campaigns (only the step 4 campaign may be
    deleted).
- Production baseline (read-only, counts only, service_role select): "Test #1": 5 proofs (4 pending, 1 rejected), 5
  checked, 1 with matches, 5 fingerprints; row digest recorded.
- Production deploy **95bp1if6cj**, Scoped: 1 migration applied (`phase4_rule_checks`), 3 skipped. The CLI's lint
  step did not run (no local image), so `db lint --env production` was run by hand: only `no_api_grant` on
  `ai_check_usage` and `upload_starts` (server-only by design, same as preview).
- After the deploy:
  - "Test #1" counts identical to the baseline, and the row digest unchanged; saved AI results: 0. No image
    downloaded, nothing written.
  - Page check: **15/15**.
  - No AI feature on production (browser, every non-GET request except sign-in aborted): `/`, `/demo`, `/c/demo`
    (and #100 selected), `/cloud`, `/new`, the phone-test campaign queue and a proof's detail (production test
    reviewer), its submission page: no "Check rules", "AI reading", "AI result" or "Must include"; 0 rules-check
    requests. The one blocked request was the image-link POST, so no images were loaded.

## Freeze
After this session ProofDesk is frozen: bug fixes only.

## Not checked
- Phase 3A checks (they delete their own test campaigns).
- "Test #1" in the browser: it belongs to another reviewer account, so it was checked with counts from a read-only
  service_role select, not opened in the app.
- The step 2 browser check ran on preview only (production campaigns were not opened with delayed requests).
- Two untracked temporary count scripts (read-only, no secrets) were present in `scripts/` when the production deploy
  uploaded the folder; they are not part of the built app and were deleted after the check.
- Kept on preview: test campaigns "Phase 4 rules test A", the earlier Phase 2 RLS test campaigns, four more from this
  session's two `check-phase2.ts --no-delete` runs (one per reviewer per run), and the redo-fix test campaigns.
