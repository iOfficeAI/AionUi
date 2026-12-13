---
name: Pre-merge checks
when_to_use: Verify a committed branch before merging into main.
links:
  - ../../../scripts/pre-merge-gate.mjs
---
Run `node scripts/pre-merge-gate.mjs --repo <path>` on a trusted checkout.
Refresh local main first. The branch must contain main and the worktree must be clean.
The gate runs available npm scripts in typecheck, lint, test, build order.
Use `--checks lint,test` to require specific scripts. For Receptor Index add
`--profile receptor-index`. Repeat `--allow-path` for each approved exact path.
