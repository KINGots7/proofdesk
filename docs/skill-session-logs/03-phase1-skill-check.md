# 03: Phase 1 skill check (2026-12-31, ~00:19 UTC)

During the Phase 1 session the skill was loaded to check how ProofDesk (static demo, no backend) deploys. No aws commands were run in this session.

```
00:19:10  Skill {"skill": "aws-amplify", "args": "Check whether an existing Next.js 16 app (App Router, static pages plus dynamic routes /c/[id], no backend, npm build) needs amplify.jsonc to deploy on Amplify Gen 3. Do not deploy, no aws commands."}
          → Launching skill: aws-amplify
00:19:26  grep -n -i "amplify.jsonc\|detect\|framework\|next" references/core-app.md references/deployment-deploy.md references/getting-started.md
          → # Apps, amplify.jsonc and Deployments
            `create --name`, then `app list` and `app get|edit|delete --app <name>` …
            You configure an app with an `amplify.jsonc` file in its directory …
```

Outcome: no `amplify.jsonc` is committed; `aws amplifygen3 create` detects Next.js and writes it at deploy time (see 04).

The earlier Phase 1 session (before the usage-limit pause) did not invoke the skill.
