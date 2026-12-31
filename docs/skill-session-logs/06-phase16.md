# 06: Phase 1.6 preview redeploy (2026-12-31, ~05:23–06:10 UTC)

Phase 1.6 (pre-registered "Same post, different screenshot" rule, missed its 90% catch mark, fallback applied: the
Phase 1.5 rule kept, "Needs a look" sorted by strongest match, clipped "Rule" column fixed) redeployed to `preview` in
eu-north-1. Production was not deployed. In this session the skill was read from its files with the shell
(`SKILL.md`, then the `references/` it points to); the Skill tool itself was not invoked.

## Skill read
```
$ ls ~/.claude/skills/aws-amplify -R | head -80
$ cat ~/.claude/skills/aws-amplify/SKILL.md
→ … Least privilege: in the default `scoped` mode, each deployment's session policy limits the app's server code to
  its integrations' resources …
```

## Commands and outcomes
```
$ aws amplifygen3 deploy -e preview
Deploying to App "proofdesk"
→ Uploading files
✓ Files uploaded in 5.1s
DeploymentID h5f4val7xg created in Environment preview!
  Visit:    https://preview-h4xl--proofdesk.amplify.app
  → Queued...
  → In progress...
  ✓ Built in 12s
  ✓ Deployed in 8.3s
  ✓ Deployment succeeded! (22s)
✓ https://preview-h4xl--proofdesk.amplify.app answers 200
```

## Verification (preview URL, same session)
```
Headless Chrome, /c/demo:
  filters → All 100 · Likely copy 8 · Needs a look 13 · Pending 75 · Approved 2 · Rejected 1 · Redo requested 1
  ("Same post" filter hidden: the shipped rule is Phase 1.5, so no pair gets that level)
  Needs a look → "strongest match first"; Signals table → 4 "Rule:" rows, full width (no clipped column)
Screenshot: docs/phase16-live-needs-a-look.png
```
