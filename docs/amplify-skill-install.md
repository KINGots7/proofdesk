# Amplify skill install proof
Date (WAT): 2026-12-17 12:15 WAT

$ aws --version
aws-cli/2.44.2 Python/3.14.10 Linux/6.12.115+ exe/x86_64.debian.13

$ aws agent-toolkit add-skill --skill-name aws-amplify
  Installed aws-amplify (v3) to Claude Code — ~/.claude/skills.
  Installed aws-amplify (v3) to Cursor — ~/.cursor/skills.

$ head ~/.claude/skills/aws-amplify/SKILL.md (frontmatter)
name: aws-amplify
version: 3

$ cat ~/.claude/skills/aws-amplify/.aws-skill-metadata
{"version": "v3"}
