# Conformance suite

This suite is the spec in test form: black-box checks of what `cw` does.
It was written against the first build (0.1.x) to judge the rebuild, which
passed it and became the product on 2026-07-05. Today it judges the one build in
`plugins/cool-workflow/`, in CI on every PR.

## Rules for every case

1. Black box only. A case talks to the CLI through `lib.run(...)` and
   reads the files the CLI writes. It must NEVER read the source of any
   build, and never test inner structure.
2. The shipped build is the source of truth. A new case must pass
   against the build on `main`, or come in the PR that changes that
   behavior and says so.
3. One case file = one behavior area. Name: `<area>-<what>.case.mjs`.
4. No network. No model calls. Where an agent is needed, use a fake
   agent script written into the case's own work dir, wired up with
   `CW_AGENT_COMMAND`.
5. Cases run in their own child process with a private work dir, HOME,
   CW_HOME and TMPDIR. Never write outside them.

## Run it

From this folder, after `npm run build` in `plugins/cool-workflow/`:

```bash
node run.mjs --bin ../../plugins/cool-workflow/dist/cli.js                    # must be 100%
node run.mjs --bin ../../plugins/cool-workflow/dist/cli.js --filter pipeline  # one area
```

## Why `run.mjs` looks like `test/run-all.mjs`

`run.mjs`'s discover-and-run shape is copied from the plugin's own
`test/*-smoke.mjs` runner, `plugins/cool-workflow/test/run-all.mjs`, on
purpose (see that file's own header note). This is by design, not an
accident to clean up: this suite is the net that judges every change to
the runtime, so it must never share code with the thing it judges. A bug
in a shared runner could weaken the net at the exact time it needs to
hold. Keep the copy; do not replace it with an `import`/`require` of
`test/run-all.mjs`.
