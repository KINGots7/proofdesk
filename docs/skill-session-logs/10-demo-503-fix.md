# 10: /c/demo error on direct open or refresh, fix on preview then production (2026-12-31, ~11:00-11:30 UTC)

**The aws-amplify skill was loaded through the Skill tool** (`Skill` with skill name `aws-amplify`) at the start of
this session, before any other step, and that load was logged. References were then read from the installed skill.

Redacted: account ID, bucket names, the IP hash secrets, the publishable key, local paths. The production campaign
"ProofDesk phone test" and its data were not opened or changed (the page check uses made-up IDs for cloud pages).

(File name says 503; the measured status was HTTP 502.)

## Skill references read
```
Skill tool: aws-amplify loaded
$ grep -n -i "role-permissions|scoped|deploy -e" references/deployment-deploy.md   # deploy -e production after the user's yes
$ grep -n -i "debug|5xx" references/debugging.md                                   # rule 7: read the runtime log before code
$ grep -n "logs get" references/debugging-build-runtime.md                         # logs get -e <env> --since 30m --filter "ERROR"
```

## Evidence before the fix
```
$ curl -s -o /dev/null -w '%{http_code}' <preview>/c/demo      # 502   (production: 502)
$ curl … /  /demo  /demo/fool  /signin  /cloud                  # 200 on both
$ aws amplifygen3 logs get -e preview --since 15m --filter "indexedDB"
[nextjs] Unhandled rejection: ReferenceError: indexedDB is not defined     (repeated, one per request)
```
Cause: `IdbStore`'s constructor called `indexedDB.open`. `/c/[id]` calls `browserStore()` while it renders, and that
also runs on the server. There `indexedDB` is undefined, the promise rejected with nothing to catch it, and the
server answered 502.

## Fix and local checks
```
src/data/idb.ts: no constructor; private opened: Promise<IDBDatabase> | null = null;
                 private get db() { return (this.opened ??= new Promise(… same open code …)); }
tests/idb-ssr.test.ts: (1) new IdbStore() / browserStore() with no indexedDB: no throw, no unhandled rejection
                       (2) indexedDB.open is called only on first use, and only once
$ npx vitest run tests/idb-ssr.test.ts   (old idb.ts)   2 failed       ← the test catches the bug
$ npx vitest run                          (fixed)       16 files, 141 passed
$ npx tsc --noEmit                                      no output
$ npm run build                                         ok; local next start: /c/demo 200
.github/workflows/health.yml: new step (if: always()) opens /, /demo, /c/demo, /demo/fool from the HEALTH_URL base; each must be 200
```

## Preview
```
$ aws amplifygen3 env get -e preview          # Permissions: Scoped
$ aws amplifygen3 deploy -e preview
DeploymentID qnnnes08o0 created in Environment preview!
  ✓ Migrations applied in 23s (0 applied, 3 skipped)
  ✓ Deployment succeeded! (44s)
$ python pages.py <preview>        # Chrome, new profile per page, direct open then refresh
PASS  /  /demo  /demo/fool  /c/demo  /c/demo/submit  /c/demo/status/d074  /new  /review  /signin  /cloud
      /cloud/c/<made-up>  /s/<made-up>  /s/<made-up>/status/<made-up>
PASS  /c/demo and /c/demo/status/d074 after loading the demo with the /demo button
15/15 pages passed (direct open + refresh)
```
First run: 14/15. /review was marked failed although it answered 200 with no page error: the checker's "bad text"
pattern included bare `500`/`502`, which matched numbers on the page. With a stricter pattern (Bad Gateway, Application
error, 50x followed by error…), and nothing else changed: 15/15.

## Production (approved for this fix if preview passed)
```
$ aws amplifygen3 env get -e production       # Permissions: Scoped
$ aws amplifygen3 deploy -e production
DeploymentID c7ghsv71gr created in Environment production!
  ✓ Migrations applied in 22s (0 applied, 3 skipped)
  ✓ Deployment succeeded! (41s)
$ aws amplifygen3 deployment get --id c7ghsv71gr -e production --output json   # SessionPolicy present (scoped)
$ python pages.py https://proofdesk.amplify.app
15/15 pages passed (direct open + refresh)
```

## Free-tier proof
`docs/amplify-basic-plan.png` (Mohammed's Amplify usage page: Basic, overages off) added and referenced from
docs/phase3b.md. Looked at the image: no account ID, email or name. Its PNG has no text metadata (IHDR, iCCP, IDAT, IEND only).

## Health Action, run by hand after the production deploy
```
$ gh workflow run health.yml --ref main      # HEALTH_URL = https://proofdesk.amplify.app/api/health (repository variable)
https://github.com/KINGots7/proofdesk/actions/runs/52946195926   conclusion: success (commit 89780e1)
healthy: {"ok":true,"db":"ok","ms":472}
/: HTTP 200   /demo: HTTP 200   /c/demo: HTTP 200   /demo/fool: HTTP 200
```

## Not checked
- Signed-in views of /cloud and /cloud/c/<id>, and /s/<id> with a real campaign: these were only opened signed out or with
  made-up IDs (so the phone-test campaign stays untouched). They all rendered on the server and in the browser.
- Uploading through /c/demo/submit or /demo/fool after the fix (these pages were only opened and refreshed).
- Browsers other than Chrome (headless, desktop size).
