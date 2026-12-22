#!/usr/bin/env node
// agent-exit-kills-agents — when CW exits while agents are at work, the
// agents (and the vendor CLI a shipped wrapper recorded) end with it.
//
// The fault this guards: a second SIGINT/SIGTERM, or a closed stderr, ends
// CW with process.exit. The agents lived on with no time limit and no
// parent: still spending, still writing to the worker folder that the next
// `cw --resume` hands to a new agent.
//
// A closed terminal (SIGHUP) ended CW with no exit handler run at all: an
// agent that does not end on SIGHUP by itself lived on the same way.
//
// "Alive" is read from a file each process adds to every 50 ms, not from the
// pid: a dead process with no one to reap it still answers kill(pid, 0).

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { tmpDir } from "../../helpers/workspace.mjs";

for (const [signal, want] of [["SIGTERM", 143], ["SIGHUP", 129]]) {
  const dir = tmpDir("cw-agent-exit-");
  const marks = ["agent", "vendor"].map((name) => path.join(dir, `${name}.beat`));
  const size = (file) => { try { return fs.statSync(file).size; } catch { return 0; } };
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Both stop by themselves after 20 s, so a failed test leaves nothing behind.
  const beat = (file) => `setInterval(() => require("fs").appendFileSync(${JSON.stringify(file)}, "x"), 50); setTimeout(() => process.exit(0), 20000);`;
  const agent = path.join(dir, "agent.cjs");
  fs.writeFileSync(agent, `${beat(marks[0])}
const v = require("child_process").spawn(process.execPath, ["-e", ${JSON.stringify(beat(marks[1]))}], { stdio: "ignore" });
require("fs").writeFileSync(process.env.CW_AGENT_VENDOR_PIDFILE, String(v.pid));
`);

  const cw = path.join(dir, "cw.mjs");
  const backend = pathToFileURL(path.resolve(import.meta.dirname, "../../../dist/shell/execution-backend/agent.js")).href;
  fs.writeFileSync(cw, `import { runAgent } from ${JSON.stringify(backend)};
process.on("SIGTERM", () => process.exit(143));
runAgent({ command: process.execPath, args: [${JSON.stringify(agent)}], source: "flag" }, { runId: "r", taskId: "t", phase: "p", workerId: "w", workerDir: ${JSON.stringify(dir)}, cwd: ${JSON.stringify(dir)}, prompt: "x", inputPath: "i", resultPath: "o", priorResults: [], streamStderr: false });
`);

  const child = spawn(process.execPath, [cw], { stdio: "inherit" });
  for (let i = 0; i < 200 && !marks.every(size); i += 1) await wait(50);
  assert.ok(marks.every(size), "the agent and its vendor started");
  child.kill(signal);
  const [code] = await once(child, "exit");
  assert.equal(code, want, signal);
  await wait(500);
  const before = marks.map(size);
  await wait(500);
  assert.deepEqual(marks.map(size), before, `${signal}: no agent or vendor is at work after CW exits`);
}

console.log("agent-exit-kills-agents: ok");
