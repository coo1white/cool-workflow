---
description: cool-workflow maintainers only — run the release gate and the independent review on cool-workflow itself, from any agent host. Not for releasing your own project.
---

Stop if this is not cool-workflow's own repository, and say so: this command
releases nothing else.

Run the cool-workflow portable release flow. `/release` prepares the version
bump; this command checks the candidate. The orchestration lives in one
zero-dependency script and the independent review is DELEGATED to whatever
agent you configure, so the exact same flow runs under Claude, Codex, Gemini,
OpenCode, or a plain shell.

Steps:

1. Configure the reviewer agent for THIS host (Claude):

   ```bash
   export CW_AGENT_COMMAND="claude -p --permission-mode acceptEdits {{input}}"
   # to pick the model, add --model <model> to that command
   # acceptEdits lets the headless reviewer WRITE its verdict file; without it the
   # review runs but the verdict can't be persisted and the flow fails closed at
   # [3/3]. The reviewer CLI must also be logged in (claude auth login).
   ```

2. Run the flow in check mode (gate + independent review, no mutation):

   ```bash
   node plugins/cool-workflow/scripts/release-flow.mjs --check
   ```

   It runs `scripts/release-gate.mjs` (the test step reads GitHub's checks for
   HEAD; `--local-tests` runs the suite here instead), then spawns the
   configured agent (argv-style, shell:false — CW holds no key) to review the
   candidate and write
   `.cw-release/review-<HEAD>.verdict`. The flow fails closed unless the first
   line of the verdict is `APPROVED <HEAD>`.

Report the JSON summary from step 2 (`verdict`, `capability`) and stop at
the first failure. Do not write the verdict file yourself — the delegated
reviewer is the only writer, and `release.yml` re-checks it in CI.

Stop here. Do NOT run `release-flow.mjs --cut` yourself, on this host or
any other — cutting a tag needs `CW_RELEASE_VERDICT_PRIVKEY`, the ed25519
signing key that stays with the release operator and must never be read
or held by an agent (see AGENTS.md, "How work moves"). Once
review is green, tell the user the candidate is ready and that the
operator cuts it themselves:

```bash
npm run release -- <x.y.z>
```

(`plugins/cool-workflow/scripts/release-oneclick.mjs`, the normal path) or,
for manual control on a non-npm host, the lower-level command run by the
operator in their own shell:

```bash
node plugins/cool-workflow/scripts/release-flow.mjs --cut --version <x.y.z> --push
```

See `docs/reference.md`, "The gate and the review", for the per-platform `CW_AGENT_COMMAND` presets
(Claude / Codex / Gemini / OpenCode).
