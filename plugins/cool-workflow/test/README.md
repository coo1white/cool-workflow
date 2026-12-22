# Smoke Tests

Smokes are self-contained files at the top of `test/`; the unit tests have
their own part below. The runner (`run-all.mjs`) auto-discovers every `*-smoke.mjs` file — add a new file and it's
picked up on the next run. No test framework, no new dependency.

## Writing a Smoke

Use the template below. Every smoke must be a standalone Node script that:

- Exits 0 on success and prints an `ok` line last (e.g. `your-name-smoke: ok`);
  the runner reads the exit code only
- Uses only `node:assert/strict` for assertions
- Runs in its own sandbox (the runner sets `CW_HOME`/`HOME`/`TMPDIR`)
- Is fully hermetic — no network, no live agent binary, no shared state

```javascript
#!/usr/bin/env node
// <name>-smoke — <one-line description>.

import assert from "node:assert/strict";
import { cw } from "./helpers/cw.mjs";
import { tmpDir } from "./helpers/workspace.mjs";

const tmp = tmpDir("cw-<name>-"); // taken away at exit

// Setup, execute, assert.
const help = cw(["help"], { cwd: tmp });
assert.equal(help.status, 0, help.stderr);

process.stdout.write("<name>-smoke: ok\n");
```

## Conventions

| Rule | Detail |
|------|--------|
| File naming | `*-smoke.mjs` — required for discovery |
| Form | ES module (`.mjs`): `import`, `import.meta.dirname` |
| Imports | `import { x } from "../dist/<module>.js"` for in-process; `spawnSync` for CLI |
| Tmpdir pattern | `tmpDir("cw-<unique>-")` from `helpers/workspace.mjs` |
| Async pattern | top-level `await`, or `(async () => { ... })().catch(...)` |
| Assertions | `node:assert/strict` only |
| Cleanup | None for a `tmpDir` folder: it is taken away at exit |

## Unit Tests

Unit tests (`*.test.mjs`) test one module each. They sit in folders that mirror
`src/`: a test of `src/core/util/cli-args.ts` is
`test/core/util/cli-args-findprogram.test.mjs`. The file name drops the folder name,
so it starts with the module or the thing under test. `run-unit.mjs`
(`npm run test:unit`) finds every `*.test.mjs` under `test/` and skips
`fixtures/`.

Smokes are black-box runs and stay flat at the top of `test/`. The runner reads
only `test/*-smoke.mjs`, so a smoke in a sub folder would never run.
`test-layout-smoke.mjs` fails closed on that, on a unit test left at the top of
`test/`, on a test with the old `.js` name, and on a folder with no matching
`src/` folder.

## Shared Helpers

`test/helpers/` holds the shared test set-up, so a test imports it in place of
a local copy (`import { cw } from "./helpers/cw.mjs"`). No dependency; each
file names its users in its header.

| File | Gives |
|------|-------|
| `workspace.mjs` | `tmpDir(prefix)`, `tmpWorkspace(prefix)` (with `README.md`); realpath'd, taken away at exit |
| `cw.mjs` | `cw(args, { cwd, env, timeout })`: `node dist/cli.js`, no shell, killed after 120 s |
| `program.mjs` | `writeProgram(dir, name, source)`: a fake program for `PATH` (a vendor CLI, `gh`) |
| `stub-agent.mjs` | `writeStubAgent(file, { summary, model, usage, countFile })` |
| `env.mjs` | `clearAgentEnv({ also, noAutoAgent })` |
| `pty.mjs` | `onTerminal(line, { cwd, env })`: a shell line on a pseudo terminal; `hasTerminal`, `quote(word)` |
| `run-bundle.mjs` | `signedRun(dir, { id, tasks })`, `forge(from, to, edit, { reseal })`: a signed run folder and forged bundles of it |

`helpers/helpers.test.mjs` tests them. The folder mirrors no `src/` folder and
holds no `*-smoke.mjs`; `test-layout-smoke.mjs` keeps it so.

## Skipping a Smoke

Add `// CW_SKIP: <reason>` in the first 10 lines. The runner skips it and prints
the reason. Use this to temporarily disable a known-broken smoke — never delete.

```javascript
// CW_SKIP: waiting on fix for #issue
```

## Running

```bash
npm test                     # a quick sample: the 35 fastest smokes
npm run test:fast            # build, then every smoke
npm run test:gate            # every smoke, no build (the release gate's suite)
npm run test:unit            # the unit tests
node test/run-all.mjs --filter "report"   # only matching smokes
CW_TEST_BAIL=1 npm test      # stop after first failure
CW_TEST_RETRY=2 npm test     # retry failures up to 2 times
CW_TEST_TIMEOUT_MS=30000 npm test   # custom per-test timeout
CW_TEST_CONCURRENCY=1 npm run test:gate   # one at a time, as the release gate does
```

Smokes run in parallel, as many as the machine has cores for (16 at most).
