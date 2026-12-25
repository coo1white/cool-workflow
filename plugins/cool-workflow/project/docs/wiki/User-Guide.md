# User Guide

What a run tells you, and what to do when it stops. No CW yet? Do
[Getting Started](Getting-Started.md) first: it is two commands to a report.

## How a run ends

| Status | What it means | What to do |
| --- | --- | --- |
| `complete` | Every worker's result was accepted, and the answer's evidence held. | Read it: `cw report --show`. |
| `blocked` | Most often: CW found no agent. | Go on with one: `cw --resume --run <run-id> -claude`. |
| `parked` | A worker failed or was refused 3 times, or ran past its time limit. | Read the `Why:` line, fix the cause, then type the `Next:` line. |

The report is written in every case. A `complete` run exits 0; the other two
exit 2. A parked run looks like this:

```text
! Report: <project>/.cw/runs/<run-id>/report.md
  ! Status: parked — 12/14 workers
  Why: agent hop failed: verify:p0-p2-risks: failed (exit 1) (attempt 3/3)
  Try: cw report --open
  Next: cw --resume --run <run-id>
```

A resume keeps the work that was accepted: here it ran the last two workers, not
all 14. Name the same agent on the resume line if you named one the first time.

When an agent ran past its time limit, `Why:` says so. Give it more time with
`--agent-timeout-ms` (the default is 10 minutes), then resume.

## When CW will not start

CW says what is wrong, exits 1, and starts no run:

| You see | Do this |
| --- | --- |
| `<path> is not a git project.` | Go into the project, or add `--repo <path>`. |
| `<path> is missing: there is no such folder.` | Check the path after `--repo`. |
| `Run not found: <run-id>` | CW looks in the current folder. Go into the project, or add `--repo <path>`. |
| `Run <run-id> was made by an older cw` | Ask again: old runs cannot be read. The old folder is left as it is. |
| `Run <run-id> was made by a newer cw` | Update: `npm install -g cool-workflow@latest`. |
| `Unknown command: ...` or `Unknown flag: ...` | See `cw help`. If a page told you to type it, see [Old commands](Commands-or-API.md#old-commands). |

## How to read the report

- **Answer** is the last worker's summary, with the lines it rests on. It is
  not there when the run stopped early.
- **Results** holds what each worker wrote, in full.
- **Pending Tasks** names what is not done, and why.
- **Telemetry** says `UNATTESTED` when no signature on the usage numbers could be
  checked, or `absent` when the agent reports no usage. That is what you get with
  no signing set up. It is not a fault in the answer.

For the answer, CW checks that each cited file and line exists. For the other
results it checks only that evidence is cited. It never checks that the agent is
right: open the lines that matter to you.

## What is in the run folder

Everything is under `.cw/` in your project:

```text
.cw/runs/<run-id>/
  report.md  report.html   the report
  results/                 each accepted result
  workers/                 each worker's input and output
  state.json               where the run is now
  telemetry.json           the usage ledger
  commits/                 the record of the final check (not a git commit)
.cw/receipts/              receipts from cw check
```

CW does not add `.cw/` to your `.gitignore`. Add it yourself if you do not want
runs in git.

## Where to go next

- [Reference](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md): every flag, output and exit code.
- [Trust And Audit](Trust-And-Audit.md): what a verified report proves.
