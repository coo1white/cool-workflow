# Security

Cool Workflow coordinates agent work and records workflow state. It does not
grant permissions beyond the normal approval, sandbox, and package controls
in the user's environment.

## Security Model

CW is a small control plane. It keeps commands, run state, evidence, and checks
in order. It is not an OS sandbox, an auth server, a model SDK, or a secret
store. The execution host has to put OS, process, network, and user approval
controls round CW.

### What Needs Protection

- `.cw/` run state, reports, evidence, and `cw check` receipts
- agent input and result files
- trust keys and release signing keys
- the release gate, reviewer verdict, Git tag, and npm package
- the operator's files and process environment

### Input Which Is Not Trusted

- CLI arguments
- report bundles
- the files of the project under review
- agent, worker, and operator text kept in run state
- files under a run directory which may have been changed after they were made

### Trust Boundaries

- `core` makes decisions. `shell` does file and process work. `wiring` joins
  CLI names to those mechanisms.
- A report bundle is checked before anything in it is trusted: file hashes, the
  telemetry chain, and, where results are signed, the signatures and that the
  report holds each signed result (`cw report verify-bundle`).
- An agent process is outside the CW kernel. The host gives it sandbox and
  approval controls. CW hands it `PATH`, `HOME`, `USER`, `TERM`,
  `NO_COLOR`, four XDG folder names, the proxy and CA settings,
  and every variable whose name starts with `CW_` (but not CW's own signing
  keys) or a provider's prefix.
  `AWS_`, `AZURE_` and `GOOGLE_` are among those, so cloud keys such as
  `AWS_SECRET_ACCESS_KEY` reach the agent: unset what it should not have.
  CW checks the result path, and gates what the agent gives back on evidence.
- The release reviewer is separate from the release gate. The signing key stays
  with the operator and is not part of agent work.

### Work With More Power

These actions may write files, start a process, use a network, or make a
release. The host approval and sandbox settings are the first
control. CW then applies its own path, input, state, evidence, and release
checks. A failure has to stop before the protected change, or leave no success
record.

### What CW Does Not Promise

- CW gives no OS isolation; that is the host's job.
- A hash proves that bytes did not change; it does not prove that the first
  writer told the truth.
- Text from an agent or an outside file may contain bad instructions. Treat it
  as data and keep approval controls on actions with side effects.

## Reporting Issues

Cool Workflow is no longer maintained. Version 0.6.0 is the last release, and no
security fixes come after it.

Until the repository is archived, you can open a GitHub security advisory for
vulnerabilities that could expose secrets, execute unintended commands, corrupt
workflow state, or bypass evidence gates.

## Safety Notes

- CW writes a worker's `input.md` just before it starts the agent. Read it
  under `.cw/runs/<run-id>/workers/` to see what the agent was given.
- Do not place secrets in workflow prompts, state files, result Markdown, or
  `.cw/` run directories.
- CW runs only the workflow app in its own package. A changed copy of `apps/`
  is code: read it before you run it.
- Keep approvals and sandbox settings aligned with the repository you are
  working in.
- Use `cw report bundle` and `cw report verify-bundle` to move a run's report
  and check it on another machine.
