# Glossary

The words CW uses, in the order you meet them.

**Agent**: the AI tool you already have, such as Claude Code or Codex. It does
the work and spends the tokens. CW starts it and never runs a model itself.

**Wrapper**: the small script between CW and one agent. `-claude` picks the one
for Claude.

**Workflow**: the fixed plan a question goes through. There is one,
`architecture-review`: 14 tasks in four phases.

**Phase**: a step of the workflow: Map, Assess, Verify, Verdict. Map and Assess
run together; Verify, then Verdict, start when all before them is done.

**Task** and **worker**: a task is one piece of the plan. A worker is one agent
doing one task, with a folder of its own.

**Run**: one question put through the workflow. It is a folder of plain files,
`.cw/runs/<run-id>/`.

**Result** (`result.md`): what a worker hands back.

**Evidence**: what a result rests on, such as `src/todo.js:2`. A result that needs
evidence and cites none is refused, and the worker tries again.

**Verdict**: the last task. Its summary is the answer at the top of the report.
The files and lines in its evidence list must exist.

**Commit**: in CW, the record that the final check passed, in the run's
`commits/` folder. It is not a git commit.

**`complete`**, **`blocked`**, **`parked`**: how a run ends. Complete: all
accepted. Blocked: it could not go on, most often with no agent. Parked: a worker
used up its tries or its time. See the [User Guide](User-Guide.md).

**Resume**: going on with a run that stopped. Accepted work is kept.

**Receipt**: the record `cw check` keeps of a command: what ran, on which commit,
and how it ended. A result can cite one as `receipt:<id>`.

**Bundle** (`<run-id>.cwrun.json`): a run sealed into one file that anyone can
check offline.

**Telemetry ledger** (`telemetry.json`): one record for each accepted result, with
the usage the agent reported. Each record holds the hash of the one before.

**`attested`**, **`unattested`**, **`absent`**: whether a usage report was signed
and checked, was there with no signature that could be checked, or was not there.
With no signing set up you see `unattested`, or `absent` when the agent reports
no usage (Copilot and Antigravity).

**`signed`**, **`unsigned`**: the `trust:` line of a bundle. Unsigned is the
default. See [Trust And Audit](Trust-And-Audit.md).

A word that is not here, such as topology, sandbox profile, snapshot or MCP
server, is most likely from an older CW:
[Removed surfaces](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md#removed-surfaces).
