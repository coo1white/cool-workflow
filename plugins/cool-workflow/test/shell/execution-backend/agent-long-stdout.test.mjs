#!/usr/bin/env node
// agent-long-stdout — an agent that writes a great deal keeps its last line.
//
// The fault this guards: CW kept the first 32 MB of an agent's stdout and let
// the rest go. The agent's report (model, usage, usage signature) is the LAST
// JSON line, so a wrapper with a long trace came out as `unreported` and
// unsigned, or with the numbers of an earlier line.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parseAgentReport, runAgent } from "../../../dist/shell/execution-backend/agent.js";
import { tmpDir } from "../../helpers/workspace.mjs";

const work = tmpDir("cw-long-stdout-");
const stub = path.join(work, "stub.cjs");
fs.writeFileSync(stub, `
const line = JSON.stringify({ type: "trace", model: "of-an-early-line", text: "\\u00e9".repeat(4000) }) + "\\n";
const block = line.repeat(256);
let left = Number(process.argv[2]) * 1024 * 1024;
(function more() {
  while (left > 0) {
    left -= block.length;
    if (!process.stdout.write(block)) return process.stdout.once("drain", more);
  }
  process.stdout.end(JSON.stringify({ model: "m-1", usage: { input_tokens: 7 }, usageSignature: "sig" }) + "\\n");
})();
`);

const job = { runId: "r", taskId: "map:a", phase: "map", workerId: "w", workerDir: work, inputPath: path.join(work, "input.md"), resultPath: path.join(work, "result.md"), prompt: "p", cwd: work, priorResults: [], streamStderr: false };
for (const megabytes of [1, 40, 100]) {
  const outcome = await runAgent({ command: process.execPath, args: [stub, String(megabytes)], source: "flag" }, job);
  assert.equal(outcome.ok, true, outcome.reason);
  assert.deepEqual(parseAgentReport(outcome.stdout), { model: "m-1", usage: { input_tokens: 7 }, usageSignature: "sig" }, `the report after ${megabytes} MB`);
  assert.ok(outcome.stdout.length <= 9 * 1024 * 1024, "what is kept has a limit");
}

console.log("agent-long-stdout: ok");
