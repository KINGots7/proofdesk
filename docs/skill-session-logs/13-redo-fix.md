# 13: Redo fix: "Redo requested" can be acted on, "Same handle as #N", status card and local time (2026-12-31)

Redacted: account ID, bucket names, test accounts, local paths. No engine or database changes (no migration; deploys
reported "0 applied, 3 skipped"). No production campaign or submission was created, changed or deleted; production got
only the deploy and the read-only page checks. No campaign was deleted anywhere. Phase 4 (Bedrock) not started; the
Bedrock integration a paused Phase 4 run connected to preview was not touched.

## Skill
- `aws-amplify` loaded through the Skill tool at the start of the session (Gen 3: `amplify.jsonc` present).
- Commands used: `aws amplifygen3 app list`, `env list`, `deploy -e preview` (twice), `deploy -e production`,
  `deployment list -e production`.

## Change (reviewer instruction, plus one layout item added mid-run)
- `/s/[id]/status/[sid]`, status "Redo requested": the reviewer's reason and, while the campaign is open, a
  "Submit a new proof" button linking to `/s/<campaign>`; once the campaign has ended, "This campaign has ended, so a
  new proof can no longer be submitted." The new proof is a new submission (own id, own status link); the first proof
  stays "Redo requested".
- `GET /api/public/submissions/<sid>` now also returns `campaignId` and `campaignEnded` (both already public through
  the campaign link). The end rule (`23:59:59 UTC` on `ends_at`) is shared with the upload route
  (`campaignHasEnded` in `src/server/validate.ts`), so the status page and the 410 agree.
- Reviewer: a proof flagged (Likely copy / Needs a look) against an earlier proof from the same X handle (case-insensitive)
  shows a "Same handle as #N" label in the detail header and in the queue's status cell (`sameHandleFlagMatch` in
  `src/data/logic.ts`). "Same post" matches are not flags and don't count.
- Layout only (added mid-run): the cloud status page now uses the demo status page's card and coloured status label
  (`pill st-<status>`), and shows the submit time in the visitor's local time, e.g. "Submitted 31 Dec 2026, 16:39".
- Commits `8720d85` (fix) and `fa92ee7` (layout). Tests: `tests/redo-fix.test.ts` (end rule, offer, RedoBox render,
  same-handle with the full flow on a MemoryStore, local time format).
- `npx vitest run`: 19 files, 166 tests passed. `npx tsc --noEmit`: ok. `npm run build`: ok.

## Preview
- `aws amplifygen3 deploy -e preview` -> `01msljlhak` (fix), then `j2x96kxzcs` (fix + layout), both succeeded.
- Full redo flow on `j2x96kxzcs`, Chrome at 390x844 (mobile, time zone Africa/Lagos, UTC+1), test reviewer A, synthetic
  demo images, new test campaigns "Redo fix test (open)" and "Redo fix test (ended)" (kept, not deleted):
  1. Contributor submits #1 `@redo_dora` and #2 `@redo_sam` -> "Pending review" in the card, grey label.
  2. Reviewer: #1 -> Ask for redo, reason "Please show the whole post, including your quote".
  3. Contributor reloads #1 -> "Redo requested" (amber label, inside the card), reason, "Submit a new proof" ->
     `/s/<campaign>`. Submitted time "31 Dec 2026, 16:39" = stored 15:39 UTC in UTC+1. No horizontal overflow.
  4. Button -> submit page -> new proof (same image re-encoded, handle typed as `redo_dora`) -> new submission id;
     the old status page still says "Redo requested".
  5. Reviewer: #3 "Likely copy of #1" + **"Same handle as #1"** (detail and queue); #2 (other handle): no label.
  6. Ended campaign: #1 `@redo_eli` -> Ask for redo; then, as reviewer A on preview, its end date moved to yesterday
     (own campaign, RLS). Status page: reason + "This campaign has ended", no button; a new upload is refused with
     "This campaign has ended".
  - No page errors, no 5xx. (A first run stopped early on a test-script wait, not an app fault; the rerun on new
    campaigns passed.)
- Screenshots (test data only): `docs/screenshots/redo-fix-390-open-campaign.png`,
  `docs/screenshots/redo-fix-390-ended-campaign.png`, `docs/screenshots/redo-fix-390-reviewer-same-handle.png`.
- Page check: 15/15 (direct open + refresh).

## Production (reviewer approved this deploy)
- `aws amplifygen3 deploy -e production` -> **51awom03ub**, succeeded (0 migrations applied, 3 skipped), active.
- Page check: 15/15 (direct open + refresh). The served status-page chunk contains the new redo box.
- Not checked on production: the redo flow itself (no test campaigns on production by rule); a real phone.
