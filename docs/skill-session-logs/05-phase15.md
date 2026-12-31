# 05: Phase 1.5 preview redeploy (2026-12-31, ~01:31–01:58 UTC)

ProofDesk redeployed to `preview` in eu-north-1 after the Phase 1.5 work (second stage, "What's different" view, layout fixes, favicon), following the skill (`references/deployment-deploy.md`). Production was not deployed. The session hit the usage limit right after the first live check; the full live check was finished in a later session (see the end of this file).

## Skill loaded
```
Skill {"skill": "aws-amplify", "args": "Redeploy the existing ProofDesk Next.js app (amplify.jsonc already present, Gen 3, eu-north-1, Basic plan) to the preview environment only, never production."}
→ Launching skill: aws-amplify
sed -n 1,80p references/deployment-deploy.md; cat amplify.jsonc
→ `deploy` (default `preview`; `-e production` after the user confirms) uploads the working tree minus `node_modules`, `.git` and ignored paths …
```

## Commands and outcomes
```
$ aws amplifygen3 app list
NAME       UPDATED AT
proofdesk  2026-12-31 01:35 WAT
$ git status --short --ignored | grep -v 'node_modules\|^!! eval/\|\.next'   # check what would be uploaded
!! next-env.d.ts
!! public/tesseract/…                 # copied at build time, ignored
$ ls -a | grep -i 'env\|secret'
next-env.d.ts                         # no .env or secret files; eval/private and eval/out are ignored, so not uploaded

$ aws amplifygen3 deploy -e preview
Deploying to App "proofdesk"
→ Uploading files
✓ Files uploaded in 4.5s
DeploymentID xhobji4vzk created in Environment preview!
  Visit:    https://preview-h4xl--proofdesk.amplify.app
  Monitor:  https://eu-north-1.console.aws.amazon.com/amplifygen3/apps/proofdesk/deployments/preview/xhobji4vzk
  → Queued...
  → In progress...
  ✓ Built in 12s
  ✓ Deployed in 7.5s
  ✓ Deployment succeeded! (22s)
✓ https://preview-h4xl--proofdesk.amplify.app answers 200

$ aws amplifygen3 env get -e preview | grep -iE 'active|permission|url'
URL:         https://preview-h4xl--proofdesk.amplify.app
Active deployment: …
  Permissions:       Scoped
```

## Verification (preview URL, same session)
```
GET /  /demo  /demo/fool  /c/demo  /icon.svg  /demo/<demo image>.jpg  /demo/pairs/<pair>.jpg  /tesseract/worker.min.js → 200 each
GET /demo/demo.json → endsAt 2027-03-31, 100 submissions, with matches: 21, Likely: 8
Headless Chrome, 21 page/width checks (390 / 600 / desktop) → overflow rows: 0 of 21
→ usage limit reached here
```

## Live check finished in the next session (no redeploy)
```
Headless Chrome against the preview URL:
/c/demo → All (100), Likely copy (8), Needs a look (13); 21 flagged rows
#98 (Needs a look: possible copy of #80) → "What's different" tab selected by default;
  "Content: 217 of 431 areas differ (50.3%), 20 marked regions"; 44 marked boxes drawn over the two images
390px and 600px: queue, pair view and /demo/fool → scrollWidth == innerWidth (no sideways scroll), no badge clipped
Favicon: <link rel=icon> /icon.svg → 200 image/svg+xml
Campaign header: "Ends 2027-03-31"; no page errors
```
Screenshots: [../phase15-live-whats-different.png](../phase15-live-whats-different.png), [../phase15-live-390px.png](../phase15-live-390px.png), [../phase15-live-600px.png](../phase15-live-600px.png)
