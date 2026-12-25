# Commands

There are three commands: ask, report, check.
`cw help` prints the list, and `cw help report` or `cw help check` the flags of
one. The [reference](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md) has the full text.

| Command | What it does |
| --- | --- |
| `cw -q "<question>" -claude` | Ask. Your agent works, and you get a cited report. |
| `cw --resume --run <run-id>` | Finish a run that stopped. |
| `cw report [run-id] --show` | Print a report (default: the last run). `--open` opens it in the browser. |
| `cw report bundle <run-id>` | Seal a run into one file. |
| `cw report verify-bundle <file>` | Check that file, offline. Exits 1 when it does not hold. |
| `cw check -- <command>` | Run a command and keep a receipt. |
| `cw check list` | List the receipts, and whether each still counts. |
| `cw check show <receipt-id>` | Show one receipt. |
| `cw version` | Print the version. |

## In a script

Pipe `cw -q`, or add `--json`, and it prints one JSON object with `status`,
`runId` and `reportPath`, and opens no browser. It exits 0 when the run is
complete, 2 when it stopped, and 1 when it could not start. There is no other
API: scripts and agents call `cw` itself.

## Old commands

Releases 0.4.7 to 0.5.0 took out many commands. Each now says
`cw: Unknown command: <name>` and exits 1.

| Old | Now |
| --- | --- |
| `cw quickstart architecture-review --question "..."` | `cw -q "..."` |
| `cw run resume <run-id> --drive` | `cw --resume --run <run-id>` |
| `cw run export`, `cw -q --bundle` | `cw report bundle <run-id>` |
| `cw telemetry verify` | `cw report verify-bundle <file>`, on the run's bundle |
| `cw doctor`, `cw fix` | Nothing to run: a stopped run names the fix. |
| `cw demo`, `cw audit`, `cw app`, `cw init`, `cw plan`, `cw ledger`, `cw registry`, the MCP server | Gone, with nothing in their place. |

Take `--fast` and `--bundle` out of old `cw -q` lines too: the first is refused,
the second makes no bundle. The whole list is in
[Removed surfaces](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md#removed-surfaces).
