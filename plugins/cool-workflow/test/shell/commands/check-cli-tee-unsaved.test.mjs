#!/usr/bin/env node
// check-cli-tee-unsaved — `cw check --tee` ends as the command ended, also
// when the receipt cannot be saved (a read-only project, a full disk).
//
// The fault this guards: the save failed after the command had run, cw threw,
// and passing tests came back as exit 1. With the Claude Code hook, which
// puts `cw check --tee --` in front of a test run, the agent then read a
// green run as a failed one. Here `.cw` is a plain file, so no receipt can be
// kept (a chmod would not stop a test that runs as root).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cw } from "../../helpers/cw.mjs";
import { tmpWorkspace } from "../../helpers/workspace.mjs";

const repo = tmpWorkspace("cw-tee-unsaved-");
fs.writeFileSync(path.join(repo, ".cw"), "");
const command = (code) => ["--", process.execPath, "-e", `console.log("ran"); process.exit(${code})`];

for (const code of [0, 7]) {
  const r = cw(["check", "--tee", ...command(code)], { cwd: repo });
  assert.equal(r.status, code, `the command's own exit code comes back (stderr: ${r.stderr})`);
  assert.equal(r.stdout, "ran\n");
  assert.match(r.stderr, /^cw: no receipt was kept: \S.*\n$/, "one line says there is no receipt, and why");
}

// Without --tee the receipt is the whole point: still an error.
const plain = cw(["check", ...command(0)], { cwd: repo });
assert.equal(plain.status, 1);
assert.equal(plain.stdout, "");

console.log("check-cli-tee-unsaved: ok");
