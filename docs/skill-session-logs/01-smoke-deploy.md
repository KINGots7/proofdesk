# 01: smoke deploy (2026-12-30, ~23:00 UTC)

Throwaway fullstack app `amplify-smoke` (Next.js 16 plus the Gen 3 backend), used to check the skill and the CLI before ProofDesk.

## Skill loaded
```
22:59:12  Skill {"skill": "aws-amplify"}
          → Launching skill: aws-amplify
22:59:14  ls ~/.claude/skills/aws-amplify/references/
          → access-control.md  agent-workflows.md  backend-add.md  …
22:59:16  cat references/getting-started.md backend-start.md backend-add.md
          → # Getting Started with Amplify Gen 3 … `aws amplifygen3 app list` checks the credentials. With no `amplify.jsonc`, `aws amplifygen3 create` detects the framework and writes it …
22:59:19  cat references/backend-migrations-create.md backend-auth-grants-rls.md backend-endpoint.md backend-sdk-client.md backend-deploy.md
22:59:52  sed -n '/## local init/,…' references/backend-local-setup.md
```

## Commands and outcomes
```
$ aws --version
aws-cli/2.44.11 Python/3.14.11 Linux/6.12.115+ exe/x86_64.debian.13
$ aws sts get-caller-identity
{ "Account": "<ACCOUNT_ID>", "Arn": "arn:aws:sts::<ACCOUNT_ID>:assumed-role/<role>/<session>" }
$ aws amplifygen3 app list
No apps found in this account and region.

$ aws amplifygen3 local init --type fullstack --app amplify-smoke
Installing @aws-amplifygen3/backend-client-js, … @aws-amplifygen3/adapter-nextjs...
{"ok": true, "data": {"app": "amplify-smoke", "type": "fullstack", …}}

$ aws amplifygen3 local migration create --description "create smoke notes"
{"ok": true, "data": {"filename": "20261230230016_create_smoke_notes.sql"}, "next_steps": [… "aws amplifygen3 local migration apply"]}

$ npm run build        # first try failed: "type": "commonjs" from npm init; removed, then passed

$ aws amplifygen3 app get --app amplify-smoke
App 'amplify-smoke' not found.            # name is free
$ aws amplifygen3 create --name amplify-smoke --region eu-north-1
Waiting for IAM role to become available...
✓ App 'amplify-smoke' created successfully.
Environments created:
  - preview  (default)
  - production

$ aws amplifygen3 deploy -e preview
… Queued (preview database being created) … In progress …
✓ Migrations applied (1 file) … deployed
Warning: Security lint NOT run: row level security on the migrated tables was not checked.
exit=0

$ curl checks against the preview URL
GET /            → HTTP 200
POST /api/notes  → HTTP 201  [{"note":"smoke-20261230T230233Z", …}]
GET /api/notes   → HTTP 200  (row returned)
UPDATE / DELETE through the Data API → refused, 42501 (no grant), as intended
```

Follow-up checks in the same session: `app get`, `backend info -e preview`, `migration list --env preview`, `db lint --env preview` (run with local psql because the deploy skipped the lint).

Result (assistant summary): "The smoke test passed: the app is deployed to `preview` only, and a write followed by a read against `public.smoke_notes` returned the inserted rows. No permission, AccessDenied or SCP errors came up. Nothing was deployed to production…, and only eu-north-1 was used."
