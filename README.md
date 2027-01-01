# ProofDesk

ProofDesk helps Web3 campaign managers review contributor proof screenshots (for example a screenshot of an X post a
contributor made or engaged with) and flags duplicate or stolen proofs. A reviewer creates a campaign and shares its
link; contributors upload a screenshot without an account; the reviewer sees each proof with "Likely copy of #N",
"Needs a look: possible copy of #N" or nothing, with the evidence, and approves, rejects or asks for a redo.

**Live demo:** https://proofdesk.amplify.app/demo (no sign-in: a preloaded campaign of 100 synthetic proofs, and
"Try to fool it", which runs the real engine on a proof you edit in your browser). The app: https://proofdesk.amplify.app

![The demo review queue on production: a flagged pair with "What's different"](docs/screenshots/phase5-prod-1280-demo.png)

Built for the AWS "Amplify Your Ideas" hackathon, on AWS Amplify Gen 3 (eu-north-1, Basic plan).

## How it works

- **The duplicate check runs in the browser**, not on a server and with no AI: OpenCV compiled to WebAssembly
  ([`@techstark/opencv-js`](https://www.npmjs.com/package/@techstark/opencv-js)) for ORB feature matching, plus
  pure-TypeScript perceptual hashes (pHash/dHash). The same TypeScript engine (`src/engine/`) runs in Node for the
  tests and the evaluation, so the numbers below measure the code that ships.
- **First stage** (flag or not): hash distances and ORB matches inside the content band (status and nav bars
  excluded), counted over 10 horizontal strips; a uniform border or re-frame is trimmed first.
- **Second stage** (only for flagged pairs, the "difference check"): the later proof is aligned onto the earlier one
  and small tiles are compared. **Likely copy** = at most 1% of content tiles differ and the status bar matches;
  every other flagged pair is **Needs a look**. Only the later proof of a pair is flagged, and reviewers see measured
  evidence ("matching areas: 8 of 10 strips", "What's different" with the areas boxed). Contributors never see flags.
- **Cloud** (Amplify Gen 3 backend): reviewers sign in with email and password; Postgres row level security means each
  reviewer sees only their own campaigns. Uploads go to a private S3 bucket through short-lived presigned links (JPEG,
  PNG or WebP, at most 10 MB, checked after upload). The reviewer's browser fingerprints new proofs and saves the
  results. Postgres enforces upload and campaign limits. Deleting a campaign deletes its rows and images; images
  expire after 90 days anyway.
- Details, thresholds and the code layout: [docs/how-it-works.md](docs/how-it-works.md). Architecture decision:
  [docs/architecture.md](docs/architecture.md).

## Test results

Every pass mark was committed before the test set it was measured on existed, and each set was evaluated once.

| What | Result |
|-|-|
| Honest people marked "Likely copy" (N = 100, held-out synthetic and real sets, 4 compression levels) | 0% at every level (Phase 1, mark <= 2%); 0 of 3,900 honest pairs on a fresh same-post set (Phase 1.5). Zero events, so the 95% bound still allows a few percent |
| Copies caught | 93-100% synthetic held-out, 9/9 real (Phase 1, mark 90%); 49-50 of 50 on the fresh same-post set (Phase 1.5) |
| "Same post, different screenshot" level (Phase 1.6) | missed: 44 of 50 copies caught at every level (mark 90%), so it stays off |
| Crop rescue (Phase 3C / 3D) | rule kept at 40 inliers: no change in honest results, 9 of 10 top crops caught on the test set |
| Unit tests | `npx vitest run`: 23 files, 227 tests |
| Row level security, uploads, limits (on the deployed preview) | Phase 2 checks 43/43 with `--no-delete` (46/46 with deletion in Phase 3B), Phase 3A 36/36 (Phase 3B), Phase 4 32/32; deleting a campaign removes its proof, image and saved AI result, 14/14 (Phase 5) |
| Pages (direct open and refresh, preview and production) | 15/15 |
| "Try to fool it" speed (mid-range phone profile, Slow 4G, 4x CPU) | final verdict identical on 30/30 proofs x presets; "Recompressed": first match shown 4.3 s after the click once the engine has loaded while editing (before: 143 s, the old code loaded the engine only at the click); [docs/fool-fast](docs/fool-fast/README.md) |
| Engine download (same profile) | opencv.js served gzipped, 3.75 MB instead of a 24.6 MB uncompressed chunk (cached for a year), with "Loading the checker… N%"; engine ready 20 s after a click at once instead of 122 s; "Recompressed" verdict 40.5 s instead of 142.8 s; verdicts 30/30 identical with the new loader and with its fallback (today's chunk); [docs/engine-download](docs/engine-download/README.md) |

**Phase 4, AI "Check rules": missed, so left out.** We tried reading the post's author handle from each proof with
Amazon Nova Lite (Bedrock) to compare it with the submitted handle. On 30 pre-registered synthetic proofs it read
23 author handles exactly (mark: 27) and gave 4 wrong "Doesn't match" results (mark: at most 1): on cropped proofs it
named a mentioned handle as the author, and twice it took the handle in the app's top bar, hiding a real mismatch.
As agreed in advance, Bedrock is not connected to production, the feature does not appear there, and it will not be
retried. Details: [docs/phase4-pass-marks.md](docs/phase4-pass-marks.md).

Full numbers: [docs/eval-results.md](docs/eval-results.md). Phase-by-phase history: [docs/history.md](docs/history.md).

## Known limits

- Two separate screenshots of the same post by one person can pass as different proofs.
- Campaigns where everyone screenshots one post: most honest people get "Needs a look" (about 96-99% at N = 100 on the
  synthetic same-post sets), because honest screenshots of the same post look alike. Never "Likely copy" by itself.
- Heavy crops can get through, especially crops from the top around a large blurry image (see
  [docs/eval-results.md](docs/eval-results.md), Phase 3C / 3D).
- A crop that removes the status bar is at most "Needs a look".
- The test sets are synthetic (one renderer) plus a small private real set; rates are estimates, not guarantees.
- The duplicate check runs in the reviewer's browser, so new proofs are checked when the reviewer opens the campaign.
- No AI rule checks (see Phase 4 above).

## Run it

```bash
npm install
npm test                                   # vitest
npm run typecheck
npm run dev                                # Next.js dev server: /demo works with no backend
npm run compare -- a.jpg b.jpg [--ocr]     # compare two images, prints the JSON result
npm run eval:all                           # full evaluation harness, ~25 min on 1 CPU
```

`--ocr` enables the optional status-bar clock tie-breaker (tesseract.js; downloads the English model on first use).
Signed-in campaigns need an Amplify Gen 3 backend: `aws amplifygen3 deploy` (environment `preview` by default) builds
and deploys the app with its migrations (`migrations/`). Preview: https://preview-h4xl--proofdesk.amplify.app

## License

MIT, see [LICENSE](LICENSE).
