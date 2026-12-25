#!/usr/bin/env node
// pipeline-cli-bad-agent-config — an agent setting CW refuses leaves no run
// behind.
//
// The fault this guards: `cw -q` planned and saved the run first and read the
// agent setting after. A mistyped builtin:<name> or time limit exited 1, but
// an empty run was already in .cw/runs; `cw report`, which shows the latest
// run, then showed that one in place of the last real answer.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { cw } from "../../helpers/cw.mjs";
import { writeStubAgent } from "../../helpers/stub-agent.mjs";
import { tmpDir, tmpWorkspace } from "../../helpers/workspace.mjs";

const tmp = tmpDir("cw-bad-config-");
const repo = tmpWorkspace("cw-bad-config-repo-");
spawnSync("git", ["init", "-q"], { cwd: repo });
const env = { ...process.env, CW_HOME: path.join(tmp, "home"), CW_NO_AUTO_AGENT: "1", CW_NO_OPEN: "1" };
for (const key of ["CW_AGENT_COMMAND", "CW_AGENT_TIMEOUT_MS", "CW_AGENT_STREAM"]) delete env[key];

const good = cw(["-q", "q?", "--json", "--agent-command", `node ${writeStubAgent(path.join(tmp, "stub.cjs"))} {{result}}`], { cwd: repo, env });
assert.equal(good.status, 0, good.stderr);
const { runId } = JSON.parse(good.stdout);

for (const [args, says] of [
  [["--agent-command", "builtin:nope"], /^cw: Unknown builtin agent template "nope"/],
  [["-claude", "--agent-timeout-ms", "30m"], /^cw: Invalid --agent-timeout-ms/],
]) {
  const bad = cw(["-q", "q?", "--json", ...args], { cwd: repo, env });
  assert.equal(bad.status, 1, bad.stdout);
  assert.match(bad.stderr, says);
  assert.deepEqual(fs.readdirSync(path.join(repo, ".cw", "runs")), [runId], `${args.join(" ")}: no run was made`);
}
assert.match(cw(["report", "--show"], { cwd: repo, env }).stdout, new RegExp(`Run: ${runId}`), "cw report still shows the last real run");

console.log("pipeline-cli-bad-agent-config: ok");
