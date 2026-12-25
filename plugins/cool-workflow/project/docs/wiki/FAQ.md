# FAQ

## Does CW run the model?

No. It starts the agent you already have, as its own process, and checks what
that agent writes. CW has no model inside it, holds no API key and calls no model
API. The [Mental Model](Mental-Model.md) says why.

## Does CW upload my code?

CW does not. Your agent sends what it reads to its own vendor, as it does when
you use it alone.

## Can I try it with no agent?

`cw check -- npm test` needs none: it runs the command and keeps a receipt.
`cw -q` needs an agent. With none, the run stops `blocked`, exits 2, and says how
to set one. It never acts as if the work was done.

## How do I know my agent works with CW?

Ask a question. If the agent is not there or not logged in, the run stops
`parked`, and `Why:` gives the reason. Fix it, and the
[User Guide](User-Guide.md) says how to go on.

## Can the agent change my files?

CW is not a sandbox and does not stop it. The wrappers do what each agent allows:
`-codex` starts Codex in its read-only sandbox. `-claude` lets Claude use only its
reading tools without asking, but a tool your own Claude settings allow works too.
`-gemini`, `-opencode`, `-deepseek` and `-copilot` start an agent that may use all
its tools without asking, and `-muse` one that never asks. For those, work on a
clean commit, or in a container. With any other agent, its own settings decide.

## My agent is behind a proxy. What do I set?

`HTTPS_PROXY`, and `NODE_EXTRA_CA_CERTS` if your company has its own CA, as you
would for the agent alone. CW passes them on. See [Operations](Operations.md).

## Where is my report?

In the project you asked about: `.cw/runs/<run-id>/report.md`, and `report.html`
next to it. `cw report --show` prints the last run's.

## What do the signatures prove?

By default there are none. With signing on, they prove who signed a finding and
that it was not changed after that, never that it is true. See
[Trust And Audit](Trust-And-Audit.md).

## How do I use CW in a script?

Pipe `cw -q`, or add `--json`, and check the exit code. See
[In a script](Commands-or-API.md#in-a-script).

## Can I move a run to another machine?

You can send its report, as a bundle. You cannot go on with the run there. See
[Recovery And Restore](Recovery-And-Restore.md).

## A page told me to type a command that CW does not know

It is about an older CW. [Old commands](Commands-or-API.md#old-commands) says
what to type now, and
[Removed surfaces](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md#removed-surfaces)
has the whole list.

## What is the license?

BSD-2-Clause.
