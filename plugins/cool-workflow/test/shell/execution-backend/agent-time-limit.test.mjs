#!/usr/bin/env node
// agent-time-limit — a time limit CW cannot use is never turned into another
// one in silence.
//
// The faults this guards:
// 1. A limit above 2^31-1 ms overflowed Node's timer to 1 ms: the agent was
//    killed at once with "timed out after 2147483648ms". CW_DRIVE_TICK_MS
//    did the same and printed a still-working line every millisecond.
// 2. "30m" or -5 was read as the 10 minute default, and --agent-timeout-ms
//    with no value as 1 ms.

import assert from "node:assert/strict";
import path from "node:path";
import { resolveAgentConfig } from "../../../dist/shell/agent-config.js";
import { runAgent } from "../../../dist/shell/execution-backend/agent.js";
import { cw } from "../../helpers/cw.mjs";
import { writeStubAgent } from "../../helpers/stub-agent.mjs";
import { tmpWorkspace } from "../../helpers/workspace.mjs";

const work = tmpWorkspace("cw-agent-time-limit-");
const baseEnv = { CW_HOME: path.join(work, "home"), CW_NO_AUTO_AGENT: "1", PATH: "" };

// 1. A long limit does not kill a quick agent.
const job = { runId: "r", taskId: "t", phase: "p", workerId: "w", workerDir: work, inputPath: "in.md", resultPath: path.join(work, "result.md"), prompt: "", cwd: work, priorResults: [], streamStderr: false };
for (const timeoutMs of [2 ** 31 - 1, 2 ** 31, 1e15, Infinity]) {
  const outcome = await runAgent({ command: process.execPath, args: ["-e", "setTimeout(() => {}, 300)"], timeoutMs, source: "flag" }, job);
  assert.equal(outcome.reason, undefined, `a limit of ${timeoutMs} ms does not kill the agent at once`);
}

// 2. Text that is no time limit is refused by name, from the flag and the env.
for (const bad of ["30m", "abc", "-5"]) {
  assert.throws(() => resolveAgentConfig({ "agent-timeout-ms": bad }, baseEnv), /^Error: Invalid --agent-timeout-ms: expected a number of milliseconds$/, `flag ${bad}`);
  assert.throws(() => resolveAgentConfig({}, { ...baseEnv, CW_AGENT_TIMEOUT_MS: bad }), /^Error: Invalid CW_AGENT_TIMEOUT_MS: expected a number of milliseconds$/, `env ${bad}`);
}
assert.throws(() => resolveAgentConfig({ "agent-timeout-ms": true }, baseEnv), /Invalid --agent-timeout-ms/, "the flag with no value");
assert.equal(resolveAgentConfig({ "agent-timeout-ms": "5000" }, { ...baseEnv, CW_AGENT_TIMEOUT_MS: "30m" }).timeoutMs, 5000, "a value the flag replaces is not looked at");

// What worked before is the same: numbers, blank and unset env, 0.
assert.equal(resolveAgentConfig({ "agent-timeout-ms": "5000" }, baseEnv).timeoutMs, 5000);
assert.equal(resolveAgentConfig({}, { ...baseEnv, CW_AGENT_TIMEOUT_MS: " 7000 " }).timeoutMs, 7000);
assert.equal(resolveAgentConfig({}, { ...baseEnv, CW_AGENT_TIMEOUT_MS: "" }).timeoutMs, undefined);
assert.equal(resolveAgentConfig({}, baseEnv).timeoutMs, undefined);
assert.equal(resolveAgentConfig({ agentTimeoutMs: 0 }, baseEnv).timeoutMs, 0, "0 is still the default limit");

// 3. A long tick prints no line before its time, in a real run.
const stub = writeStubAgent(path.join(work, "stub.cjs"));
const env = { ...process.env, ...baseEnv, PATH: process.env.PATH, CW_NO_OPEN: "1", CW_DRIVE_PROGRESS: "1", CW_DRIVE_TICK_MS: String(2 ** 31) };
for (const key of ["CW_AGENT_COMMAND", "CW_AGENT_TIMEOUT_MS", "CW_AGENT_STREAM"]) delete env[key];
const run = cw(["-q", "q?", "--repo", work, "--json", "--agent-command", `node ${stub} {{result}}`], { cwd: work, env });
assert.equal(run.status, 0, run.stderr);
assert.match(run.stderr, /^\[drive\] /m, "progress is on");
assert.ok(!run.stderr.includes("still working"), "no still-working line in a quick run");

console.log("agent-time-limit: ok");
