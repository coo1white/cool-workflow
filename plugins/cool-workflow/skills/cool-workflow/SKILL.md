---
name: cool-workflow
description: >-
  Use when the user asks for Cool Workflow or CW: an evidence-gated review of a
  repository by an outside agent, a report they can verify offline, or a
  receipt that a command (such as the tests) truly passed.
---

# Cool Workflow

Cool Workflow (CW) keeps the books for AI work. An outside agent CLI does the
work; CW records each claim with the lines it rests on, refuses a verdict whose
evidence list is empty or names a file or line that does not exist, commits the
run, and writes a report that anyone can check offline.

**CW never runs a model, never holds an agent's key, and never uploads code.** The
agent host still enforces OS, process and network limits.

## When To Use

- The user asks for `Cool Workflow` or `CW`.
- A question about a repository should be answered with evidence a person can
  check (`cw -q`).
- The user wants proof that a command passed, not just a claim (`cw check`).
- The user wants to seal a run into one file and check it later
  (`cw report bundle`, `cw report verify-bundle`).

## Getting `cw`

The plugin does not put `cw` on `PATH`. When `cw version` is not found,
either install it (`npm install -g cool-workflow`; Node.js 22.13 or newer) or
run `node <plugin>/scripts/cw.js <args>`, the same program: `<plugin>` is the
folder two levels above the one this file is in.

## The One Loop

```text
cw -q "<question>" [-claude|-codex|-gemini|-opencode|-deepseek|-muse|-copilot|-antigravity|-grok] [--repo PATH]
```

CW plans the `architecture-review` workflow, hands each worker to the agent,
collects each `result.md`, and refuses one that does not pass the gates (retry,
then park after three tries): a verify or verdict result with no evidence, a
P0 to P2 finding with none, a verdict that cites a missing file. It makes one
verifier-gated commit and writes `.cw/runs/<run-id>/report.md` and
`report.html`.

Exit codes: `0` done, `2` stopped (`blocked` or parked: the report says why),
`1` an error. After a stop, fix the cause and run
`cw --resume --run <run-id>`.

## Essential Commands

```bash
cw -q "Is this architecture sound?" -claude --repo <path>
cw --resume --run <run-id>
cw report [run-id] --show          # print report.md (--open opens report.html)
cw report bundle <run-id>          # seal the run into one file
cw report verify-bundle <bundle>   # check it offline; fails closed
cw check -- npm test               # keep a receipt; cite it as receipt:<id>
cw check list
cw check show <receipt-id>
cw version
```

Pass `--json` for machine output; read exit codes, not words on stdout. See
`references/commands.md` for each flag.

## Result Quality

When CW hands a task to you as the agent, write `result.md` with a fenced
`cw:result` JSON block: `summary`, `findings`, `evidence`. Evidence is a
`path:line` locator, a URL, or a `namespace:value` token such as
`receipt:<id>`. Every P0, P1 or P2 finding needs its own grounded evidence,
and every cited file and line must exist. Keep results short; no raw logs
unless they are the evidence.

## Release Discipline

Only for work on cool-workflow's own repository; a user of CW needs none of
this. Run `npm run release:check` (in `plugins/cool-workflow`) before handing a cut
to the operator. It is a dry-run gate: docs presence, build, `dist:check`,
purity, language policy, type check and the 5,000-line size gate, tests,
unit tests, vendor-manifest drift, `version:sync` and `readme:check`. It
never tags, pushes or publishes. CI tags patch and minor releases; a major
from 1.0 is the operator's signed cut.
