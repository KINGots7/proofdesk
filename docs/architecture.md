# ProofDesk architecture (milestone 1 decision, 2026-12-17 WAT)

## Choice
- **Next.js (App Router, TypeScript) on AWS Amplify Gen 3** (`amplify.jsonc`, `aws amplifygen3 deploy`), Basic plan ($0).
- **The duplicate check runs in the browser** (and in Node for tests/eval): OpenCV compiled to WebAssembly (`@techstark/opencv-js`) for ORB + RANSAC, and pure-TypeScript pHash/dHash. OCR of the status-bar clock is an optional, lazy tie-breaker (tesseract.js, also WASM).
- Each upload is turned into a small JSON **fingerprint** (hashes + ORB keypoints/descriptors + clock) in the reviewer's/contributor's browser. Fingerprints are stored in the **Amplify Gen 3 backend (managed PostgreSQL + PostgREST data API, RLS)**, so new uploads are compared against stored fingerprints without re-downloading images.
- Images: **S3 bucket connected with an Amplify S3 integration** (server-side presigned uploads from a Next.js route handler) with an S3 lifecycle rule + "campaign ended" job deleting images (auto-delete requirement). The "Try the demo" dataset ships as static assets, so the demo needs no sign-up and no S3.
- **Bedrock** (Amplify Bedrock integration, server-side route) only for task-rule checks in a later milestone. The duplicate check never calls AI. *Update (Phase 5): tried in Phase 4 on preview, missed its pass marks and left out; not connected to production.*

## Why
- Amplify Gen 3 server compute is Node (OpenNext; ~60 s route timeout, ~10 s middleware) and the Basic plan allows only **5 vCPU-hours/month including builds**. Running OpenCV per comparison on the server would burn that allowance and needs native binaries; Gen 3 has no first-class Python functions or containers (that would mean Lambda/ECS outside Amplify, extra cost and moving parts).
- In the browser the cost is zero, scales with the number of reviewers, and works the same in the local demo and in production. The same TypeScript engine runs in Node, so the eval harness measures exactly the code that ships.
- Backend on Basic: 100 BCU-hours/month per backend, 1 GB DB per branch; fingerprints are a few KB each, so thousands of proofs fit. Risk: free-plan backends pause after 7 days without use and a request does not resume them — keep the demo independent of the backend (static demo data) and resume (`aws amplifygen3 backend resume`) before judging.
- S3 and Bedrock are billed to the AWS account (covered by the Free plan credits); usage here is tiny.

## Sources
- https://docs.amplify.aws/ai/llms.txt, Amplify user guide: core concepts, pricing, frameworks, SSR support (timeouts), integrations, S3 integration, local backend.
- https://docs.aws.amazon.com/amplify/latest/userguide/backend-capacity.html (pause rules).
