# 04: ProofDesk preview deploy (2026-12-31, ~00:35 UTC)

ProofDesk (Next.js 16, static demo, no backend) created and deployed to `preview` in eu-north-1, following the skill (`references/getting-started.md`, `references/deployment-deploy.md`). Production was not deployed.

## Skill loaded
```
Skill {"skill": "aws-amplify"}
→ Launching skill: aws-amplify
sed -n '1,80p' references/getting-started.md
→ … With no `amplify.jsonc`, `aws amplifygen3 create` detects the framework and writes it …
grep -n … references/deployment-deploy.md
→ `deploy` (default `preview`; `-e production` after the user confirms) uploads the working tree minus `node_modules`, `.git` and ignored paths …
grep -n 'adapter-nextjs' references/getting-started.md
→ `create` sets `deploy.build` to `npx @aws-amplifygen3/adapter-nextjs`. Nothing to install, nothing in `next.config`
```

## Commands and outcomes
```
$ aws amplifygen3 app list
No apps found in this account and region.
$ aws amplifygen3 app get --app proofdesk
App 'proofdesk' not found.
$ npm run build                      # local check: passes (/, /demo, /demo/fool, /new, /review static; /c/[id] routes dynamic)

$ aws amplifygen3 create --name proofdesk --region eu-north-1
Waiting for IAM role to become available...
✓ App 'proofdesk' created successfully.
Configuration file created:
    amplify.jsonc
Environments created:
  - preview  (default)
  - production
Before you deploy, set up the Next.js adapter … npm install -D @aws-amplifygen3/adapter-nextjs
                                     # not installed: the skill says npx runs it at build time; the build passed without it

$ cat amplify.jsonc
{ "name": "proofdesk", "env": { "production": {}, "preview": {} },
  "deploy": { "install": "npm ci", "build": "npx @aws-amplifygen3/adapter-nextjs", "output_directory": ".amplify" } }

$ aws amplifygen3 deploy -e preview
→ Uploading files
✓ Files uploaded in 5.1s
DeploymentID c1cm2xcqj9 created in Environment preview!
  → Queued...
  → In progress...
  ✓ Built in 19s
  ✓ Deployed in 12s
  ✓ Deployment succeeded! (33s)
  Visit:    https://preview-h4xl--proofdesk.amplify.app
✓ https://preview-h4xl--proofdesk.amplify.app answers 200 after 1s
exit=0

$ aws amplifygen3 env get -e preview
Environment: preview   App: proofdesk   URL: https://preview-h4xl--proofdesk.amplify.app
Active deployment: c1cm2xcqj9  SUCCEEDED
Permissions:       Scoped          # JSON: "EnvironmentRolePermissionMode": "SCOPED"
Git branches: None   Deploy on push: Disabled

$ aws amplifygen3 app get
App name: proofdesk   ARN: arn:aws:amplifygen3:eu-north-1:<ACCOUNT_ID>:app/proofdesk
Security  Firewall: Secured by default
Environments  preview  PREVIEW  https://preview-h4xl--proofdesk.amplify.app
              production  PRODUCTION  -
```

## Verification (preview URL)
```
GET /  /demo  /demo/fool  /review  /new  /c/demo/submit   → 200 each
GET /demo/fingerprints.bin, /demo/demo.json, /tesseract/*   → 200
Headless Chrome, /demo/fool: sample #15, preset "Clock edited + cropped + recompressed", "Upload and check"
→ "Needs a look: possible copy of #15 · Caught, at the lower level: a reviewer would look at it." (checked in 10.8 s)
→ side-by-side: "#15 Demo Ada Reyes" (earlier) vs "Your edited upload" (later), with match overlays
→ Evidence (measured): 387 matching features; matching areas: 8 of 10 strips; similar image hash (distance 4 of 64);
  different status-bar clocks 1:18 vs 9:41 (feature match kept for review)
Console: one 404, /favicon.ico (no favicon in the app)
```
Screenshot: [../phase1-preview-fool.png](../phase1-preview-fool.png)

## Plan check
```
$ aws amplifygen3 app get --output json / env get -e preview --output json
→ no plan, tier or billing field (keys: App, Backend, Environments, Security / ActiveDeployment, EnvironmentRolePermissionMode, …)
$ aws amplifygen3 list-plan-violations --target-plan BASIC
aws: [ERROR]: An error occurred (ParamValidation): Found invalid choice 'list-plan-violations' for 'aws amplifygen3'.
# The bundled API model (amplifygen3 2025-09-18) has one read-only plan operation, ListPlanViolations
# ("violations preventing an account to change flat rate plans"; PlanTier enum BASIC | PRO). Called with a SigV4-signed GET:
GET https://amplifygen3.eu-north-1.api.aws/violations?targetPlan=BASIC  → HTTP 200 {"Violations":[]}
GET https://amplifygen3.eu-north-1.api.aws/violations?targetPlan=PRO    → HTTP 200 {"Violations":[]}
```
An empty list means the account's resources fit that plan. Both are empty, so this shows the account fits Basic, but it does not show which plan is currently active. No CLI command or API in the model returns the current plan.
