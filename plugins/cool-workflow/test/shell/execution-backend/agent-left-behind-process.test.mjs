#!/usr/bin/env node
// agent-left-behind-process — a process the agent leaves behind cannot hold
// the drive.
//
// The fault this guards: runAgent settled only on the child's "close" event,
// which waits until every holder of the agent's stdout has let go. An agent
// that left a background process (a dev server, `sleep 600 &`) kept cw
// waiting for as long as that process lived, past the agent's own time limit:
// the SIGKILL went to an agent that was already gone.
//
// 1. An agent that exits 0 and leaves a process on its pipes is a good hop,
//    with all it printed kept, long before the time limit.
// 2. An agent past its time limit is timed out, with the pipes still held, and
//    what it wrote to stderr before the kill is kept.
// 3. The exit code of a failed agent is kept, with the pipes still held.
// 4. A big report is read whole when nothing is left behind.
// 5. What a left-behind process writes in the second after the exit is read,
//    also when cw itself was busy or asleep for all of that second.
// Each hop runs in a child node process, so a pipe left open in the cw
// process (it could not exit) fails here too. Each left-behind process is
// killed by its pid.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { tmpWorkspace } from "../../helpers/workspace.mjs";

const work = tmpWorkspace("cw-agent-left-behind-");
const agentUrl = pathToFileURL(path.resolve(import.meta.dirname, "../../../dist/shell/execution-backend/agent.js")).href;
const pidFile = path.join(work, "left.pid");

// argv: result path, mode. "left" lives for 60 s on the agent's own pipes.
const agent = path.join(work, "agent.cjs");
fs.writeFileSync(
  agent,
  [
    'const fs = require("node:fs");',
    'const { spawn } = require("node:child_process");',
    "const [, , resultPath, mode] = process.argv;",
    'if (mode === "big") { process.stdout.write("x".repeat(3000000) + "\\n{\\"model\\":\\"stub\\"}"); return; }',
    'if (mode === "late") { spawn("sh", ["-c", "sleep 0.3; printf late"], { stdio: ["ignore", "inherit", "ignore"], detached: true }).unref(); return; }',
    'const left = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: ["ignore", "inherit", "inherit"], detached: true });',
    `fs.writeFileSync(${JSON.stringify(pidFile)}, String(left.pid));`,
    "left.unref();",
    'fs.writeFileSync(resultPath, "# R\\n");',
    'process.stdout.write(JSON.stringify({ model: "stub" }));',
    'process.stderr.write("last words\\n");',
    'if (mode === "hang") setInterval(() => {}, 1000);',
    'if (mode === "fail") process.exitCode = 7;',
  ].join("\n")
);

// One hop in its own process: prints the outcome, then must exit by itself.
const hop = path.join(work, "hop.mjs");
fs.writeFileSync(
  hop,
  [
    `import { runAgent } from ${JSON.stringify(agentUrl)};`,
    "const [, , mode, timeoutMs] = process.argv;",
    'import { ChildProcess } from "node:child_process";',
    "const { emit } = ChildProcess.prototype;",
    'if (mode === "late") ChildProcess.prototype.emit = function (name, ...args) { emit.call(this, name, ...args); if (name === "exit") for (const end = Date.now() + 1500; Date.now() < end; ); };',
    `const config = { command: process.execPath, args: [${JSON.stringify(agent)}, "{{result}}", mode], timeoutMs: Number(timeoutMs), source: "flag" };`,
    `const job = { runId: "r", taskId: "t", phase: "p", workerId: "w", workerDir: ${JSON.stringify(work)}, inputPath: "in.md", resultPath: ${JSON.stringify(path.join(work, "result.md"))}, prompt: "", cwd: ${JSON.stringify(work)}, priorResults: [], streamStderr: false };`,
    "const { ok, exitCode, timedOutMs, stdout } = await runAgent(config, job);",
    "process.stdout.write(JSON.stringify({ ok, exitCode, timedOutMs, bytes: stdout.length, end: stdout.slice(-16) }));",
  ].join("\n")
);

function run(mode, timeoutMs) {
  const child = spawnSync(process.execPath, [hop, mode, String(timeoutMs)], { encoding: "utf8", timeout: 20000 });
  if (fs.existsSync(pidFile)) {
    try { process.kill(Number(fs.readFileSync(pidFile, "utf8")), "SIGKILL"); } catch { /* already gone */ }
    fs.rmSync(pidFile);
  }
  assert.equal(child.error?.code, undefined, `${mode}: the hop ended and its process exited by itself`);
  assert.equal(child.status, 0, `${mode}: ${child.stderr}`);
  return JSON.parse(child.stdout);
}

const report = '{"model":"stub"}';
assert.deepEqual(run("done", 15000), { ok: true, exitCode: 0, bytes: 16, end: report }, "exit 0 is a good hop");
assert.deepEqual(run("hang", 1500), { ok: false, exitCode: null, timedOutMs: 1500, bytes: 16, end: report }, "the time limit ends the hop");
assert.equal(fs.readFileSync(path.join(work, "logs", "agent-stderr.log"), "utf8"), "last words\n", "stderr read before the kill is kept");
assert.deepEqual(run("fail", 15000), { ok: false, exitCode: 7, bytes: 16, end: report }, "a failed agent keeps its exit code");
assert.deepEqual(run("big", 15000), { ok: true, exitCode: 0, bytes: 3000017, end: report }, "a big report is read whole");
assert.deepEqual(run("late", 15000), { ok: true, exitCode: 0, bytes: 4, end: "late" }, "a busy cw reads before it closes the pipes");

console.log("agent-left-behind-process: ok");
