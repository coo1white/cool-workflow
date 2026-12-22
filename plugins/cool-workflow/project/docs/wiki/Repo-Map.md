# Repo Map

What each folder and file is for. How the code itself is built is in
[Architecture](Architecture.md).

## The top of the repo

| Place | What it is |
|---|---|
| [`plugins/cool-workflow/`](https://github.com/coo1white/cool-workflow/tree/main/plugins/cool-workflow) | The product. The next table goes inside. |
| [`v2/conformance/`](https://github.com/coo1white/cool-workflow/tree/main/v2/conformance) | Tests that see CW from outside only: they run the built command and read the files it writes. CI runs them on every PR. |
| [`scripts/`](https://github.com/coo1white/cool-workflow/tree/main/scripts) | Two tools the operator runs by hand: `mirror-to-gitea.js` and `download-stats.js`. |
| [`Formula/`](https://github.com/coo1white/cool-workflow/tree/main/Formula) | The Homebrew formula. |
| [`AGENTS.md`](https://github.com/coo1white/cool-workflow/blob/main/AGENTS.md) | The rules for work on this repo, for people and for coding agents. |
| [`REVIEW.md`](https://github.com/coo1white/cool-workflow/blob/main/REVIEW.md) | What a reviewer looks for, and faults stopped before. |
| `.github/` | The CI workflows, the issue and PR forms, `CONTRIBUTING.md` and `SECURITY.md`. |
| `.cw-release/` | The review records of releases, and the public key that checks their signatures. Never edit or delete by hand. |
| `.claude-plugin/`, `.agents/plugins/` | Files that let AI coding tools find the CW plugin. They are made by a script: see [MCP And Manifests](MCP-And-Manifests.md). |
| `.claude/` | Claude Code settings for work on this repo. |

## Inside `plugins/cool-workflow/`

The npm package is made from this folder.

| Place | What it is | In the npm package |
|---|---|---|
| `src/` | The source, in TypeScript | no |
| `dist/` | The build of `src/`, kept in git. Do not edit it; run `npm run build`. | yes |
| `scripts/cw.js` | What starts when you type `cw` | yes |
| `scripts/agents/` | One wrapper for each agent, and the two signing scripts | yes |
| `scripts/` (the rest) | Build, check and release tools, and the plugin's hooks | yes |
| `apps/architecture-review/` | The plan `cw -q` follows | yes |
| `docs/` | The [reference](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md) and the release history | yes |
| `skills/` | Skills for AI coding tools | yes |
| `manifest/`, `.claude-plugin/`, `.codex-plugin/`, `.gemini-plugin/`, `.opencode-plugin/` | The plugin source file, and the plugin files made from it | yes |
| `agents/`, `commands/`, `hooks/` | The reviewer agent, the release commands and the hooks of the Claude Code plugin | no |
| `test/` | The tests | no |
| [`project/docs/`](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/project/docs/README.md) | Notes for people who work on CW, and the source of this wiki | no |
| `project/examples/` | Example reports | no |
