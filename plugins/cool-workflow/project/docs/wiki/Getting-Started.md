# Getting Started

From install to a report you can hand on, in five steps.

You need Node.js 22.13 or newer (`node -v`), a git project, and one agent CLI
that is already logged in: `claude`, `codex`, `gemini`, or another from the
[agent table](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md#agents-and-wrappers).
CW runs on Linux and macOS; on Windows, use WSL.

## 1 · Install

```bash
npm install -g cool-workflow
cw version
```

`cw version` prints the version when the install worked. For Homebrew, see the
[README](https://github.com/coo1white/cool-workflow#install); for trouble, see
[Install trouble](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md#install-trouble).

## 2 · Ask a question

Inside your project:

```bash
cw -q "How does auth work end-to-end here?" -claude
```

`-claude` names the agent. Leave it off and CW takes the first agent it finds on
your `PATH`. CW gives the question to 14 workers in four phases (Map, Assess,
Verify, Verdict), so this takes minutes and spends your agent's tokens. At the
end you see:

```text
✓ Report: <project>/.cw/runs/<run-id>/report.md
  ✓ Status: complete — 14/14 workers
  ✓ Report opened. Again later: cw report --open
  Try: cw report --show
```

If the status is `blocked` or `parked`,
the [User Guide](User-Guide.md) says what to do.

## 3 · Read the report

```bash
cw report --show      # in the terminal
cw report --open      # in the browser
```

Both take the last run in this folder; add a run id for another one. The
answer comes first, with the lines it rests on. From a run on a small sample
project, with a stub agent:

```text
## Answer

done() sets item.done and returns the item

Evidence:

- src/todo.js:2
```

## 4 · Keep proof that a check passed

```bash
cw check -- npm test
```

```text
✓ passed: npm test (exit 0 at 9c49257) — receipt rc-349a3760eea9e08a. Cite it as receipt:rc-349a3760eea9e08a. Next: cw check show rc-349a3760eea9e08a
```

This needs no agent. CW runs your command and keeps a receipt: the commit, the
exit code, and digests of the output. A receipt stops counting when the code
changes; `cw check list` shows which ones still do.

## 5 · Hand the run to someone else

```bash
cw report bundle <run-id>
cw report verify-bundle <run-id>.cwrun.json
```

The first command seals the run into one file. The second checks it, offline,
on any machine with CW:

```text
  ✓ archive intact — file digests match, no tamper
  ✓ telemetry hash chain verifies
  ✓ report.md matches every signed result
  trust: unsigned — no public key available — signatures not checked

✓ bundle verifies
```

`trust: unsigned` means the file agrees with itself, but nothing says who made
it: a person who changes the report and works out every digest again gets the
same green lines. `--require-signatures` refuses such a bundle. See the
[trust model](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md#trust-model).

Know what you send: a bundle holds the whole run, not only the report. Your
question, each worker's input and result, the last output of each cited check,
and full paths from your machine are in it, and anyone who has the file can
read them.

---

**Next:** the [User Guide](User-Guide.md) for what a run tells you, or
[Commands](Commands-or-API.md) for the whole list.
