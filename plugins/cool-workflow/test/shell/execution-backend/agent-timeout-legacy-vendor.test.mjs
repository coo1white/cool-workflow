#!/usr/bin/env node
// agent-timeout-legacy-vendor — at the time limit CW stops the claude CLI
// behind the shipped wrapper in both of the wrapper's output modes.
//
// The fault this guards: with CW_AGENT_STREAM=0 (or CW_NO_STREAM=1) the
// wrapper ran claude through spawnSync, so claude's PID was never written to
// CW_AGENT_VENDOR_PIDFILE. CW killed the wrapper and claude ran on, using
// tokens for an answer no one would read.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { runAgent } from "../../../dist/shell/execution-backend/agent.js";
import { tmpDir } from "../../helpers/workspace.mjs";
import { writeProgram } from "../../helpers/program.mjs";

const wrapper = path.resolve(import.meta.dirname, "../../../scripts/agents/claude-p-agent.js");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

for (const stream of ["1", "0"]) {
  const dir = tmpDir("cw-legacy-vendor-");
  const beat = path.join(dir, "beat");
  // A stand-in claude that writes one more byte every 50 ms; it ends itself after 20 s.
  writeProgram(dir, "claude", `const fs = require("node:fs"); setInterval(() => fs.appendFileSync(${JSON.stringify(beat)}, "x"), 50); setTimeout(() => process.exit(0), 20000);`);
  fs.writeFileSync(path.join(dir, "input.md"), "task\n");
  process.env.PATH = `${dir}${path.delimiter}${process.env.PATH}`;
  process.env.CW_AGENT_STREAM = stream;
  delete process.env.CW_NO_STREAM;
  const outcome = await runAgent({ command: `node ${wrapper} {{input}} {{result}}`, timeoutMs: 2000, source: "flag" }, {
    runId: "r", taskId: "t", phase: "p", workerId: "w", workerDir: dir, cwd: dir, prompt: "x",
    inputPath: path.join(dir, "input.md"), resultPath: path.join(dir, "result.md"), priorResults: [], streamStderr: false,
  });
  assert.equal(outcome.timedOutMs, 2000, "the run hit its time limit");
  await sleep(300);
  const size = fs.statSync(beat).size;
  assert.ok(size > 0, "the stand-in claude was at work");
  await sleep(500);
  assert.equal(fs.statSync(beat).size, size, `CW_AGENT_STREAM=${stream}: claude is stopped with its wrapper`);
}

console.log("agent-timeout-legacy-vendor: ok");
