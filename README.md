# ProofDesk

ProofDesk helps Web3 campaign managers review contributor proof screenshots (for example a screenshot of an X post a contributor made or engaged with) and flags duplicate or stolen proofs.

The duplicate check runs **in the browser** (and in Node for tests and evaluation): OpenCV compiled to WebAssembly ([`@techstark/opencv-js`](https://www.npmjs.com/package/@techstark/opencv-js)) for ORB feature matching, plus pure-TypeScript perceptual hashes (pHash/dHash, compatible with Python `imagehash`). There is no server-side image processing and no AI in the duplicate check. Built for the AWS "Amplify Your Ideas" hackathon; it will be deployed on AWS Amplify.

## Layout

- `src/engine/`: framework-free duplicate-check engine (`index.ts` is the public API, `node.ts` is the Node-only image loader, `browser.ts` is the canvas loader, `clock-tesseract.ts` is optional status-bar clock OCR)
- `src/app/`: Next.js (App Router) app
- `scripts/compare.ts`: CLI that compares two images
- `scripts/eval-real.ts`: evaluation on private real screenshots in `eval/private/` (git-ignored, never committed)
- `eval/spike-reference/`: the Python feasibility spike the engine was ported from

## How it decides

For two screenshots A and B it computes pHash/dHash distances, ORB matches (1500 features, ratio 0.75, RANSAC 5 px) restricted to the content band (13%–88% of the height, which excludes the status bar and nav bar), and how many of 10 horizontal strips of that band contain matches. Results are `same-image`, `same-screen-details` or `not-duplicate`, with human-readable reasons and matched regions for the UI. All thresholds are in `src/engine/config.ts`.

```ts
import { init, fingerprint, compare } from "@/engine";
await init();                       // loads opencv.js once
const fpA = fingerprint(imageDataA); // JSON-serialisable, store it
const result = compare(fpA, fingerprint(imageDataB));
```

## Run

```bash
npm install
npm test                                   # vitest
npm run typecheck
npm run compare -- a.jpg b.jpg [--ocr]     # prints the JSON result
npm run eval [-- --ocr]                    # needs eval/private/ (not in git)
npm run dev                                # Next.js dev server
```

`--ocr` enables the status-bar clock tie-breaker (tesseract.js). It is only used for borderline pairs and downloads the English `tessdata_fast` model on first use.

## License

MIT, see [LICENSE](LICENSE).
