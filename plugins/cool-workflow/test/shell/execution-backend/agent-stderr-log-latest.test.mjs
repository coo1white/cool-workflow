#!/usr/bin/env node
// agent-stderr-log-latest — logs/agent-stderr.log holds what the agent said
// on its last try, not on its first.
//
// The fault this guards: CW keeps a failed agent's stderr only when there is
// no log yet (a log the wrapper wrote itself wins), and nothing took the log
// of an earlier try away. After "not logged in" was put right and the run was
// resumed, a worker that failed for a new reason still showed `Why: not
// logged in`, the reason the user had just fixed.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { cw } from "../../helpers/cw.mjs";
import { tmpDir, tmpWorkspace } from "../../helpers/workspace.mjs";

const tmp = tmpDir("cw-stderr-latest-");
const repo = tmpWorkspace("cw-stderr-latest-repo-");
spawnSync("git", ["init", "-q"], { cwd: repo });
const says = path.join(tmp, "says");
const agent = path.join(tmp, "agent.cjs");
fs.writeFileSync(agent, `process.stderr.write(require("node:fs").readFileSync(${JSON.stringify(says)}, "utf8")); process.exitCode = 1;`);
const env = { ...process.env, CW_HOME: path.join(tmp, "home"), CW_NO_AUTO_AGENT: "1", CW_NO_OPEN: "1", CW_AGENT_COMMAND: `node ${agent}` };
for (const key of ["CW_AGENT_STREAM", "CW_AGENT_TIMEOUT_MS", "CW_DRIVE_PROGRESS"]) delete env[key];

/** Run or resume with the agent saying `text`; the hint, and every kept log. */
function failWith(text, args) {
  fs.writeFileSync(says, text);
  const run = cw([...args, "--json"], { cwd: repo, env });
  assert.equal(run.status, 2, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.status, "parked");
  const workers = path.join(path.dirname(result.statePath), "workers");
  const logs = fs.readdirSync(workers).map((name) => path.join(workers, name, "logs", "agent-stderr.log")).filter((file) => fs.existsSync(file));
  return { runId: result.runId, hint: result.hint, logs: [...new Set(logs.map((file) => fs.readFileSync(file, "utf8")))] };
}

const first = failWith("not logged in\n", ["-q", "q?"]);
assert.deepEqual(first.logs, ["not logged in\n"]);
const resume = ["--resume", "--run", first.runId];
assert.deepEqual(failWith("disk is full\n", resume).logs, ["disk is full\n"], "the log is the last try's");
const silent = failWith("", resume);
assert.deepEqual(silent.logs, [], "a silent failure keeps no old log");
assert.ok(!silent.hint.includes("agent-stderr.log"), "and the hint names none");

// An agent that made a plain file called logs: no log can be kept or taken
// away, and the run still parks with its reason.
fs.writeFileSync(agent, `require("node:fs").writeFileSync(process.argv[2] + "/logs", ""); process.exitCode = 1;`);
assert.deepEqual(failWith("", ["-q", "q?", "--agent-command", `node ${agent} {{workerDir}}`]).logs, [], "a file called logs does not break the run");

console.log("agent-stderr-log-latest: ok");
