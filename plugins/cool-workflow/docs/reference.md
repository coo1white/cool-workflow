# Cool Workflow Reference

CW keeps the books for AI work. Your agent does the work. CW records each
claim with the lines it rests on, takes a result only when its evidence
holds, and writes a report you can check offline. CW never runs a model,
never holds the key that signs your agent's findings, and never uploads code.

This page says what `cw` does today. It is the one reference. The history
of each release is in [release-history.md](release-history.md).

The loop is: ask, read, check, verify, resume.

```bash
cw check -- npm test                       # keep a receipt that the tests passed
cw -q "What are the risks here?" -claude   # ask; get a cited report
cw report --show                           # read the report of the last run
cw report bundle <run-id>                  # seal the run into one file
cw report verify-bundle <run-id>.cwrun.json
cw --resume --run <run-id>                 # finish a run that stopped
```

Contents:

1. [Install](#install)
2. [Ask: `cw -q`](#ask-cw--q)
3. [Resume a run](#resume-a-run)
4. [Read the report](#read-the-report)
5. [Check: `cw check`](#check-cw-check)
6. [The gates](#the-gates)
7. [Verify a bundle](#verify-a-bundle)
8. [Trust model](#trust-model)
9. [Output rules](#output-rules)
10. [Agents and wrappers](#agents-and-wrappers)
11. [Removed surfaces](#removed-surfaces)
12. [Release (operator runbook)](#release-operator-runbook)

## Install

You need Node.js 22.13 or newer. 22.13 is the first Node 22 that loads an
ES module with `require()` with no flag and no warning.

```bash
npm install -g cool-workflow
cw version
```

`npx cool-workflow ...` and a local `npm i cool-workflow` also work. The
package has no install-time script.

From a clone (to change CW itself):

```bash
cd plugins/cool-workflow
bun install --frozen-lockfile
npm run build
npm link            # puts `cw` on your PATH
cw version
```

The checkout uses bun and one lockfile, `bun.lock`. Do not run
`npm install`, `pnpm install` or `yarn install` there.
`test/package-manager-gate-smoke.mjs` fails on a second lockfile or an
install-time script. Without `npm link`, `node scripts/cw.js <args>` works
the same as `cw <args>`.

`cw version` prints the version. `cw help` prints the front page;
`cw help <command>` prints one command's sub-commands and its own flags; this
page has all of them.

The command (or `-q`, or `--resume`) comes first. Its flags may stand before
or after the other words: `cw report --show <run-id>` and
`cw report <run-id> --show` do the same. An on/off flag never takes the word
after it. Of a flag given twice the last one counts; only `--agent-args` and
`--invariant` make a list. Words after a `--` are never read as flags.

A flag no command has is refused before anything runs: exit 1, nothing
written, `cw: Unknown flag: -cladue. Did you mean: -claude?`. Help and
`cw --version` still answer. A flag of another command
(`cw -q "x" --output FILE`) is not refused: it does nothing.

### Install trouble

| What you see | What to do |
|---|---|
| `EACCES: permission denied` | Do not use `sudo`. Put Node in your home folder with [nvm](https://github.com/nvm-sh/nvm), then install again. |
| `cw: command not found` | Open a new terminal. Still missing? The `bin` folder under `npm prefix -g` must be on your `PATH`. |
| `Unsupported engine` | Your Node is older than 22.13: update it. |

## Ask: `cw -q`

```text
cw -q "<question>" [-<vendor>] [--repo PATH] [--json] [--quiet] [--verbose] [--no-color]
```

`cw -q` runs the `architecture-review` workflow on a repository (default:
the current folder, which must then be inside a git project; `--repo` takes
any folder). It plans the tasks, hands each one to your agent, takes each
result only when its evidence holds, makes one verifier-gated commit, and
writes the report.

| Flag | What it does |
|---|---|
| `-q`, `--question TEXT` | The question. On a TTY with no question, CW asks for it on stderr. |
| `-r`, `--repo PATH`, `-d`, `--dir PATH` | The folder to review. One that is missing, or is a file, or an empty value (`--repo "$UNSET"`), is refused: exit 1, nothing written. |
| `-claude` `-codex` `-gemini` `-opencode` `-deepseek` `-muse` `-copilot` `-antigravity` `-grok` | Pick the agent. See [Agents and wrappers](#agents-and-wrappers). |
| `--agent-command CMD` | Any agent command, with `{{input}}` and `{{result}}` in it. Same as `CW_AGENT_COMMAND`. |
| `--agent-model NAME` | The model to ask the agent for, as its own CLI spells it. See [Agents and wrappers](#agents-and-wrappers). |
| `--agent-timeout-ms N` | Kill an agent after N ms (`CW_AGENT_TIMEOUT_MS`; default 10 minutes; at most 24 days). Text that is not a number of ms is refused, exit 1. |
| `--json` | Print the result as one JSON object on stdout. |
| `--quiet` | No `[drive]` progress lines. Agent output is not changed. |
| `--verbose` | Show the agent's full narration in its live view (`CW_VERBOSE=1`). See [Live output](#live-output). |
| `--no-color` | No color (`NO_COLOR` and `CW_NO_COLOR` do the same). |
| `--no-open` | Do not open `report.html` at the end (`CW_NO_OPEN=1`). |
| `--resume --run <id>` | Finish a run that stopped. See [Resume a run](#resume-a-run). |

### What happens

```text
question -> plan (the app's phases and tasks)
         -> for each phase: worker input.md -> agent -> result.md -> evidence gate
         -> one verifier-gated commit -> report.md and report.html
```

- Each worker gets a folder, `.cw/runs/<run-id>/workers/<worker-id>/`, with
  `input.md` (the task) and `manifest.json`. Results of earlier phases are
  quoted there as data, each between two marker lines that hold the quoted
  text's sha256: a result cannot write its own end marker, and so cannot
  pass the text after it off as CW's.
- The agent writes `result.md`. CW reads it and runs the
  [accept gates](#accept-gates).
- A failed agent or a refused result is tried again. The reason goes into
  the next `input.md`, below the task, under "## Previous Attempt", on one
  line. After 3 tries the worker is parked and the run stops `parked`. An
  agent that ran past its time limit is parked at once.
- A parallel phase runs up to the workflow's `maxConcurrentAgents` agents at
  once (12). Map and Assess run together in one round; Verify and Verdict
  are one agent each.
- When every worker is accepted, CW makes one commit, gated on the verdict
  task. See [The commit gate](#the-commit-gate).
- The report is written in every case, also when the run stops. Only a
  second Ctrl-C leaves it as it was.
- On a TTY, with no `--json`, CW opens `report.html` in your browser at the
  end. `CW_OPENER` names the program that opens it; by default `open` on
  macOS and `xdg-open` elsewhere.

### Exit codes

| Exit | Meaning |
|---|---|
| 0 | The run is complete. |
| 2 | The run stopped `blocked` or `parked`. The report was still written. |
| 1 | CW refused or could not start: bad input, no such run, no folder, no git project. |
| 129, 130, 143 | A closed terminal (129), or a second Ctrl-C (130) or SIGTERM (143), ended CW at once. The first Ctrl-C or SIGTERM stops the run with exit 2. |

A run with no agent set up is still made. It ends `blocked`, exits 2, and
says how to set an agent: `-claude` on the `Next:` line, `-claude` or
`CW_AGENT_COMMAND` in the JSON `hint`.

### `--json`

`cw -q --json` prints one object; so does `cw -q` with its output piped.
`status` is `complete`, `blocked` or `parked`. `commitId` is `state-0001`
when the run committed. `resumedFrom` is there when the run was resumed, and
`reopenedWorkers` when `--resume` reopened parked workers. `hint` is there
when the run stopped; it names the next command.
A refused final commit is a step with action `commit` and status
`blocked`; its reason starts `final commit refused:`.

### Live output

Progress, prompts and errors go to stderr. stdout carries the result: JSON
when piped or with `--json`, a short summary on a TTY.

- On a TTY, `[drive]` lines name each agent as it starts, and count each
  phase: `[drive] ==> Verify » (0/1)` while it has work left,
  `[drive] ==> Verify ✓ (1/1)` when it is done.
- An agent that runs alone (Verify, Verdict, a last retry) has the
  terminal: its wrapper draws a live view. Agents that run side by side
  show only the `[drive]` lines.
- Piped, nothing is shown unless `CW_DRIVE_PROGRESS=1` (the `[drive]`
  lines) or `CW_AGENT_STREAM=1` (the wrapper's plain trace, also only for
  an agent that runs alone). `CW_NO_STREAM=1` turns the agent's stream off.
- While a round waits, a line `[drive]   … <Phase> still working — 20s` is
  added every `CW_DRIVE_TICK_MS` ms (10 s by default; `0` turns it off).
  With more than one agent it also says how long they have been quiet. It
  is not added while a live view is on the screen.
- A failed try with tries left says why:
  `[drive] ✗ <task> (<phase>) — agent hop failed: ...; trying again (2/3)`.
- The wrapper writes the agent's full narration to `transcript.md`, next to
  the worker's `result.md`, also when nothing is shown. There is none when
  CW killed the agent at its time limit, or for `-claude` with
  `CW_NO_STREAM=1`.
- The end, on a TTY: `✓ Report: <path>`, `✓ Status: complete — N/N workers`,
  and the next command. `!` replaces `✓` when the run is not complete;
  then `Why:` gives the reason (not on a run with no agent set up).

### Where things are kept

```text
.cw/runs/<run-id>/state.json          the run (schema 2)
.cw/runs/<run-id>/workers/<id>/       input.md, manifest.json, result.md; from the wrapper
                                      transcript.md; after a failure logs/
.cw/runs/<run-id>/results/            accepted results
.cw/runs/<run-id>/telemetry.json      the telemetry ledger, one hash-chained record per accepted result
.cw/runs/<run-id>/commits/            the verifier-gated commit snapshot
.cw/runs/<run-id>/receipts/           receipts the run cited
.cw/runs/<run-id>/report.md           the report (and report.html)
.cw/runs/<run-id>/drive.lock          held while a process drives the run
.cw/receipts/<receipt-id>.json        cw check receipts
$CW_HOME/agent-config.json            a saved agent setup (optional)
```

`CW_HOME` defaults to `$XDG_STATE_HOME/cool-workflow`, else
`$HOME/.local/state/cool-workflow`.

### State safety

- `state.json`, `telemetry.json`, `manifest.json`, receipts and the commit
  snapshot are written atomically: CW writes a temp file in the same folder,
  then renames it over the target. A crash leaves the old bytes or the new
  bytes, never a torn file. `state.json` and `telemetry.json` are also
  fsync'd before the rename (`src/shell/fs-atomic.ts`). The Markdown and
  HTML files are written in place. If a crash cuts a report short, run
  `cw report` to write it anew.
- One process drives a run at a time. `cw -q` and `cw --resume` hold
  `.cw/runs/<run-id>/drive.lock`. A second process is refused at once with
  the holder's pid. It never waits and never writes.
- The telemetry ledger's append runs under a file lock (`withFileLock`), so
  two writers cannot drop a record. A lock whose holder is gone is taken
  over by one winner only.
- A run's `state.json` is data, not a list of places to write. Each load
  makes the run's paths again from the folder it was found in, the commit
  snapshots too, so a run can still be reported and bundled after its project
  folder was moved or renamed. A run id must be one safe path segment.
- A task's accepted result is read only from `results/<task>.md` in the run's
  own folder; a `resultPath` in `state.json` never points the read
  elsewhere. A result that is a symlink out of the run folder, or is not a
  plain file, counts as not there. When the run's `receipts/` is a symlink
  or no folder, CW does not read it, and `## Check Receipts` says so.
- A symlink, hard link, pipe or folder found in place of `report.md`,
  `report.html` or a worker's `input.md` is removed, never written through.
  The shipped wrappers do the same with a symlink or pipe in place of
  `result.md`, `transcript.md` or `logs/agent-stderr.log`, so an agent held
  in a sandbox cannot use them to write outside it. They write nothing at
  all when the worker folder itself was swapped for another one.
- A `state.json` that is not a plain file inside the run's own folder is
  refused; a `telemetry.json` like that reads as a broken ledger. A worker's
  folder that is a link out of the run folder stops the drive.

### Old runs are refused

The run-state schema is `2` (`RUN_STATE_SCHEMA_VERSION` in
`src/core/state/types.ts`). A run with any other `schemaVersion` is refused
with one line, the first for an older one, the second for a newer one:

```text
cw: Run <id> was made by an older cw and cannot be read by this one; start a new run: cw -q "<question>"
cw: Run <id> was made by a newer cw and cannot be read by this one; update cw: npm install -g cool-workflow@latest
```

CW does not migrate, repair or rewrite old state. The old folder stays on
disk; delete it by hand if you want the space. Broken JSON, an `id` that is
not the folder's name, and state that lacks a required field or holds one of
a wrong type (a `null` task, for one) are refused in one line too.

## Resume a run

```bash
cw --resume --run <run-id>
```

A run can stop: an agent error, a timeout, a refused result, a refused
commit, a Ctrl-C. Fix the cause, then resume. CW runs the parked workers
again, each with a fresh budget of 3 tries, and tries the commit again.
Work that was accepted is kept.

- Run it in the project folder, or add `--repo <path>`. A run stays with
  the folder it was made in: once that folder is moved, resume refuses it.
- The run does not keep your choice of agent: give the same `-<vendor>` or
  `--agent-command` again. Without one, CW picks the agent in the order
  under [Agents and wrappers](#agents-and-wrappers).
- Ctrl-C stops after the current step and prints the resume line. A second
  Ctrl-C, or closing the terminal, exits at once and kills the agents still
  at work.
- A worker that ran past its time limit is parked at once, not tried
  again: an agent that hung once will most likely hang again. Raise
  `CW_AGENT_TIMEOUT_MS`, or check the agent command.
- When a worker fails, `Why:` gives the reason and the agent's last stderr
  line. The full stderr tail of the last try, with keys hidden, is in
  `<workerDir>/logs/agent-stderr.log`. Each try starts with no such file, so
  it is gone when a later try is accepted. An `--agent-command` that runs alone
  on a TTY has printed it there instead.

## Read the report

```text
cw report [run-id]           write report.md and report.html; print the path
cw report [run-id] --show    print report.md
cw report [run-id] --open    open report.html in the browser
```

With no run id, `cw report` uses the run under `./.cw/runs/` that was
worked on last, so a run you just resumed comes before a newer one.
`--run <id>` names a run too; an empty one is refused. `--repo PATH` (or
`-r`, `-d`, `--dir`) reads the runs of that folder; a path that is no folder
is refused. With no run at all it prints
`No run yet. Try: cw -q "<question>"`. The report is made again from the
saved files each time. Making it never runs a command and never asks git.

`report.md` has these parts, in order:

- **Header**: run id, workflow, times, repository, question, loop stage,
  and `Status:`, which counts workers only. `DONE`: every one is accepted,
  which does not say that the code is good.
  `FAILED`: one is parked. `RUNNING`: some are done or under way, also when
  the run stopped there. `QUEUED`: none has started. Whether the run
  committed is in "## State Commits".
- **## Answer**: the verdict task's summary and its evidence, one
  `path:line` (or `receipt:<id>`) per line, and where the full result is.
  Missing when no verdict task finished. When the result file does not read
  now (an older cw accepted it), it is the answer CW accepted then. A
  heading mark in the summary is written `\#`, so the agent's words cannot
  look like a section of CW's own (`report.html` shows it as `#`); a
  `# note` in a code fence stays as it is.
- **## Check Receipts**: each receipt the run cited. Only there when the
  run cited one.
- **## Phase Status**: a table of phases, with done and total tasks.
- **## Results**: each accepted result, in full, under `### <taskId>`. When
  a result leaves a code fence open, CW adds the closing mark after it.
- **## Pending Tasks**: tasks not done, with their last error.
- **## Telemetry**: how many agent hops were `attested`, `unattested` or
  `absent`; the models the agents named (self-reported, never checked by
  CW); and whether the telemetry ledger chain verifies.
- **## State Commits**: the verifier-gated commit, its verifier task and
  how many evidence items it has.

`report.html` is the same text, styled. `--json` on `cw report` prints
`{ "path": ... }`, or `{ "runId": null }` when there is no run.

## Check: `cw check`

An agent that says "the tests pass" has only said it. A receipt is a
record that the command truly ran, on which code, and how it ended. CW
runs your command. It never reads the output for meaning.

```text
cw check -- <command> [args...]   run it, keep a receipt
cw check list                     every receipt here, and whether it can be cited now
cw check show <receipt-id>        one receipt, and the next step
```

`cw check -- npm test` runs `npm test` in the repo folder (`--repo PATH`,
default the current folder), with no shell. The words after `--` are the
program and its arguments, as given; it gets no stdin. On a terminal its
output is shown on stderr as it runs (`--quiet` hides it), then one line on
stdout:

```text
✓ passed: npm test (exit 0 at 1a2b3c4) — receipt rc-0123456789abcdef. Cite it as receipt:rc-0123456789abcdef. Next: cw check show rc-0123456789abcdef
✗ failed: npm test (exit 1 at 1a2b3c4) — receipt rc-0123456789abcdef records it. Fix the failure, then run: cw check -- npm test
! passed: npm test (exit 0 at 1a2b3c4), but receipt rc-0123456789abcdef cannot be cited: <why>. Next: <command>
```

`+ changes` after the commit means there were uncommitted changes. The `!`
line means the command passed, but a result cannot cite the receipt, for one
because the command itself changed a file. `cw check` still exits 0.

Piped, or with `--json`, it prints one JSON object: `schemaVersion`, `ok`,
`id`, `cite`, `path`, `argv`, `exitCode`, `signal`, `gitHead`, `dirty`,
`signed`, `usable`, `code`, `reason`, `next`. `ok` says the command passed;
`usable` says the receipt can be cited now, and `code` why not.

- A command that does not exit 0 makes `cw check` exit 1. The receipt of
  the failure is still kept.
- Run the check in the folder the run reviews, not in a subfolder: a run
  finds only the receipts in its own repo folder.
- A program that is not on `PATH` is an error and leaves no receipt.
- A `--repo` folder that is missing, or is a file, is refused: exit 1. So
  it is by `list` and `show`: a wrong path does not read as a folder with no
  receipts.
- Write the `--`. Without it CW reads the flags as its own, so one that
  `cw check` does not have (`cw check git diff --exit-code`) is refused:
  exit 1, nothing run, no receipt. One it has, like `--json`, is still taken
  by CW. A word before the `--` (`cw check npm test -- --coverage`) is
  refused too: write `cw check -- npm test -- --coverage`. So is a `true` or
  `false` after an on/off flag (`cw check --tee true npm test`): it would run
  as the command.
- `cw check list` and `cw check show` print JSON when piped. `show` exits
  1 when the receipt cannot be cited now.
- `list` and `show` are words of `cw check`. To run a program named
  `list`, give its path: `cw check -- ./list`.
- `--tee` passes the command's output and exit code through: its
  stdout goes to stdout and its stderr to stderr as it runs, and `cw check`
  exits with the command's own exit code (128 + the signal number when a
  signal ended it). The one receipt line goes to stderr; no JSON is
  printed. The command still gets no stdin and sees a pipe, not a
  terminal. One that cannot start exits 1, not 127. When the receipt
  cannot be saved (a read-only folder, a full disk), that line says so and the
  exit code is still the command's.
- A check stopped with Ctrl-C leaves no receipt.

### Test runs in Claude Code

Install the plugin once, in a Claude Code session:

```text
/plugin marketplace add coo1white/cool-workflow
/plugin install cool-workflow@cool-workflow
```

In a shell, put `claude` in front in place of the `/`: `claude plugin
marketplace add ...`. The plugin does not bring `cw`: install that too
([Install](#install)). If the install summary says so, run
`/reload-plugins`. Claude Code's own page: [Install and manage
plugins](https://code.claude.com/docs/en/plugins/install).

From then on, a test run the agent starts gets a receipt by itself. A
`PreToolUse` hook on the Bash tool (`scripts/auto-receipt-hook.mjs`)
changes a plain test command into `cw check --tee -- <the same command>`,
so the agent sees the same output and exit code, plus the receipt line.

- Changed: one simple command that starts with `npm test`, `npm run
  test…`, `pnpm`/`yarn`/`bun` `test` or `run test…`, `npx vitest`, `npx
  jest`, `pytest`, `go test`, `cargo test` or `make test`.
- Not changed: anything with a pipe, `&`, `;`, a redirect, `(` or `)`, a
  backtick, `$`, a backslash or a second line; any other command; and when
  `cw` is not on `PATH`. So `npm t`, `pnpm test:unit`, `python -m pytest`
  and `CI=1 npm test` get no receipt by themselves. Run such a command as
  `cw check --tee -- <command>`. To set a variable for it, use `env`:
  `cw check --tee -- env CI=1 npm test`.
- Not changed either when the `cw` on `PATH` has no `check --tee` (older
  than 0.5.0, or another tool named `cw`), or when the test program is not on
  `PATH` but a shell function or alias. An alias with the name of a program
  that is on `PATH` is not used: the program runs.
- The hook decides no permission. Claude Code checks its permission rules
  against the changed command, so a rule for `npm test` alone no longer
  covers it; allow `cw check --tee -- npm test` too to skip the prompt.
- Off: set `CW_AUTO_RECEIPT=off` in the environment Claude Code runs in.

### The receipt file

A receipt is written once and never changed: `.cw/receipts/<id>.json`.
It holds `kind` (`check-receipt`), `schemaVersion` 1, `argv`, `cwd`,
`gitHead` (HEAD when the command started; null outside git), `dirty`,
`treeDigest` (sha256 over what is not committed), `exitCode` (null when a signal
ended it), `signal`, `startedAt`, `endedAt`, `stdout` and `stderr` (each a
`sha256`, a `bytes` count and a `tail` of the last 20 lines, at most 2000
characters), `cwVersion`, `digest` (`sha256:` over the key-sorted JSON of
every field but `id`, `digest` and `signature`, keys sorted at each level,
no spaces, UTF-8), and `id` (`rc-` and the first 16 hex of the digest).
Before the first commit `gitHead` and `treeDigest` are null too.
`treeDigest` is also null when CW could not read the changes.

`treeDigest` covers the whole repo, also when `cw check` runs in a
subfolder: the uncommitted diff (of the files themselves, never of a
`textconv` view) and each new file that git does not ignore, with whether it
is a program or a link. Every `.cw/`
is left out. A git repo inside the project (a clone, a `git worktree`, a
submodule with changes, also one set to `ignore`) goes in with its own HEAD
and changes, so work done there makes the receipt stale. Where an agent
works in a worktree inside the project, such as `.claude/worktrees/`, have
git ignore that folder (`.gitignore` or `.git/info/exclude`). Where the
check itself writes files into a submodule, have the submodule ignore them,
or its receipt is stale at once
(`git -C <submodule> rev-parse --git-path info/exclude` names the file).
A submodule copied with `cp -r` cannot be read, from the project or from
inside the copy, since git still takes the first folder for its files:
ignore or remove the copy. The same holds where `core.worktree` or
`GIT_WORK_TREE` names another folder.

When `CW_CHECK_PRIVKEY` names an ed25519 private key (PEM text or a file),
the receipt also has `signature`: `algorithm` (`ed25519`) and `value`
(base64). It signs the text of `digest`, with the `sha256:` in front.
CW never hands that key to an agent, nor to the command it checks.

What an unsigned receipt proves: the file was not changed after it was
written. It does not prove CW wrote it, since anyone can work out a
digest. It catches an agent that says "the tests pass" without running
them. It does not catch an agent that writes a whole false receipt into
`.cw/receipts/`. To shut that out, keep a key the agent cannot read: set
`CW_CHECK_PRIVKEY` when you run `cw check`, and `CW_CHECK_PUBKEY` for the
runs that cite receipts. An unsigned or wrongly signed receipt is then
refused (`receipt-unsigned`), and so is every receipt when the key itself
cannot be read. Keeping the agent out of `.cw/receipts/` is the job of the
host's sandbox.

CW reads the code through git, so a receipt is only as good as the repo's
`.git` folder. To read it, CW runs no fsmonitor program, git hook, external
diff or textconv that the repo's config names. A `filter.<name>.clean` or
`process` program still runs, as Git LFS needs it, and in a partial clone
git may fetch a missing object: do not run `cw check` in a folder whose
`.git/config` you do not trust, just as you would not run `git status`
there. A file marked `assume-unchanged` or `skip-worktree` is
one git does not look at, so a change to it is not seen. The same holds for a
change git takes out before it compares, such as line ends under `text=auto`.
In a folder with its own `.git`, `GIT_DIR`, `GIT_WORK_TREE` and
`GIT_INDEX_FILE` from outside (a git hook sets them) are not used.

### Citing a receipt

A result cites a receipt as evidence: `receipt:<id>`, at the top of the
result or inside one finding. When the result is taken in, CW checks each
cited receipt against the code as it is now. At the commit it checks those
of the verdict again. It refuses unless all of these hold, in this order:

```text
receipt-not-found  no .cw/receipts/<id>.json        Next: cw check list
receipt-tampered   digest or id do not match, or
                   the file is not a receipt        Next: cw check list
receipt-unsigned   CW_CHECK_PUBKEY is set and the
                   signature is missing or wrong    Next: cw check -- <command>
receipt-failed     exit code is not 0, or a
                   signal ended the command         Next: cw check -- <command>
receipt-no-git     made outside git, or before
                   the first commit                 Next: git add -A && git commit -m "save work" && cw check -- <command>
receipt-other-folder  made in another folder of
                   this repo                        Next: cw check -- <command>
receipt-stale      HEAD or the uncommitted files
                   differ from now                  Next: cw check -- <command>
                   or CW cannot read the
                   uncommitted changes              Next: git status --short --untracked-files=all
```

CW cannot read the uncommitted changes when a new folder is a git repo with
no commit in it, when it has no right to read a new file, or when a new
file's name is not UTF-8. No receipt can be cited until you commit, ignore or
move it. Then run the check again.

The message gives the reason and one next command, for example:
`Task verdict:x cites a receipt CW cannot accept: the code changed since
receipt rc-… was made (it ran at 1a2b3c4, now 5d6e7f8). Next: cw check --
npm test`. `cw check show <id> --json` gives the code.

When the commit refuses a receipt, the run stops `blocked`, exit 2, and the
reason starts `final commit refused:`. A new receipt does not help then,
since the verdict still cites the old one. Put the code back as it was and
[resume the run](#resume-a-run), or ask again.

Two of the next commands need one thing first. Outside git, run `git init`
before the `receipt-no-git` one. For `receipt-unsigned`, run the check
yourself with `CW_CHECK_PRIVKEY` set for that one command. Never set it in the
shell you run `cw -q` in: CW does not pass it on, but the agent runs as you and
may read what CW itself was started with. Keep the key file where the agent
cannot read it too.

A receipt is for the folder the check ran in. A copy in the `.cw/receipts/`
of another package of the same repo is refused (`receipt-other-folder`),
signed or not. A repo that was moved or cloned keeps its receipts: there the
subfolder must be the same. When the first folder is gone, a receipt at the
top of the repo cannot be told from one made elsewhere, and is taken.

An accepted receipt is copied into the run
(`.cw/runs/<run-id>/receipts/<id>.json`). The report lists it under
`## Check Receipts`, and where the verdict cites it a line of CW's own
stands under the evidence entry: `CW: verified by receipt <id> (exit 0 at
<sha>): <command>`. The same words inside an entry are the agent's.
`cw report bundle` takes the receipt along. The run's copy counts when the
one in `.cw/receipts/` is gone.

## The gates

CW keeps committed state apart from work that is not done:

```text
only verified state becomes committed state
```

### Accept gates

A worker's `result.md` is data. CW refuses it, and tries the worker again,
when:

- there is no `result.md`;
- `result.md` is not a plain file (a symlink, a pipe, a folder), or resolves
  outside the worker's folder;
- its last `cw:result` block is not valid JSON (one cut short is not), or
  is null, a number or a text;
- it names a `cw:result` block, but none starts on a line of its own;
- a task that needs evidence (the Verify and the Verdict task) cites none
  that is grounded: a `path:line` locator, a URL, or a `namespace:value`
  token, not free text;
- a P0, P1 or P2 finding has no grounded evidence of its own (in a finding
  that is one sentence, the words critical, high and medium count too);
- two or more of the files it cites, and at least half of them, are CW's own
  run files under `.cw/`;
- a cited receipt fails a check in [Citing a receipt](#citing-a-receipt);
- the verdict's `evidence` names a file that is not on disk, or the verdict
  cites, there or in a finding, a line past the end of a file.

After 3 refusals the worker is parked and the run stops.

`results/<task>.md` is the text these checks read. A process the agent left
running cannot change it by writing `result.md` again afterwards.

"Grounded" is a check of shape: any entry with a `/` in it, or with a file
ending, passes. Only the verdict's files are looked up on disk, and a path
with a space in it only when it ends with a line (`my docs/a.md:3`). So read
what a finding cites; CW does not say that the lines bear it out.

### The commit gate

A run makes one commit, at the end, once every worker is accepted. The
commit is gated on the verdict task (`verdict:*`, `synthesis:*`): its
accepted result must carry evidence, and that evidence must hold. A run
that cannot pass stops `blocked`, writes the report, and makes no commit.
`cw --resume --run <id>` tries again once the cause is fixed. There is no
unverified checkpoint: a run is committed by the gate or not at all.

The commit is one entry in the run's `commits` list, and a snapshot in
`.cw/runs/<run-id>/commits/state-0001.json`:

```json
{
  "id": "state-0001",
  "reason": "agent-delegation-drive: all 14 workers accepted",
  "verifierGated": true,
  "verifierTaskId": "verdict:synthesis",
  "evidence": ["src/server.ts:42"],
  "gitHead": "1a2b3c4..."
}
```

These are the main fields; the entry also holds its time and the full paths
of the run's files. In the snapshot it is under `commit`, next to the list
of `tasks`. `evidence` is copied from the verdict task's accepted result.

The same checks run when the verdict's result is taken in, so a bad
citation is retried and parked there first. The commit gate is the last
line: it refuses when the code changed after that, for one while the run
was stopped. The reason starts `final commit refused: Verifier task <id>`
and goes on with one of:

```text
cites file evidence that does not resolve on disk: <locators>
cites a line past the end of its file: <path>:<line> (<path> has <n> lines)
cites a receipt CW cannot accept: <reason>. Next: <command>
```

Three more (`has no evidence`, `evidence is not grounded`, `cannot back a
commit`) come up only when `state.json` itself was edited.

At both gates a file locator must name a file on disk, and a `path:line`,
`path:a-b` or `path:a,b` locator lines inside it.
Lines start at 1. `path:line:col` is read as `path:line`, and `path#L3` or
`path#L3-L5` as `path:3` or `path:3-5`. Backticks round a locator, or a note
after `path:line`, do not hide it from these checks; `host.com:443 is up`
and `tests/unit:46 passed` name no file.
`CW_REQUIRE_RESOLVABLE_EVIDENCE=0` turns both off when the verdict is taken
in, but at the commit only the first: a line past the end still blocks the
run there.

## Verify a bundle

A bundle is one file, `<run-id>.cwrun.json`. It holds the run's folder, with
a digest for each file: the report, the results, the receipts, the
telemetry ledger, the commit and all of `workers/`. Only `state.json`, lock
files and temp files stay out. Anyone can check it offline with one
command: no source repo, no `.cw` folder, no key handed over on the side.

Whoever gets a bundle gets your question, every prompt and answer with the
code they quote, what agents left in `artifacts/` and `logs/`, the command
and last output lines of each cited receipt, and the full paths on your
machine, which often hold your user name. Nothing is taken out, and the
contents are base64, not encrypted.

```text
cw report bundle <run-id> [--repo PATH] [--output FILE] [--with-trust-key PEM] [--extract-report FILE]
cw report verify-bundle <bundle> [--pubkey PEM] [--strict-signatures] [--require-signatures] [--extract-report FILE] [--json]
```

- `cw report bundle` writes the bundle (default: `<run-id>.cwrun.json` in
  the current folder), then verifies it at once. It exits 1 when the bundle
  does not verify; the file is still there, so do not send it. `--repo` names
  the folder the run is in; the files are still written from the current folder.
  `--with-trust-key` embeds an ed25519 PUBLIC key (default:
  `CW_AGENT_ATTEST_PUBKEY`). CW never exports a private key: given one, or a
  key it cannot read, it stops with exit 1 and writes no bundle.
  `PEM`, here and for `--pubkey`, is the path of a key file. Key text works
  too, but only with `=` (`--pubkey="$(cat key.pub)"`), as it starts with `-`.
- `CW_MAX_RUN_ARCHIVE_BYTES` (the bundle file), `CW_MAX_RUN_ARCHIVE_FILES`
  (files in it) and `CW_MAX_RUN_ARCHIVE_CONTENT_BYTES` (their bytes, decoded)
  cap what both commands accept: a bundle over one fails (`archive-limit`).
  None is set by default.
- `cw report verify-bundle` exits 1 whenever `ok` is false. An unsigned
  bundle can be edited and its digests made again, and `ok` stays true. In a
  script, name the signer's key:
  `cw report verify-bundle <file> --require-signatures --pubkey <key> && ship`.
  That stops a change to any finding still signed; one whose signature was
  taken out can be changed (see [Turn signing on](#turn-signing-on)).
- A malformed bundle gives the same JSON, with the error text as the code of
  a `bundle` entry in `failedChecks` when no other check names it. The command
  writes nothing but the `--extract-report` file, which must be under the
  current folder (or `--cwd`), links followed; any other place fails
  (`path-outside-working-directory`). It is never the bundle itself
  (`path-is-the-bundle`), and it is written only when every check passed
  (`bundle-not-verified`).

What `verify-bundle` checks:

1. **Archive bytes.** Every file's sha256, and the manifest digest, match.
2. **Telemetry ledger.** `telemetry.json` holds one record per accepted
   result, each hash-chained to the one before. The chain is worked out
   again; a broken link fails. A bundle with no `telemetry.json`, or with
   the last records taken off, passes this check.
3. **Signatures.** Each signed telemetry record is checked again with
   ed25519. Key order: `--pubkey`, then the bundle's embedded key, then
   `CW_AGENT_ATTEST_PUBKEY`. A `--pubkey` that differs from the embedded
   key fails (`trust-key-mismatch`). A key that is named but is no key (a
   missing file, a blank `--pubkey`, broken PEM) fails
   (`trust-key-unreadable`). A blank variable counts as not set.
   The embedded key is read as PEM text only; a path there is never opened.
   A private key, given or embedded, fails too (`trust-key-private`): who
   holds such a bundle can sign anything, so its signatures prove nothing.
4. **Report, result and signature agree.** For each record whose signature
   covers a result digest, the result file must hash to that digest, and
   `report.md` must hold the result under its own `### <taskId>` part.
   Editing a signed result there, in its own file, or in both to match,
   fails. The rest is not compared with anything: a changed `## Answer`, a
   line added after a result, any change to `report.html`, or another run id
   on the bundle passes once the digests are made again. The exact signed
   texts are the bundle's `results/<task>.md` files.
5. **Receipts.** Each `receipts/<id>.json` must be intact and record
   exit 0. A failure shows as `receipt-tampered:<id>` or
   `receipt-failed:<id>` in `failedChecks`.

`trustLevel` is `"signed"` only when at least one result-covering
signature checked out, none failed, and checks 4 and 5 held. Otherwise it is
`"unsigned"`. It says nothing of checks 1 and 2, so a broken bundle can read
`"signed"`: go by `ok` first. `"unsigned"` is what you get by default:
nothing is signed until you [turn signing on](#turn-signing-on). With no
key, signatures are not checked and checks 1, 2 and 5 decide `ok`.
`--strict-signatures` refuses a bundle that holds signed records when there
is no key to check them; it lets one with no signed record pass.
`--require-signatures` refuses any `"unsigned"` bundle.

`--json` keys:

- `cw report bundle --json`: `schemaVersion`, `runId`, `archivePath`,
  `trustKeyEmbedded`, `verification`, `ok` (and `reportExtractedTo` when
  asked).
- `cw report verify-bundle --json` (and `verification` above):
  `schemaVersion`, `archivePath`, `runId`, `ok`, `archiveOk`,
  `telemetryVerified`, `trustKeySource`, `signatureKeyProvided`,
  `signaturesChecked`, `signaturesReverified`, `signaturesFailed`,
  `trustLevel`, `reportFindingsVerified`, `failedChecks` (and
  `reportExtractedTo`).

Read a green `signed` verdict as "the findings signed with this key are
present and unaltered", and a green `unsigned` one as "the parts of this
file still match each other", nothing more. See [Trust model](#trust-model).

## Trust model

Read this before you trust a CW record. It says what the checks prove,
and what they do not.

CW keeps the books. It does not run the model. That is why the guarantees
hold, and it is also their limit.

### What is signed

By default, nothing: `-claude` and the other agent flags start wrappers
that do not sign. Once you [turn signing on](#turn-signing-on), a signing
wrapper signs, with your ed25519 private key,
`{ usage, runId, taskId, promptDigest, resultDigest }`: the usage the agent
reported, and the sha256 of the worker's `input.md` and `result.md`. The
binding to this run, task and prompt means a signature cannot be reused on
another hop. A signature with no `resultDigest` in it still counts as
`attested`, but it does not make a bundle `signed`.

CW takes the prompt digest when it writes `input.md`, before the agent
starts: if the agent changes `input.md`, a signature made over the changed
text reads `unattested`.

CW holds only the PUBLIC key (`CW_AGENT_ATTEST_PUBKEY`, or
`--agent-attest-public-key`). It verifies the signature when it takes the
result in, and again in `cw report verify-bundle`. It records one of three
states, and never moves one up to "trusted" quietly:

| State | Meaning |
|---|---|
| `attested` | A good signature over the usage, bound to this run, task and prompt, checked with the set public key. |
| `unattested` | Usage was reported, but the signature is missing, malformed, made with another key, or does not match. Also: no key is set. |
| `absent` | The agent reported no usage. |

The model id is what the agent said about itself (`agent-self-reported`)
or `absent`. CW never checks the claim.

### Turn signing on

The two scripts come with every install, next to the agent wrappers. Make
a key pair once, outside any repository:

```bash
A="$(node -p 'path.dirname(fs.realpathSync(process.argv[1])) + "/agents"' "$(command -v cw)")"
node "$A/cw-attest-keygen.js" --out-dir "$HOME/.cw-keys"
```

It writes `cw-attest.key` (private) and `cw-attest.pub` (public). A second
run into the same folder is refused, exit 1: it never writes over a key.
Then, before a run (in a new terminal, set `A` again first):

```bash
export CW_AGENT_ATTEST_PRIVKEY="$HOME/.cw-keys/cw-attest.key"
export CW_AGENT_ATTEST_PUBKEY="$HOME/.cw-keys/cw-attest.pub"
export CW_AGENT_COMMAND="node $A/cw-attest-wrap.js --manifest {{manifest}} -- node $A/claude-p-agent.js {{input}} {{result}}"
cw -q "How does auth work?"
cw report --show | grep attestation:
```

The wrapper signs with the first key and CW checks with the second. The
last line should count every hop as `attested`. If it does not:

- An agent flag such as `-claude` takes the place of `CW_AGENT_COMMAND`, so
  leave it off. For another agent, name its wrapper in `$A` in place of
  `claude-p-agent.js`.
- Set the public key before the run. A result taken in without it is
  `unattested`, and a key set later does not change that.
- Only a result with a usage report is signed. The Copilot and Antigravity
  wrappers report none, so their hops stay `absent`.
- CW splits `CW_AGENT_COMMAND` at white space, so no path in it may have a
  space.

`cw report bundle` embeds the key `CW_AGENT_ATTEST_PUBKEY` names, or the one
you give with `--with-trust-key "$HOME/.cw-keys/cw-attest.pub"`. Send
`cw-attest.pub` to the reader by another way than the bundle. The reader
runs the second line, with the path of their own copy:

```bash
cw report bundle <run-id>
cw report verify-bundle <run-id>.cwrun.json --require-signatures --pubkey "$HOME/.cw-keys/cw-attest.pub"
```

It should say `trust: signed` and count every hop, such as `14/14`. A
finding changed under its signature now fails with exit 1. Two things to
watch:

- `--pubkey` matters. Without it the key inside the bundle is used, and
  someone who changes the findings can sign them again with a key of their
  own and embed that one.
- The count is no proof. One good signature is enough for `signed`, and a
  full count can still hide a finding whose signature is gone. To be sure of
  one finding, look in the bundle's `telemetry.json`: its task must have
  exactly one signed record.

Keep `cw-attest.key` out of the repository, which agents read, and out of
`.cw/`, whose run folders go into bundles. CW never reads the private key,
and the wrapper takes its variable away from the agent. But the agent runs
as you, so one that looks for the file can read it: a signature keeps out a
person who does not hold your key, not the agent on your own machine.

### What is chained

`telemetry.json` holds one record per accepted result; a refused try leaves
none. Each record chains to the one before through its hash; the chain
starts from the sha256 of `cw-telemetry-ledger:<run-id>`. Verification works
out every hash again and never trusts a stored one. A record that was
changed, moved, or taken out from the start or the middle breaks the chain.
Records taken off the end do not: a finished run has 14. A ledger that is
there but cannot be parsed fails closed. This needs no key and no network.

### What a green check proves

1. **Who said it.** Each `attested` number was signed by the holder of the
   private key, for that run, task and prompt.
2. **Not changed since.** The ledger has not been edited or reordered, and
   no record but the last ones was taken out, as far as a chain the writer
   can work out again can show (see 3 below).
3. **Anyone can check it.** `cw report verify-bundle` works on your own
   machine, offline, with only the bundle and the public key.
4. **CW made nothing up.** CW never reads the private key and calls no model.
   It cannot sign a finding, and it cannot invent a usage number.

### What it does not prove

1. **That the number is true.** A signature proves who said it, not that
   it was right. A dishonest keyholder can sign a lie; the lie is then
   bound to its signer. CW does not measure usage itself: that would mean
   calling the model.
2. **That a second party agrees.** When one operator runs CW, holds the
   only key and owns the machine, a green check shows that party agrees
   with itself. That is not third-party verification.
3. **That nothing was dropped.** The chain starts from a value the local
   writer knows. A writer who edits a record and then works out every
   later hash again makes a chain that verifies. So the guarantee is
   forward only: each signed finding that is in the report is unaltered.
   It does not say the report holds only signed findings, or that no
   signed finding was left out. CW-only decisions (the evidence gate, the
   commit gate) have no outside signer at all.
4. **That the work is good.** Signatures speak to where a record came from
   and whether it changed. The gates speak to evidence. Neither says the
   agent's answer is right.

To close gaps 2 and 3 you need a second party: a co-signer with a key the
operator does not hold, or an append-only place the local writer cannot
rewrite (a remote git history, a partner's log) where the run folder or
bundle is kept. CW cannot make that party itself.

### What an agent gets

CW starts the agent argv-style (`shell: false`), in the repository folder,
with nothing on stdin, and with only this of your env:

- `PATH`, `HOME`, `USER`, `TERM`, `NO_COLOR`, and the proxy and CA settings;
- the folders an agent CLI may keep its login in: `XDG_CONFIG_HOME`,
  `XDG_DATA_HOME`, `XDG_STATE_HOME`, `XDG_CACHE_HOME`;
- every name that starts with `CW_`, `ANTHROPIC_`, `CLAUDE_`, `OPENAI_`,
  `GEMINI_`, `DEEPSEEK_`, `CODEX_`, `GOOGLE_`, `COHERE_`, `MISTRAL_`,
  `OLLAMA_`, `AZURE_` or `AWS_`. That takes in cloud keys such as
  `AWS_SECRET_ACCESS_KEY`: unset what the agent should not have.

CW does not pass on a key under another name (`GITHUB_TOKEN`, `XAI_API_KEY`).
That is not a wall: the agent runs as you, and on Linux it can read the env CW
itself was started with. Take out of that env what the agent must not see; the
same holds for the keys below. These are never passed on, whatever their prefix
(`CW_NEVER_FORWARD_ENV` in `src/shell/execution-backend/local.ts`):

- `CW_RELEASE_VERDICT_PRIVKEY`: the release verdict signing key;
- `CW_CHECK_PRIVKEY`: the receipt signing key;
- `CW_WORKBENCH_TOKEN`, `CW_BENCH_TRACE_FILE`.

`CW_AGENT_ATTEST_PRIVKEY`, the usage signing key, goes only as far as the
wrapper that signs. `cw-attest-wrap.js` and every shipped vendor wrapper take
it out of the env of the program they start, and `CW_AGENT_ATTEST_PUBKEY` too,
as its path names the folder the pair was made in. When its value is a file
path, keep that file where the agent has no reason to read.

CW does not write the agent's command line into the run. `cw check` does write
its own: the receipt holds the whole command, so put no key in it. When an agent
fails, up to 4 KB of its stderr is kept in the worker's
`logs/agent-stderr.log`. In that log and in `transcript.md`, text that looks
like a credential is cut to its first 4 characters and `***[REDACTED]`: known
key shapes (OpenAI, Anthropic, xAI, Groq, Google, AWS, GitHub, GitLab, Slack,
Stripe, npm, Hugging Face, JWT), private key blocks, `Authorization`
headers, `--token <value>` flags, the login in a URL, and `name=value` or
JSON pairs named like `api_key`, `token`, `secret` or `password`. A short
word or number after `token:` or `api key:` counts as plain text and stays.
It works by shape, so a secret with no such shape or name stays too.
`result.md` is the agent's answer, which a signature may cover, and is never
changed: a secret in it stays in the report. A receipt holds the command
`cw check` ran, and its last output lines, as they were. Read a log, a report
or a bundle before you share it.

CW is not an OS sandbox. The only limit CW enforces itself is that
`result.md` is a plain file inside its worker folder. Reads,
network and processes are the agent host's job.

## Output rules

Every command keeps to these. Scripts may rely on them.

1. **Streams.** stdout is the result; stderr is progress, prompts and
   errors. Piped or with `--json`, the result is JSON; on a TTY it is a
   short text for people. Four commands print text when piped too:
   `cw version`, `cw help`, `cw report` and `cw report verify-bundle` (the
   last two take `--json`). `cw check --tee` gives stdout to the command it
   runs and puts its own line on stderr. Any other piped run that goes well
   writes nothing to stderr, unless you turn it on (see
   [Live output](#live-output)). A pipe gets no escape bytes and no `\r`
   of CW's own. Text CW did not write (an agent's result, a stored receipt,
   a received bundle) goes into a pipe as it is; on a terminal each control
   or bidi character in it shows as its `\uXXXX` code, so it cannot move the
   cursor, hide a line or set the title. A line break in a value shown on
   one line becomes a space, or `\u000a` in an error or a command to run
   again.
2. **Line forms.** An error is `cw: <what went wrong>`. When CW knows the
   next command, a second line gives it: `Try: <command>`. Most usage
   errors have no such line; the message says what is missing. A run that
   stopped and a check name one next command: on a TTY in the text, in the
   JSON as `hint` (run) or `next` (check). A stopped run goes on with
   `cw --resume --run <id>` and the same agent flag.
3. **Exit codes.** `0` done; `1` refused or failed; `2` a run that stopped
   with its report written; `129`, `130` or `143` when a closed terminal,
   Ctrl-C or SIGTERM ended CW at once (in a run, only the second Ctrl-C or
   SIGTERM does). `cw check --tee` is apart:
   it gives back the exit code of the command it ran.
4. **Stable shapes.** `--json` keys, exit codes and flags do not change
   shape in a patch release. While CW is on 0.x, a new minor version (0.5
   to 0.6) may break one: see [Removed surfaces](#removed-surfaces). Human
   text and HTML may change. A later release may add a JSON field; do not
   depend on field order.
5. **Color.** Only on a TTY; stdout and stderr are each asked about their
   own text. Off with `NO_COLOR`, `CW_NO_COLOR`, `--no-color` or
   `TERM=dumb`, which also hold for a wrapper's live view. Forced with
   `FORCE_COLOR`, also into a pipe, but not for the agent, which does not
   get that name. `NO_COLOR` wins over `FORCE_COLOR`. JSON never has color.
   Color is never the only sign: `✓`, `!` and `✗` say the same.
6. **Lines, not redraws.** CW adds lines at the end; on a TTY a sign of
   life is a new line, at least every 10 s while an agent works. (A
   wrapper's live view of its own agent may redraw in place on a TTY; then
   no line is added. With `TERM=dumb` that view draws nothing.)
7. **A broken pipe is not an error.** When the reader goes away early
   (`cw check list --json | head -1`), CW stops quietly. The exit code
   stays the command's own: 0 for a list, 1 for a bundle that failed its
   check. A command that was still at work ends there with 1, never 0: a
   run goes on with `cw --resume`; `cw check --tee` stops the command it
   runs and keeps no receipt.
8. **Speed and size.** `cw version` and `cw help` answer in under 100 ms.
   The `cw help` front page has at most five commands; its other rows are
   flags and agents.

## Agents and wrappers

CW delegates. It starts the agent as a child process and reads back what
the agent wrote. The model runs in the agent's process, never inside CW.
CW has no model SDK, holds no API key, and calls no model API. Any key
comes from the agent's own login, or from the part of your env that CW
passes on: see [What an agent gets](#what-an-agent-gets).

| Flag | Builtin | Runs |
|---|---|---|
| `-claude` | `builtin:claude` | `claude -p` (native) |
| `-codex` | `builtin:codex` | `codex exec` (native) |
| `-gemini` | `builtin:gemini` | Gemini via opencode (`CW_GEMINI_MODEL`) |
| none | `builtin:gemini-cli` | `gemini`, Google's own CLI |
| `-opencode` | `builtin:opencode` | opencode (`CW_OPENCODE_MODEL`, or its default model) |
| `-deepseek` | `builtin:deepseek` | DeepSeek via opencode (`CW_DEEPSEEK_MODEL`) |
| `-muse` | `builtin:muse` | `muse exec` (`CW_MUSE_MODEL`) |
| `-copilot` | `builtin:copilot` | `copilot -p` (`CW_COPILOT_MODEL`; beta) |
| `-antigravity` | `builtin:antigravity` | `agy -p` (beta) |
| `-grok` | `builtin:grok` | `grok -p` (`CW_GROK_MODEL`) |

The agent is chosen in this order: a flag, then `CW_AGENT_COMMAND`, then
`$CW_HOME/agent-config.json`, then the first of claude, codex, gemini,
opencode, muse found on `PATH` (`CW_NO_AUTO_AGENT=1` turns that off).
A `gemini` found there runs as `builtin:gemini-cli`; `-gemini` needs
`opencode`. Copilot, antigravity and grok are used only when asked for. A
beta vendor has a wrapper and an offline test only: no real login has been
checked with it.

To save your choice, write `$CW_HOME/agent-config.json`. `command` is what
you would give `--agent-command`; `model` and `timeoutMs` may be there too:

```json
{"command": "builtin:claude", "timeoutMs": 1200000}
```

| Variable | For | Default |
|---|---|---|
| `CW_GEMINI_MODEL` | `-gemini` | `google/gemini-3.7-flash` |
| `CW_DEEPSEEK_MODEL` | `-deepseek` | `deepseek/deepseek-v4-flash` |
| `CW_MUSE_MODEL` | `-muse` | `muse-spark-1.3-contributor` |
| `CW_OPENCODE_MODEL`, `CW_COPILOT_MODEL`, `CW_GROK_MODEL` | that vendor | the CLI's own |
| `CW_CODEX_REASONING_EFFORT` | `-codex` | `low`, whatever your codex config says |
| `CW_MUSE_REASONING_EFFORT` | `-muse` | `low` |
| `CW_CODEX_SANDBOX` | `-codex` | `read-only`; `workspace-write` and `danger-full-access` let codex change files; any other word fails the worker |
| `CW_LIVE_ROWS` | the live view on a TTY | `4` finished steps on the screen, 1 to 20 |

What the agent may do to your files is not the same for each wrapper. Only
the first two ask for read-only work; with any other, commit first.

| Agent | How the wrapper starts it |
|---|---|
| `-codex` | `--sandbox read-only`, or what `CW_CODEX_SANDBOX` says |
| `builtin:gemini-cli` | `--approval-mode plan` |
| `-claude` | `--allowedTools Read,Grep,Glob`: the tools it may use with no question. A tool your own claude settings allow works too |
| `-opencode`, `-gemini`, `-deepseek` | `--dangerously-skip-permissions`: every tool, no question |
| `-copilot` | `--allow-all-tools`: every tool, no question |
| `-muse` | `--approval-mode never`: no question; muse's own sandbox is the limit |
| `-antigravity`, `-grok` | no such flag: the CLI's own settings decide |

`--agent-model NAME` reaches the CLI of every agent above as that CLI's own
model flag, and wins over the `CW_<VENDOR>_MODEL` variables. Spell the name
as the CLI does; the three that run opencode take `provider/model`. CW does
not check it: a name the CLI refuses fails the worker. In an agent command
of your own it fills `{{model}}`; around a shipped wrapper, write
`{{input}} {{result}} --model {{model}}`. `CW_AGENT_MODEL`, and `model` in
`agent-config.json`, fill `{{model}}` in your own command only: with
`builtin:<name>` they change nothing.

The wrappers live in `scripts/agents/` and are never imported by `src/`.
`builtin:claude` is `scripts/agents/claude-p-agent.js`: it feeds
`input.md` to headless claude, writes `result.md` itself, and passes on the
model and usage. A bare `claude -p {{input}}` does not finish a worker:
headless claude gets the path of the task, not its text, and cannot write
`result.md`.

To add a vendor, add a wrapper script and one line in
`scripts/agents/builtin-templates.json`. That gives
`--agent-command builtin:<name>` with no change to `src/`; a `-<name>` flag
also needs the name in `VENDORS` in `src/cli/parseargv.ts`. Any command
plugs in the same way:

```bash
cw -q "..." --agent-command "node <path>/my-agent.js {{input}} {{result}}"
```

### The agent contract (cw-agent/1)

- **Start.** CW runs the command with no shell, as separate argv words, in
  the target repository. It splits the command at white space, and a quote
  is only a letter: put an argument with a space in a script. In each word
  it replaces `{{input}}` (the worker's `input.md`), `{{result}}` (the
  `result.md` path to write), `{{manifest}}` (the path of `manifest.json`),
  `{{workerDir}}`, `{{model}}`, `{{prompt}}` (the task's text alone;
  `input.md` holds more), `{{phase}}`, `{{taskId}}`, `{{workerId}}` and
  `{{priorResults}}`. Any other `{{name}}` stays as written.
  `{{priorResults}}` is the path of `<workerDir>/prior-results.json`:
  `{"schemaVersion": 1, "taskId", "phase", "priorResults": [...]}`. For
  Verify and Verdict the list has the `taskId`, `phase` and `resultPath` of
  each accepted result from an earlier phase; for Map and Assess it is
  empty. The file is written only when the command names it. Stdin is
  closed.
- **Work.** Write the answer to `{{result}}` and exit 0. CW reads the last
  fenced `cw:result` JSON block (`{"summary": ..., "findings": [...],
  "evidence": [...]}`), or else plain Markdown whose first line is the
  summary.
  An `evidence` entry is text; an object with `file` (or `path`) and
  `line` is read as `file:line`. What its other keys cite is read too, but
  not a `quote`, `code`, `text`, `note` or the like. With no `evidence`, CW takes the locators in the
  text; a bare name such as `README.md` counts only when there is no
  `path:line`, folder path or URL.
- **Report.** The agent may print one JSON line on stdout, in UTF-8, with
  `"model"` (and `"usage"`); the last one counts. Without it the run records
  `unreported`. CW never fills the model in from `--agent-model` and never
  checks the claim.
- **End.** Exit 0 with a `result.md` is done. Any other exit, no exit
  code, or no `result.md` is a failed try. Past the time limit the agent
  is killed and the worker parks at once. The agent is done when its own
  process exits. A process it leaves behind is not waited for and not
  killed: one that was to write `result.md` later comes too late, and a
  draft that stands there at the exit is what CW takes. CW closes
  the agent's stdout and stderr one second after it exits, so a process that
  still prints there may end; send its output to a file.

### Calling CW from an agent

An agent that calls `cw` should: use only commands `cw help` lists; read
`--json` for anything it acts on; check the exit code, not a word in the
output; start processes argv-style; and never hand-edit a generated
vendor plugin file (run `npm run gen:manifests`).

## Removed surfaces

Batch 5 (2026-11-12, on the owner's word: large deletions and breaking
changes are open while CW is on 0.x) cut `src/` from 31,802 lines to under
10,000. Each removed verb now fails closed: `cw: Unknown command: <verb>`,
exit 1.

- **The MCP server**: `scripts/mcp-server.js`, `.mcp.json`, `server.json`,
  the vendor `mcp.json` files, `mcpName`, every `cw_*` MCP tool, and the
  CLI/MCP parity gate.
- **The step verbs**: `plan`, `dispatch`, `result`, `next`, `commit`,
  `quickstart`, `run` and its sub-verbs, `--link`.
- **Other verbs**: `audit-run`, `app`, `list`, `search`, `info`, `init`,
  `status`, `registry`, `queue`, `history`, `sandbox`, `backend`, `worker`,
  `feedback`, `audit`, `metrics`, `operator`, `telemetry`, `migration`,
  `state`, `contract`, `node`, `ledger`, `graph`, `man`, `completion`.
- **Off the receipt path** (2026-11-13, the owner's choice): `doctor`,
  `fix` and `demo tamper`. With no agent, `cw -q` stops `blocked` and its
  hint names the fix.
- **Earlier removals**: the multi-agent family (`multi-agent`,
  `topology`, `blackboard`, `coordinator`, `candidate`, `eval`, `summary`,
  `approve`, `reject`, `comment`, `handoff`, `review`), scheduling
  (`schedule`, `loop`, `routine`, `sched`), the workbench, reclamation
  (`gc`, `orphans`, `clones`), and `cw demo bundle`.
- **Machinery**: worker isolation and sandbox profiles; the container,
  remote and CI execution backends; the HTTP agent endpoint
  (`CW_AGENT_ENDPOINT`); unverified checkpoints, state nodes and node
  snapshots; ErrorFeedback records; observability, perf traces and cost
  accounting; the trust-audit chain (the telemetry ledger is the one chain
  that stays); every workflow app but `architecture-review`.
- **Old-state migration**: runs made before schema 2 are refused (see
  [Old runs are refused](#old-runs-are-refused)).
- **Flags**: `cw -q --check`, `--fast`, `--concurrency`, `--incremental`.
  Each is now refused as an unknown flag.
- **JSON fields**: `trustAuditVerified` in the bundle output.
- **The man pages**: the `docs/*.7.md` pages and `cw man` were merged into
  this one reference.

Files only the removed verbs wrote (`.cw/schedules/`, `.cw/routines/`, the
scheduling policy file under `CW_HOME`) are left on disk and no longer read. Delete
them by hand if you want the space.

### The operator's yes for 0.5.0

The 0.5.0 review asked for the operator's own dated yes to each change by
name. On 2026-11-13 the operator was asked, word for word: "For the v0.5.0
release record (2026-11-13): which of these four breaking changes do you,
the operator, approve shipping in 0.5.0? Your selection is recorded word
for word as your yes. Any change you leave unticked gets restored before
the release." The operator ticked all four:

1. "#903 removals": old `state.json` runs are refused instead of migrated;
   the MCP server, step verbs, bundled apps except architecture-review,
   and `cw -q --check` are removed; `trustAuditVerified` is dropped from
   `--json` bundle output.
2. "#907 hook on": the auto-receipt PreToolUse hook is on by default;
   `CW_AUTO_RECEIPT=off` turns it off.
3. "#928 WSL only": native Windows support is dropped; only WSL is
   supported.
4. "#929 cmds removed": `cw doctor`, `cw fix` and `cw demo tamper` are
   removed and now fail as unknown commands (exit 1).

## Release (operator runbook)

Every `npm run` command here runs in `plugins/cool-workflow/`. There is no
root `package.json`.

The build and release scripts start `npm`, `gh` and `git` the way `cw
check` does: with no shell. Native Windows is not supported; use WSL.

### Two ways out

- A **patch or a minor** ships by itself on green `main`, as agents
  release in magpie (owner, 2026-11-13: "learn from magpie", "同意放宽").
  No one runs a command. The operator only approves the `npm` environment
  run on GitHub. See [Automatic releases](#automatic-releases).
- A **major from 1.0** (`X.0.0`) is the operator's signed cut:
  `npm run release -- X.0.0`. See [The operator's cut](#the-operators-cut).

Publishing is tag-driven. `release.yml` and `npm-publish.yml` fire on a
push of a `v*` tag; the auto-patch job dispatches `npm-publish.yml` on the
tag it makes. No tag, nothing new on npm. There is no changelog file. An
automatic release takes its notes from `gh release create
--generate-notes`; the operator's cut writes its own (the reviewer's
sentence, up to six changes, links). Generated notes start at the release
before by version order, not GitHub's pick. After each release
`scripts/release-notes-check.mjs --tag vX.Y.Z --fix` re-reads them,
regenerates a wrong range, and fails the job if it stays wrong. A manual
run of `release.yml` (workflow_dispatch) does the same for every past
release (`--all --fix`). It leaves notes alone that GitHub did not
generate.

### Hard rules

Do not work around them by hand.

- A major needs a SIGNED verdict. The ed25519 private key stays
  with the operator (`CW_RELEASE_VERDICT_PRIVKEY`, normally
  `$HOME/.cw-keys/verdict-signing.key`). An agent never reads it, and it
  is never committed. The committed public key,
  `.cw-release/verdict-signing.pub`, makes CI reject an unsigned cut.
- The tag commit's first parent must be EXACTLY the reviewed sha (one
  hop). Never retag by hand. Never put a fix on the tag's line with a
  merge commit; cut again.
- Never `git tag` directly. Never bypass `release-flow.mjs`.
- Never write a verdict file yourself. The independent reviewer must run
  able to execute commands; do not trust a read-only or low-effort
  verdict. No script checks this. `release-flow.mjs` sets
  `CW_RELEASE_REVIEW=1` for the reviewer: `builtin:codex` then runs at
  high effort and may write to the workspace, and `builtin:muse` runs at
  medium effort. `builtin:claude` asks for only the `Read`, `Grep` and
  `Glob` tools, so for a review set a command that can run `git`.

### Automatic releases

The `auto-patch` job in `.github/workflows/release.yml`
(`scripts/release-auto-patch.mjs`) starts on `workflow_run` of the `CI`
workflow. It goes on only when that run was a push to `main` in this
repository and succeeded. It works on that run's commit
(`workflow_run.head_sha`), never on whatever `main` is now.

1. **Plan** (`release-auto-patch.mjs plan`). It skips (one log line, exit
   0) when: the repo variable `CW_AUTO_RELEASE` is `off`; the commit's
   subject starts with `chore(release)`; the commit is already in the
   newest release tag's history; or no shipped file changed since that
   tag's parent on `main`. "Shipped" is the `SHIPPED` list in the script:
   `src/`, `dist/`, `apps/`, `skills/`, `agents/`, `commands/`, `hooks/`,
   `manifest/`, the runtime scripts (`scripts/cw.js`, `scripts/agents/`,
   the two scripts `hooks/hooks.json` starts), `package.json`,
   `tsconfig.json` and the vendor plugin manifests; test folders in them do
   not count. A change to tests, docs, CI or release tooling alone does
   not release. It also skips when a commit since that tag needs a
   major. CW follows Semantic Versioning, and the commit messages
   follow [Conventional Commits](https://www.conventionalcommits.org/)
   (a squash merge takes the PR title, so the PR title is the message):

   | Commit since the last tag | Level | Who releases |
   |---|---|---|
   | `fix:`, `perf:`, `docs:`, `chore:`, ... | patch | this job |
   | `feat:` | minor | this job |
   | `type!:` or a `BREAKING CHANGE:` footer, on 0.x | minor | this job |
   | `type!:` or a `BREAKING CHANGE:` footer, from 1.0 | major | the operator: `npm run release -- X+1.0.0` |

   The skip line for a major names the commit and the next cut; automatic
   releases start again after it. The next version is counted from the
   highest `vX.Y.Z` tag: one patch, or the next minor. The job FAILS when
   `package.json` on the commit is ahead of that: an operator major is
   pending; cut it first. When `package.json` already holds the next
   version (a prep PR raised it), the bump commit is empty.
2. **Bump** (`release-auto-patch.mjs bump`): `npm run bump:version --
   X.Y.Z --content` on that commit, `git add -u`, one commit by
   `github-actions[bot]`, and an annotated tag `vX.Y.Z`. The commit is
   detached: it is never pushed to `main`.
3. **Gate**: `release-gate.mjs` on the tag commit (build, full test suite,
   substance, test evidence, branch naming). A red gate leaves no tag.
4. **Verify**: `verify-release-verdict.mjs` on the tag commit, the same
   check `npm-publish.yml` runs.
5. **Push only the tag**, then `gh workflow run npm-publish.yml --ref
   vX.Y.Z` (a tag pushed with `GITHUB_TOKEN` starts no tag-push run; a
   dispatch does) and `gh release create vX.Y.Z --generate-notes
   --verify-tag`.

The publish waits in the protected `npm` environment for the operator's
approval, like every publish.

What the verifier accepts with NO verdict (its "automatic release rule").
Anything else falls back to the signed-verdict check:

- (a) the tag commit's `package.json` version is `X.Y.Z`, a `vX.Y.Z` tag
  points at the commit, and it is the next patch (`X.Y.(Z-1)`) or the next
  minor (`X.(Y-1).*`, with `Z` = 0) after the highest other tag below it;
- (b) the tag commit has one parent, that parent is an ancestor of
  `origin/main`, and the previous tag's parent is an ancestor of it (older
  `main` code cannot ship under a new number);
- (c) the tag commit's tree is byte for byte the bump made again from that
  parent (`verify-bump-reproduction.mjs --no-verdict`);
- (d) the `CI` workflow succeeded on a push to `main` at that parent:
  `GET /repos/{owner}/{repo}/actions/runs?head_sha=<parent>&event=push`,
  asked with `GITHUB_TOKEN` (`actions: read`). No token, an API error or
  an odd answer refuses.

A major never passes this rule: it always needs the signed verdict.

To stop automatic releases, set the repository variable
`CW_AUTO_RELEASE` to `off` (Settings, Secrets and variables, Actions,
Variables). Remove it, or set any other value, to start them again.

**`main` lags behind npm.** The bump commit lives only on the tag. After
an automatic release, `main`'s `package.json`, `src/core/version.ts`, the
vendor manifests and `Formula/cool-workflow.rb` still name the last
version a bump PR put on `main`. `version:sync` only checks that
`main`'s surfaces agree with each other. The next version always
comes from the tags. `npm run release:doctor` with no version uses
`main`'s version; give it the version you mean to cut. A bump PR (subject
`chore(release): ...`) starts no release. When it named a version past the
next automatic one, a later merge makes `auto-patch` fail with "an
operator release is pending" until that version's tag exists. (It skips
instead when no shipped file changed since the last tag, or when it finds
a commit that needs a major.)

### The operator's cut

`X.Y.0` below is the version you cut: `X.0.0` for a major. The same steps
cut any other version by hand.

1. **Agent prep.** Land the version bump as its own PR:
   `npm run bump:version -- X.Y.0 --content`. Before handing over, run
   the cut's own gate and review with a reviewer set (`CW_AGENT_COMMAND`,
   see the table below): `node scripts/release-flow.mjs --check --version
   X.Y.0`. It makes no commit, push or tag. Fix every finding first; a
   fault found in the real cut costs a full cut.
2. **Operator.** Run `npm run release:doctor -- X.Y.0` (seconds, no tests;
   it lists every problem at once with its fix). Then run
   `npm run release -- X.Y.0` in your own terminal
   (`scripts/release-oneclick.mjs`).

`release-oneclick.mjs` does, in order:

- **Stage 0, preflight** (`scripts/release-preflight.mjs`, the same checks
  as the doctor). It stops before anything is done when one fails.
- **Bump PR**, only when the prep PR has not landed (`package.json` is not
  at the version yet): it opens one from `release/vX.Y.0-bump`, sets it to
  merge on green, and waits up to 30 minutes for the merge.
- **Wait for CI**: the required checks on the cut commit, up to 45
  minutes. A red check stops the release here. `--local-tests` skips the
  wait.
- **The cut** (`release-flow.mjs --cut --push`): the gate, the
  independent review, the signed verdict commit, and the tag.
- **Push only the tag** (`refs/tags/vX.Y.Z`). The verdict commit is a
  one-hop leaf on the reviewed commit, reached through the tag alone, so
  branch protection never blocks it.
- **GitHub Release**, made by the same `release-flow.mjs` run.
- **Verdict-record PR** from a `release/vX.Y.0-record` branch. Then it
  goes back to the branch that was checked out and says `back on
  <branch>.` After a fresh cut that is `release/vX.Y.0-cut`, not `main`:
  run `git checkout main` yourself.
- **Wait for `release` and `npm-publish`**, then confirm with `npm view`.
  The `npm-publish` run waits in the `npm` environment until you approve
  it on GitHub; the script prints its address.

A re-run after any failure resumes: a tag that already exists goes straight
to the record PR and the waits. When the tag is only local (its push
failed), the resume pushes it only after it checks that the tag commit
carries `.cw-release/review-<tag~1>.verdict` whose first line is `APPROVED
<tag~1>`, with a `.sig` that `verify-verdict-signature.mjs` accepts against
`origin/main`'s `.cw-release/verdict-signing.pub`. Anything less is refused
and nothing is pushed.

`npm run release` also takes `--local-tests` and `--dry-run` (stage 0
runs, git fetches; no branch, PR, commit, tag or push). More flags of
`release-flow.mjs`: `--dry-run` with `--cut` (the gate and the review run,
then it stops before the bump), `--prev-tag <tag>` (where the review's diff
starts), `--agent-command`, `--agent-model`, and `--allow-stale-head` (cut
a HEAD that is not the `origin/main` tip).

```bash
npm run release -- X.Y.0                    # the operator's cut
npm run release:doctor -- X.Y.0             # fast preflight first
node scripts/release-flow.mjs --check       # gate + review only, no change
node scripts/release-flow.mjs --check --local-tests
node scripts/release-flow.mjs --cut --version X.Y.0 [--push] [--no-release]
node scripts/release-flow.mjs --cut --version X.Y.0 --push --preflight-only
node scripts/release-flow.mjs --release --version X.Y.0 [--soft]   # make the GitHub Release for a pushed tag
```

Both scripts stop with exit 1 at an argument they do not know, so a
mistyped `--dry-run` is not a real cut. `npm run release X.Y.0 --dry-run`
(no `--`) is a dry run too.

### release:doctor

```text
npm run release:doctor [-- X.Y.Z] [--json] [--offline]
```

A fast preflight: a few seconds, no tests, no gate, no reviewer, no model,
and no change but a `git fetch origin main`. It lists ALL problems in one
run, each with the command that fixes it. The version defaults to
`package.json`'s.

| Check | Fails when | Fix it gives |
|---|---|---|
| `version`, `origin`, `fetch` | the version is not `X.Y.Z`; there is no `origin` remote; `git fetch origin main` fails | pass a version; `git remote add origin <url>` |
| `head-current` | after `git fetch origin main`, HEAD is not the `origin/main` tip | `git checkout main && git pull --ff-only origin main` |
| `cut-branch` | a local `release/vX.Y.Z-cut` branch holds old code the tool did not make (a `warn` when the release run will remove it) | `git log origin/main..release/vX.Y.Z-cut`, keep what you need, then `git branch -D release/vX.Y.Z-cut`. The doctor never deletes it. |
| `clean-tree` | `git status --porcelain -uno` is not empty | commit or stash |
| `cw-dir` | (`warn`) a `.cw/` folder is at the repo root | `rm -rf <repo>/.cw` |
| `reviewer` | no reviewer is set (`CW_AGENT_COMMAND`, then `agent-config.json`, then auto-detect), or its first word is not an executable | `export CW_AGENT_COMMAND=...` |
| `signing-key` | `.cw-release/verdict-signing.pub` is committed and `CW_RELEASE_VERDICT_PRIVKEY` is not set, or is not a readable file (the key is never read or printed) | `export CW_RELEASE_VERDICT_PRIVKEY=$HOME/.cw-keys/verdict-signing.key` |
| `git-identity` | `user.email` is not set; a `warn` when it is not a `@users.noreply.github.com` address | `git config user.email "<id>+<login>@users.noreply.github.com"` |
| `gh` | (`warn`) `gh auth status` fails | `gh auth login` |
| `tag-local`, `tag-remote` | (`warn`) `vX.Y.Z` exists; the release run resumes it. `tag-remote` fails when origin cannot be asked | — |
| `tools` | (info) node and npm versions | — |

Diagnostics go to stderr. `--json` prints
`{ ok, mode, version, failures, warnings, checks: [{ id, status, message, fix?, detail? }] }`.
Exit 0 when no check fails, 1 when one does. `--offline` skips the fetch,
the `ls-remote` and the `gh` check.

The cut works on a local branch, `release/vX.Y.Z-cut`. When a cut stops
before its tag is made, the tool switches back and removes that branch. A
fresh cut also removes one an earlier cut left. It removes the branch only
when it can prove the branch holds nothing but its own work: the exact
name, not checked out anywhere, no `vX.Y.Z` tag here or on origin, and no
commit on it but the one verdict commit. Anything it cannot prove keeps
the branch (`classifyCutBranch` in `release-preflight.mjs` decides). The
delete is `git update-ref -d` pinned to the checked sha. It never touches
a tag, a remote branch or `main`.

### The gate and the review

The gate (`scripts/release-gate.mjs`) has five steps: build, tests,
substance (a file changed outside `src/types/` and `dist/` since the last
release), test evidence (a test file changed since then), branch naming (no
`feat/v0.5`-like branch). A clone where no release tag can be seen fails,
unless `CW_FIRST_RELEASE=1` says this is the first one. In a cut, the tests
step is `--tests-from-ci`: it does not run the suite on the operator's
machine. It reads GitHub's check runs for the exact HEAD sha and passes
only when every required check is there, made by GitHub Actions for that
sha, completed, with conclusion `success`. The required checks are `check
(22)` and `check (24)`, named once in `REQUIRED_CHECKS` in
`scripts/release-ci-checks.mjs`. A missing, queued, failed, cancelled,
skipped or timed-out check; a `gh` that is missing, logged out or failing;
an `origin` not on github.com; a reply that is not JSON: each fails the
gate with its fix. Nothing falls back to a local run. On a pass the gate
writes `.cw-release/gate-ci-<sha>.json` (not tracked), and
`release-flow.mjs` puts the run URLs into the reviewer's input.

`--local-tests` (or `CW_RELEASE_LOCAL_TESTS=1`) runs the full `test:gate`
suite on this machine instead, for when CI cannot be reached.
`release-gate.mjs` run by hand with no flag runs the full suite too; the
tag-push gate in `release.yml` does that in CI. `CW_RELEASE_GATE_GH_CMD`
replaces the `gh` binary in tests.

The review is delegated to an agent through `CW_AGENT_COMMAND`; CW starts
it argv-style and pulls in no model SDK. It gets 30 minutes
(`CW_AGENT_TIMEOUT_MS` changes that) and none of the signing keys. The
reviewer does not run the gate again. It judges what the gate cannot
(`agents/release-reviewer.md`). Its final message on stdout is the verdict,
and `release-flow.mjs` saves it as `.cw-release/review-<sha>.verdict`; when
the reviewer or its wrapper wrote that file itself, the file is read
instead. The verdict starts with exactly `APPROVED <sha>`, or `REJECTED`
with `kind: semantic-review` and numbered findings at repo-relative
`file:line` places. Markdown around a rejection (`**REJECTED**`, `###
REJECTED`, `1)` or `- ` lists) is taken off first. On stdout, text before
the verdict is dropped, and a `REJECTED` line wins over an `APPROVED` one.
With no such line, or another sha, the cut stops and no tag is made. A
reviewer that has rejected the same line of commits twice does not review
it a third time: it hands the decision to the operator. When the reviewer
exits non-zero, the flow stops with `reviewer agent exited <code> — no
verdict trusted.` and the last 20 lines it wrote.

After the review, before any bump, the cut checks the tracked tree again.
A change now came from the gate or the reviewer; the cut stops, names the
files, and commits and tags nothing. (The verdict is signed by then; it
stays in `.cw-release/`, not committed.)

Before the review a cut can also try other agents live:
`CW_PREFLIGHT_VENDORS=codex,muse` runs `scripts/vendor-preflight.mjs` on
them, with real model calls. A failure is a warning, never a stop.
`CW_SKIP_VENDOR_PREFLIGHT=1` turns it off.

| Platform | Reviewer config |
|---|---|
| Claude | `CW_AGENT_COMMAND="claude -p --permission-mode acceptEdits {{input}}"` |
| Codex | `CW_AGENT_COMMAND="codex exec {{input}}"` |
| Gemini | `CW_AGENT_COMMAND="gemini -p {{input}}"` |
| OpenCode | `CW_AGENT_COMMAND="opencode run -m <provider/model> {{input}}"` |

`{{input}}` becomes the reviewer prompt's path. A headless reviewer must be
logged in, and must be able to read the repository and run `git` without
asking. It needs no permission to write: the verdict on stdout is enough.

### Changing a default

The reviewer holds POLA: an existing output, file layout, exit code or
flag does not change meaning or bytes. The one exception is a default the
operator chose to change. All three must hold in the release's diff
range: a merged PR's text has the operator's own words and a date for
that change; `docs/reference.md` says what the new default is, changed in
the same range; and the release raises the version (on 0.x a patch raise
is enough; from 1.0, the major). Missing one is a REJECT.

### Verdict signing setup

`grep -q '^APPROVED'` alone cannot tell a real verdict from a hand-written
one. Set up ed25519 signing once (`scripts/verdict-keygen.mjs` makes the
key pair; when either file is there already it writes nothing and exits 1):

```bash
node scripts/verdict-keygen.mjs --out-dir "$HOME/.cw-keys"
REPO_ROOT="$(git rev-parse --show-toplevel)"
cp "$HOME/.cw-keys/verdict-signing.pub" "$REPO_ROOT/.cw-release/verdict-signing.pub"
git -C "$REPO_ROOT" add .cw-release/verdict-signing.pub
git -C "$REPO_ROOT" commit -m "chore: add release-verdict signing public key"
export CW_RELEASE_VERDICT_PRIVKEY="$HOME/.cw-keys/verdict-signing.key"   # keep it off the repo
```

`.cw-release/` is at the repo root, not under `plugins/cool-workflow/`.
With `CW_RELEASE_VERDICT_PRIVKEY` set, `release-flow.mjs` signs every
approval, `--check` included (a `.sig` file next to the `.verdict`). Once
`verdict-signing.pub` is committed, a cut without its private key stops in
the preflight, and
`release.yml`, `npm-publish.yml` and the local hook
`scripts/block-unapproved-tag.mjs` (it refuses an unsigned tag) all
require a valid signature on top of the `APPROVED` line.

The hook comes with the plugin but acts only in cool-workflow's own
repository (the root `.claude-plugin/marketplace.json` is named
`cool-workflow`); it leaves tags in any other repository alone.

### Where CI takes the verdict verifier from

`release.yml` and `npm-publish.yml` check a tag's verdict with
`scripts/verify-release-verdict.mjs` and its helpers
(`verify-verdict-signature.mjs`, `verify-bump-reproduction.mjs`,
`fake-date-for-reproduction.mjs`). CI never runs the tag's own copy: a tag
whose verifier is `process.exit(0)` would pass. For the same reason the
local tag hook starts the verifier beside itself, never the one in the
repository it looks at, and lets its git calls fetch nothing. In CI, a step named "Take the
release verifier from origin/main, not from the tag" copies each file with
`git show origin/main:plugins/cool-workflow/scripts/<file>` into
`$RUNNER_TEMP/cw-release-verifier/` and runs it there, against the tag
checkout. If `origin/main` cannot be fetched or lacks a file, the step
fails and nothing is published. The public key also comes from
`origin/main`. This holds while `main` stays protected. The `auto-patch`
job runs the copy in its own checkout (a `main` commit and its bump) before
it pushes the tag; `npm-publish.yml` then checks that tag as above.

### npm publishing trust

`npm-publish` uses npm Trusted Publishing: GitHub gives the job a short
OIDC token, npm checks the repo and workflow, and adds provenance. There
is no long-lived `NPM_TOKEN`. The workflow starts on the `v*` tag push, so
the provenance names the tag commit.

On a tag push the workflow file comes from the tag, so two settings
outside the repo hold the line:

- GitHub: Settings, Environments, `npm`. Deployment tags: only `v*`.
  Required reviewer: the operator.
- npm: the package's Trusted Publisher. Workflow `npm-publish.yml`,
  environment `npm`.

The job also refuses any ref that is not a `v*` tag, runs
`scripts/release-gate.mjs` again, checks the tag against the package
version, and checks the verdict with the verifier from `origin/main`.

### CI release rehearsal

The `release-rehearsal` job in `.github/workflows/ci.yml` runs the release
flow on every PR or push that changes release tooling, so a break shows in
CI and not in a real cut. It runs on Node 24, with its bundled npm and
with the newest npm:

```bash
npm run build
npm run version:sync
CW_AGENT_COMMAND="node plugins/cool-workflow/test/fixtures/release-rehearsal-reviewer.mjs {{input}}" \
  node scripts/release-flow.mjs --check --local-tests
```

The reviewer is a stub that prints `APPROVED <HEAD>`. The job has no
signing key and makes no tag, push or publish. It is not a required check.

### Before a cut, and while you change CW

```bash
npm run check               # tsc and the src/ size limit (5,000 lines)
npm run build
node test/<nearest>-smoke.mjs
npm run test:unit
npm test                    # a fast sample (npm run test:gate runs all smokes)
npm run gen:manifests -- --check
npm run release:check       # the dry-run gate, with a sample of the smokes
```

`npm run release:check` does no harm: no tag, push or publish. It runs
docs presence, `dist:check`, `purity:check`, `lang:check`, `check`,
`test:ci`, `test:unit`, `gen:manifests -- --check`, `version:sync` and
`readme:check`. `--skip-tests` skips the two test steps.
`release-gate.mjs` does not run `readme:check`.

- `npm run fails-before:check [-- --base origin/main --json]`: when
  `src/` changed, the diff must add or change a test, and at least one
  changed test must fail against the base's committed `dist/` in a temp
  worktree. CI runs it on every PR (`fails-before` job, not required).
- `npm run readme:check`: the npm README (`plugins/cool-workflow/README.md`)
  is made from the root `README.md` by `scripts/sync-readme.mjs`. Edit the
  root one, then run `npm run sync:readme`.
- `npm run test:ci -- --json-summary "$TMPDIR/cw-test-summary.json"`
  writes a timing report; its `slowest` list helps pick a speed fix.

### Version surfaces

`npm run bump:version -- X.Y.Z` rewrites every structured version surface
from `package.json`: `package.json`, `src/core/version.ts`,
`manifest/plugin.manifest.json` (then `gen:manifests` carries it to the
vendor manifests), each `apps/*/app.json` (top-level `version` only; not
an app marked as an example), and `Formula/cool-workflow.rb` (`tag:`). It
changes those fields only, so older version numbers elsewhere stay. It then
rebuilds `dist/`, moves `package.json` last and checks this page's footer
line. A bump that stopped half-way is finished by running it again, or put
to another version (the old one too) by a bump to that one. It does not
check the new versions: commit, then run `version:sync`.

`npm run version:sync` (`scripts/version-sync-check.mjs`) checks those
surfaces agree, reading them from `git show HEAD:<path>`, not the working
tree. It also checks that this page ends with the release's footer line.
That line is `X.Y.0` for a minor or major, and the same `X.Y.0` line for a
patch, so a patch adds no line. `bump:version` fails when the line is
missing; `--content` appends it.

One trap: a stale `dist/core/version.js` after a bump is the tsc cache:
`rm -f .cache/tsconfig.tsbuildinfo && npm run build`. A second run at the
same version changes no version field but still checks the footer line; with
`--content` it adds a missing one, committed bump or not.

### Wiki publish

After a release, the operator copies the wiki pages into a checkout
of the GitHub wiki:

```bash
git clone https://github.com/<owner>/<repo>.wiki.git <wiki checkout>
node plugins/cool-workflow/scripts/wiki-sync.mjs --to <wiki checkout>
```

`scripts/wiki-sync.mjs` copies every `project/docs/wiki/*.md` page, and
writes a short pointer page for each entry of
`project/docs/wiki/redirects.json`
(`{ "<Old-Page>": { "to": "<Page>", "why": "<one sentence>" } }`). It
prints one line per file it changed, never runs git, and leaves other
pages alone. With no `--to` it prints usage and exits 2. It writes nothing
and exits 1 when the folder is missing, `redirects.json` is not valid, a
redirect points at a page not in the copy, or a redirect has the name of a
page in the copy. The operator reviews `git status` in the checkout,
commits and pushes. A wiki page that is no longer true becomes a redirect,
not a deleted page.

### Merging PRs

Merge the oldest ready PR first; check the next one again after each
merge. Rebase on `main`, never merge `main` in. CI is the source of truth:
read the failed step, fix only that, push again.

## Version footer

`npm run version:sync` needs the current minor's line below, on its own
line. `npm run bump:version -- X.Y.0 --content` appends the next one.

0.4.0

0.5.0

0.6.0
