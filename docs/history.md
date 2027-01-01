# ProofDesk phase history

Moved from the README in Phase 5 (2026-12-31). Each section was written when its phase finished, newest first, so
"preview only" and similar notes describe the state at that time. Current state: [README](../README.md). Session logs:
[skill-session-logs/](skill-session-logs/README.md).

## Phase 5: final cleanup (production)

The rules-check route answers 404 before touching the database when Bedrock is not connected; the review queue shows
"Loading…" until a campaign's submissions are loaded (it used to show "All (0)" and "No submissions yet" for a moment);
the README was rewritten and this history moved here; deleting a campaign was retested on preview with a saved AI
result (14/14); preview deploy 3d0xd8r51a, production deploy 95bp1if6cj, which applied the Phase 4 migration (Bedrock is
not connected there; the rules-check route answers 404 and no AI feature shows). Log:
[15-phase5.md](skill-session-logs/15-phase5.md). After Phase 5 the project is frozen: bug fixes only.

## Phase 4: Check rules with Amazon Nova Lite (preview only; pass marks missed, so Bedrock is left out)

On preview, a reviewer can press "Check rules" on a proof. The server confirms that the reviewer owns the proof, reads the
image from the private bucket, shrinks it to fit 1000 x 2400 px and sends it to Amazon Nova Lite (`amazon.nova-lite-v1:0`,
eu-north-1, through the Amplify Bedrock integration pinned to that model, `scoped`). Through one forced tool call the
model returns only the post author's handle, the visible handles, the hashtags and what it can't read. Text in the
image is treated as data. Plain code (`src/lib/rules-check.ts`) compares this with the submitted handle and the
campaign's optional "Must include" list: "Matches", "Doesn't match", "Couldn't read" (cropped or hidden) or "Check by
eye" (only 0/O or 1/l/I differ). Every result is labelled "AI reading, check before deciding" and never changes a
proof's status. Each reading is saved, so viewing it again costs nothing. Postgres enforces the limits (50 checks per
reviewer per day, 200 per day and 2,000 in total for the app). Owners can read their saved readings through row level
security; only the server can write them. The demo shows a "saved AI result" for 6 proofs, including #100 (submitted
by @demo_oren_94, post by @demo_ben28: "Doesn't match"), and makes no live AI calls.

Pre-registered test ([docs/phase4-pass-marks.md](phase4-pass-marks.md), 30 synthetic proofs): **23 of 30 author
handles read exactly (mark: 27)** and **4 wrong "Doesn't match" (mark: at most 1)**, so both marks were missed. On all
4 cropped proofs the model named a mentioned handle as the author. On 2 of 5 wrong-author proofs it took the handle in
the app's top bar, which turned a real mismatch into "Matches". Prompt injection held 3 of 3. Cost was about $0.00021
per check. As agreed in advance, Bedrock is left out: the feature appears only in builds where the Bedrock integration
is connected (preview), so production does not show it.

## Redo fix (production)

On a cloud campaign, a "Redo requested" status page shows the reviewer's reason and a "Submit a new proof" button
(the new proof is a new submission) while the campaign is open, or says the campaign has ended. A proof flagged
against an earlier proof from the same X handle shows the reviewer "Same handle as #N". The status page uses the demo's
status card and coloured label, with the submit time in the visitor's local time. No engine or database change.
Screenshots: [open](screenshots/redo-fix-390-open-campaign.png), [ended](screenshots/redo-fix-390-ended-campaign.png),
[reviewer](screenshots/redo-fix-390-reviewer-same-handle.png); log: [13-redo-fix.md](skill-session-logs/13-redo-fix.md).

## Phase 3B (production; details: [docs/phase3b.md](phase3b.md))

Live at https://proofdesk.amplify.app (eu-north-1, permissions `scoped`, its own database, sign-in users and private
bucket). Before the deploy, on preview: the upload limit was raised to 60 starts per hashed address per hour (new
migration) and old upload-start records are now deleted on every upload start; Phase 3A checks 36/36, Phase 2 / RLS
checks 46/46. The daily health Action now calls production. The phone upload test is pending.

## Phase 3A (preview only; details: [docs/phase3a.md](phase3a.md))

Creating a campaign now means signing in and creating a cloud campaign (local creation removed; the demo is
unchanged). Postgres enforces 60 upload starts per hashed address per hour (10 before Phase 3B), 500 submissions per campaign and 20
campaigns per reviewer, answered with a clear 429. Each upload link works once (`If-None-Match: *` is signed), image
links are refreshed before they expire and retried once, abandoned uploads older than an hour are deleted on each
upload start, and `/api/health` is called daily by a GitHub Action. On preview: 31 of 31 Phase 3A checks and 46 of 46
Phase 2 checks passed. Production (Phase 3B) is prepared in [docs/phase3b-plan.md](phase3b-plan.md).
ProofDesk is strongest when each person submits their own post; see [docs/pitch.md](pitch.md).

## Phase 2 (preview only; details: [docs/phase2.md](phase2.md))

Reviewers sign in with email and password and see only their own campaigns (Postgres row level security). Contributors
upload through the campaign link with no account: the server returns a 120 s presigned S3 PUT link (JPEG, PNG or
WebP, at most 10 MB, type and size signed), then checks the stored file's first bytes. The reviewer's browser downloads
each proof through a 300 s link, fingerprints it with the same engine and saves fingerprints and results. Deleting a
campaign removes its rows and images; an S3 lifecycle rule expires any image after 90 days. On preview, 46 of 46
checks passed with two reviewer accounts and one anonymous visitor. (At the time it was not on production; production
came in Phase 3B, and Bedrock was tried in Phase 4 and left out.)

