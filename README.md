<div align="center">

<img src="plugins/cool-workflow/project/docs/assets/cw-hero.png" alt="Cool Workflow hero image: the CW name over a line reading ask, plan, dispatch, verify, report — the stages of a saved, cited run." width="100%">

### A saved, checkable record of what your AI agent did — every claim tied to a line of code.

[![CI](https://img.shields.io/github/actions/workflow/status/coo1white/cool-workflow/ci.yml?branch=main&style=flat-square&label=CI&color=EC6516)](https://github.com/coo1white/cool-workflow/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/cool-workflow?style=flat-square&label=npm&color=cb3837)](https://www.npmjs.com/package/cool-workflow) [![downloads](https://img.shields.io/npm/dm/cool-workflow?style=flat-square&label=downloads&color=EC6516)](https://www.npmjs.com/package/cool-workflow) [![provenance](https://img.shields.io/badge/npm-provenance-3178C6?style=flat-square)](https://www.npmjs.com/package/cool-workflow) [![release](https://img.shields.io/github/v/tag/coo1white/cool-workflow?style=flat-square&label=release&color=brightgreen&sort=semver)](https://github.com/coo1white/cool-workflow/tags) [![license](https://img.shields.io/badge/license-BSD--2--Clause-blue?style=flat-square)](LICENSE)

</div>

> **Cool Workflow is no longer maintained.** Version 0.6.0 is the last release.
> No more features, fixes or security updates will come. After this release the
> repository is archived: you can still read, fork and use the code under its
> license, but issues and pull requests are closed.

```text
cw -q "How does auth work?"               →  report.md: the answer, each claim cited as file.ts:42
cw check -- npm test                      →  ✓ passed: npm test (exit 0 at 1a2b3c4) — receipt rc-…
cw report verify-bundle <run>.cwrun.json  →  ✓ bundle verifies — offline, with only that file
```

Cool Workflow (`cw`) keeps the books for AI work. Your agent does the work.
CW plans the tasks, records each claim with the lines it rests on, refuses a
result whose evidence does not hold, and writes a report you can check
later. **It never runs a model, never holds an agent's key, and never uploads
your code.**

## Install

```bash
npm install -g cool-workflow
```

Needs Node.js v22.13 or newer (`node -v`). `cw version` prints the version
when the install worked. Runs on Linux and macOS. On Windows, install
and run it inside [WSL](https://learn.microsoft.com/windows/wsl/install),
with your agent in WSL too; native Windows is not supported. Install trouble?
See [Install trouble](plugins/cool-workflow/docs/reference.md#install-trouble).

<details>
<summary>Or install with <b>Homebrew</b></summary>

```bash
brew tap coo1white/cool-workflow https://github.com/coo1white/cool-workflow
brew install coo1white/cool-workflow/cool-workflow
```

Upgrade later with `brew update && brew upgrade cool-workflow`. npm has
each release first; Homebrew can be a few patches behind.
</details>

## Is CW for you?

**Yes, if** you use an AI coding agent (Claude Code, Codex, OpenCode, …)
and want its answers saved, cited and checkable: by you next week, by a
reviewer, or by someone who only has the file.

**Not yet, or not at all, if** you want:

- **a model or a chat window.** CW does not run models and is not a chat
  UI. It drives the agent you already have.
- **native Windows.** Use WSL.
- **proof the agent was right.** A green check shows the record holds
  together. It does not prove the findings are true, or that none were
  left out. See [Can You Trust the Report?](#can-you-trust-the-report)

## Try it in seconds

**Ask about your code.** In a git project:

```bash
cw -q "How does auth work end-to-end here?"
```

CW uses the first agent on your `PATH`, or the one you name with a flag
from the table below (for one, `-claude`). The report opens in your browser
at the end; `cw report --open` opens it again. A sample, made on
every push with a stub agent: **[coo1white.github.io/cool-workflow](https://coo1white.github.io/cool-workflow/)**.

**Keep proof your tests passed.** An agent that says "all tests pass"
has only said it. `cw check -- npm test` runs the command (never a model)
and keeps a receipt: the commit, the exit code, a digest of the output. A
result that cites `receipt:rc-…` is checked again before it counts.
In Claude Code, CW's plugin makes receipts for the agent's test runs: type
`/plugin marketplace add coo1white/cool-workflow`, then
`/plugin install cool-workflow@cool-workflow` ([details, off switch](plugins/cool-workflow/docs/reference.md#test-runs-in-claude-code)).

**Hand the run to someone else.** `cw report bundle <run-id>` seals it
into one file; `cw report verify-bundle <run-id>.cwrun.json` checks it
offline, on any machine.

## Works with your agent

| Agent | Flag | Status | Get it |
|---|---|---|---|
| Claude Code | `-claude` | ✅ works | [install](https://code.claude.com/docs/en/setup) |
| Codex CLI | `-codex` | ✅ works | [install](https://github.com/openai/codex) |
| Muse Code | `-muse` | ✅ works | [install](https://dev.meta.ai/docs/muse-code) |
| OpenCode | `-opencode` | ✅ works | [install](https://opencode.ai/) |
| Gemini | `-gemini` | ✅ through opencode | [install OpenCode](https://opencode.ai/) |
| DeepSeek | `-deepseek` | ✅ through opencode | [install OpenCode](https://opencode.ai/) |
| GitHub Copilot CLI | `-copilot` | 🧪 beta | [install](https://github.com/github/copilot-cli) |
| Antigravity | `-antigravity` | 🧪 beta | [install](https://antigravity.google/) |
| Grok | `-grok` | ✅ works (add `-grok`) | [install](https://docs.x.ai/build/cli) |
| Cursor | — | ⬜ not yet | |
| Aider | — | ⬜ not yet | |
| Qwen Code | — | ⬜ not yet | |
| Kimi | — | ⬜ not yet | |

🧪 beta: CW has a wrapper and an offline test for it, but no real login has
been checked with it yet, and `cw` never picks it by itself: add its flag.
Log in to your agent once on its own first. CW uses it as it is set up and
never asks for your keys.

## Can You Trust the Report?

CW does not run the model — it keeps the books. By default nothing is signed (`trust: unsigned`): `cw report verify-bundle` checks file digests and a hash chain, which anyone can redo after an edit. [Turn signing on](plugins/cool-workflow/docs/reference.md#turn-signing-on), and your agent's signing wrapper signs its findings (**ed25519**): each signed finding is proven unaltered — not that nothing else was added, and not that none were left out. CW holds no private key for them. See the **[Trust Model](plugins/cool-workflow/docs/reference.md#trust-model)**.

**Small enough to read.** The CLI has zero runtime dependencies and at most
5,000 lines of TypeScript (a CI gate holds it), so you can read all of it.

## When something goes wrong

| Problem | Fix |
|---|---|
| No agent found, or `Status: blocked` | Install one, then pass its flag, or set `CW_AGENT_COMMAND=builtin:claude` |
| Where is my report? | `<repo>/.cw/runs/<id>/report.md`, or `cw report --open` |
| Run stopped before the end | Fix the cause, then `cw --resume --run <id>` |
| `... is not a git project` | Run it inside the project, or pass `--repo <path>` |

Still stuck? **[Open an issue](https://github.com/coo1white/cool-workflow/issues/new/choose)**:
one line is enough. A report gets a reply within a day, and the fix names you.

## Learn more

- **[Reference](plugins/cool-workflow/docs/reference.md)**: every command, flag and output.
- [User Guide](https://github.com/coo1white/cool-workflow/wiki/User-Guide) · [How it works](https://github.com/coo1white/cool-workflow/wiki/Architecture) · [Trust & Audit](https://github.com/coo1white/cool-workflow/wiki/Trust-And-Audit) · [Wiki](https://github.com/coo1white/cool-workflow/wiki)
- [Contributing](.github/CONTRIBUTING.md): to change CW itself, or report a security problem.

## License

BSD-2-Clause. Built by COOLWHITE LLC.
