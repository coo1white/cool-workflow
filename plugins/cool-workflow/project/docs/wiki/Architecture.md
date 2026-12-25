# Architecture

*How CW works inside. You do not need this page to use CW: start at
[Getting Started](Getting-Started.md).*

CW is a small command-line program. It plans the work, starts your agent for each
part, checks what comes back, and keeps every step as a plain file. The model runs
in your agent's process, never in CW.

## One run, from question to report

This is `cw -q "<question>"` when nothing is refused:

```text
plan      14 tasks in four phases, saved in state.json
round 1   Map (6 workers) and Assess (6 workers), all 12 at the same time
round 2   Verify (1 worker), which is given the 12 results
round 3   Verdict (1 worker), which is given all 13
commit    one, when the evidence of the Verdict holds
report    report.md and report.html
```

And this is one worker:

```text
input.md -> your agent -> result.md -> the gates -> results/<task>.md
   ^                                      |
   +------ refused: again, with why ------+    3 tries, then parked
```

- The agent runs in your project folder. Each worker also has a folder of its own
  in the run, for its `input.md` and its `result.md`.
- When one worker fails, the others in its round still finish and their results
  are kept. The next phase does not start.
- An agent that passes its time limit is killed, and its worker is parked with no
  second try.
- The results of a round are recorded in the order of the plan, not in the order
  the agents ended.
- The report is written in every case, also when the run stops.

The plan is fixed. It is one file,
[`workflow.js`](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/apps/architecture-review/workflow.js),
and `cw -q` always runs it.

## The gates

A result is taken in only when all of this holds:

| Which result | What must hold |
| --- | --- |
| Every one | `result.md` is a plain file in the worker's own folder. The last `cw:result` block in it is whole, valid JSON. |
| Every one | A finding marked P0, P1 or P2 has evidence of its own. |
| Every one | It does not cite two or more of CW's own files under `.cw/` that make up half or more of its files. |
| Every one | A receipt it cites is whole, passed, and is for the code as it is now. |
| Verify and Verdict | It cites evidence, such as `src/todo.js:2`. |
| Verdict | Each file and line in its evidence list exists, and so does each line its findings cite in a file that is there. |

A Map or Assess result with no finding of those three kinds may come with no
evidence. Before the commit, the evidence of the Verdict is checked once more. If it no longer holds,
the run stops `blocked` with no commit. No gate says that an answer is right: see
[Trust And Audit](Trust-And-Audit.md). The full rules are in the reference, under
[The gates](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md#the-gates).

## What is on disk

A run is a folder, `.cw/runs/<run-id>/`, in the project you asked about. There is
no database and no list of runs. `state.json` says where the run is now, and
`cw --resume` goes on from it. `cw report` makes the report again from the saved
files, so nothing is lost with a deleted `report.md`. The
[User Guide](User-Guide.md#what-is-in-the-run-folder) names each file.

## The line between CW and your agent

- CW starts the agent as a process of its own, with no shell, and gives it two
  paths: the `input.md` to read and the `result.md` to write.
- What comes back is data: that file, the exit code, and one line of JSON with
  the model and the usage. The agent says these about itself, and CW does not
  check that they are true.
- CW is not a sandbox. What the agent may read, write or reach is for the agent's
  own settings to say. See the [FAQ](FAQ.md#can-the-agent-change-my-files).
- Code for one vendor is in a small wrapper script, never in the core. Any command
  that keeps to
  [the agent contract](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md#the-agent-contract-cw-agent1)
  can be the agent.

## The source

The code is in four folders under
[`plugins/cool-workflow/src/`](https://github.com/coo1white/cool-workflow/tree/main/plugins/cool-workflow/src).
Each may use the ones below it, never one above:

| Folder | What it does |
| --- | --- |
| `cli/` | Reads what you typed and prints the result. |
| `wiring/` | The table of commands. |
| `shell/` | Files, git, processes, agents. |
| `core/` | Decisions and data: what runs next, and if a result may be taken. |

A check in CI fails when an import goes the other way, or when `core/` starts to
use files, processes or the clock in a new place. Two more limits: CW has no
runtime dependencies, and `src/` may hold 5,000 lines at most.

To change the code, start with
[The layer stack](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/project/docs/README.md#the-layer-stack),
which also goes through one command file by file.

## Related Pages

- [Mental Model](Mental-Model.md): why CW is made this way.
- [Repo Map](Repo-Map.md): what each folder in the repo is for.
- [Recovery And Restore](Recovery-And-Restore.md): going on with a run.