## Phase 1.6 results (details: [docs/eval-results.md](eval-results.md), "Phase 1.6")

The reviewer's "Same post, different screenshot" rule (not flagged, own filter) was pre-registered with its pass marks
([docs/phase16-pass-marks.md](phase16-pass-marks.md), commit `4160243`) before a new same-post set (seed 20261233,
5 new fake posts) existed, then evaluated once. Honest Likely copy stayed at 0%, but only **44 of 50 copies (88%)** were
caught at every compression level (mark: 90%): 6 re-rendered copies (scroll +-4 px, badge change) were labelled
"Same post". So, as agreed in advance, **the app keeps the Phase 1.5 rule** (`diffSamePost: false`), "Needs a look" is
sorted by strongest match, and Phase 2 started. With the rule on, the demo would show 10 flagged of 100 (all copies)
and honest "Needs a look" on the new same-post set would fall from ~98% to ~31% of people at N = 100. The Signals
table's clipped "Rule" column is fixed.

## Phase 1.5 results (details: [docs/eval-results.md](eval-results.md), "Phase 1.5")

Rule and pass marks were committed (`2629210`) before the fresh same-post test set existed; the set (new seed, 5 new fake posts, 200 honest people + 50 copies) was then evaluated once at four compression levels.

| Pass mark (fresh same-post set) | delivered | whatsapp | telegram | double | Result |
|---|---|---|---|---|---|
| <= 2% of honest people "Likely copy", N = 100 | 0.0% | 0.0% | 0.0% | 0.0% | met as measured (0 of 3,900 honest pairs; the 95% bound still allows up to 3.7%) |
| >= 90% of copies caught, both levels | 50/50 | 50/50 | 49/50 | 49/50 | met |

Copies: file edits 18-19/20 Likely copy, re-renders 15/20, clock-only edits 0/10 Likely copy (all Needs a look). What did not improve: the first stage still flags about 60% of honest same-post pairs, so nearly every honest person in a single-post campaign is "Needs a look" (98% at N = 100). Original synthetic and real sets: no honest Likely copy; caught copies that are Likely copy rose from 50-71% to 89-93% (synthetic held-out).

Demo: 100 synthetic proofs (90 people screenshotting their own fake post + 10 copies, `generate.py --demo`); the engine flags 21 (10/10 copies, 11 honest Needs a look), shown as produced.

Screenshots: [docs/phase15-whats-different.png](phase15-whats-different.png), [docs/phase15-390px.png](phase15-390px.png), [docs/phase15-600px.png](phase15-600px.png).

## Phase 1 results (details: [docs/eval-results.md](eval-results.md), "Phase 1")

Pass marks were pre-registered in [docs/phase1-pass-marks.md](phase1-pass-marks.md) (commit `cacd507`) before any Phase 1 evaluation, with a fixed tuning / held-out split (synthetic: even posts tune, odd posts are held out; real: alternate originals by prefix). The "Likely copy" boundary was chosen on the tuning set only and frozen (`3d6b66b`); flag thresholds did not change. Held-out results, at all four compression levels (delivered, WhatsApp, Telegram, double):

| Pass mark (held-out) | Synthetic | Real | Result |
|---|---|---|---|
| PM1: <= 2% of honest people "Likely copy" (N = 100) | 0.0% at every level | 0.0% at every level | met as measured, but on zero events (0/190 and 0/21 honest pairs): the 95% bound cannot rule out much higher rates |
| PM2: >= 90% of copies caught (either level) | 96.4%, 92.9%, 100%, 92.9% | 9/9 at every level | met |
| PM3: same-post honest set reported | 18-21% of honest same-post pairs "Likely copy", ~95% of honest people at N = 100 | - | reported: the engine does badly on this hardest case |

Also: honest people get "Needs a look" often (58-77% of honest people at N = 100 on the synthetic held-out set; half or more of those pairs are same-post pairs the clock rule now keeps for review instead of clearing; 0% on the small real set). The same-post weakness is reported, not tuned away; proposed fixes are listed in the eval doc.

Demo: `/demo` -> "Try to fool it" lets you crop, resize, recompress, frame or clock-edit a synthetic demo proof in the browser and run the real engine on it; heavy crops get through, and the page says so.

Screenshots: [docs/phase1-likely-copy.png](phase1-likely-copy.png), [docs/phase1-needs-a-look.png](phase1-needs-a-look.png) (a clock-edited copy), [docs/phase1-try-to-fool-it.png](phase1-try-to-fool-it.png).

## Fool-fast (2027-01-01, freeze exception)
"Try to fool it" compares the 100 demo proofs cheapest hash distance first, shows the strongest match so far with
"Still checking the rest…" and preloads the engine while the visitor edits. Final verdict identical on all 30 proofs x
presets (local, preview, production); engine unchanged. Times and method: [fool-fast/README.md](fool-fast/README.md).

## Engine download (2027-01-01, freeze exception)
The browser loads opencv.js as a gzipped static file with its hash in its name (3.75 MB instead of the 24.6 MB
uncompressed chunk), decompressed with DecompressionStream and run from a blob URL, with "Loading the checker… N%";
it falls back to the old chunk if anything fails. Same opencv file and version, engine unchanged; verdicts 30/30
identical with both loaders. Times and method: [engine-download/README.md](engine-download/README.md).
