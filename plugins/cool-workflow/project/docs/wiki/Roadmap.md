# Roadmap

*Where CW is now, what is next, and what was taken out. Checked against 0.5.0.
For the full story of each release, see the
[GitHub Releases](https://github.com/coo1white/cool-workflow/releases).*

## Where CW is now (0.5.0)

CW is one small command-line tool with three commands: ask (`cw -q`), read
(`cw report`) and check (`cw check`). It gives the work to your own agent, takes
a result only when its evidence holds, and keeps a record you can check again.

- **A run you can finish.** `cw -q "<question>"` plans, runs, checks and writes a
  report. After a stop, `cw --resume --run <run-id>` goes on and keeps the work
  that was accepted.
- **A run you can hand over.** `cw report bundle` seals a run into one file, and
  `cw report verify-bundle` checks it offline on any machine.
- **A receipt for a command.** `cw check -- npm test` keeps proof of what ran and
  how it ended (new in 0.4.0).
- **More than one vendor.** Nine agents have a flag of their own, and
  `--agent-command` takes any other. One source file makes the
  [plugin files](MCP-And-Manifests.md) for five tools.

## What is next

- **Reach, not features.** CW needs users, and their reports of what is hard.
  [Open an issue](https://github.com/coo1white/cool-workflow/issues/new/choose):
  one line is enough.
- **Small stays small.** A change earns its place when it helps you get, read, or
  check a receipt for agent work. The source is held at 5,000 lines, so a new
  thing pays for its lines by cutting others.

Ideas on hold, each with its reason, are in the repo's
[backlog](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/project/docs/BACKLOG.md).

## Taken out

| When | What |
| --- | --- |
| 0.3.1 | The multi-agent family: the blackboard, the coordinator, topologies, candidates, eval, and team review (`cw approve`, `cw comment`, `cw handoff`, ...). |
| 0.3.2 | Node.js 18 and 20. CW needs Node.js 22.13 or newer. |
| 0.4.6 | Scheduling, the Workbench, `cw demo bundle`, cost intake, and run clean-up (`cw gc`, `cw orphans`, `cw clones`). |
| 0.4.7 | The MCP server; the step-by-step commands (`cw plan`, `cw run`, `cw quickstart`, ...); the run registry and queue; every workflow app but `architecture-review`, and the way to add your own; sandbox profiles; every backend but the agent command. Runs made by an older CW are refused. |
| 0.5.0 | `cw doctor`, `cw fix`, `cw demo tamper`, and native Windows (use WSL). |

The whole list is in the reference, under
[Removed surfaces](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md#removed-surfaces).
What to type in place of an old command is in
[Old commands](Commands-or-API.md#old-commands).

## Related Pages

- [Architecture](Architecture.md)
- [Origin Story](Origin-Story.md)
- [Side Story](Side-Story.md)
