#!/usr/bin/env node
// agent-linked-folder — an agent that leaves a link in place of its worker
// folder, or of logs/ in it, does not get CW to write or delete behind it on
// the next try: the folder is made new, and no log is kept or cleared there.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { runAgent } from "../../../dist/shell/execution-backend/agent.js";
import { prepareWorker } from "../../../dist/shell/worker.js";
import { runPaths } from "../../../dist/shell/run-store.js";
import { tmpDir } from "../../helpers/workspace.mjs";

const cwd = tmpDir("cw-linked-folder-");
const paths = runPaths(path.join(cwd, ".cw", "runs", "r1"));
fs.mkdirSync(paths.resultsDir, { recursive: true });
const task = { id: "map:a", phase: "Map", status: "running", prompt: "p" };
const run = { id: "r1", cwd, phases: [{ name: "Map", taskIds: [task.id] }], tasks: [task], paths };

/** A folder with files of the names CW would clear or write. */
function kept(name, inside = cwd) {
  const dir = path.join(inside, name);
  fs.mkdirSync(path.join(dir, "logs"), { recursive: true });
  for (const file of ["result.md", "logs/agent-stderr.log", "agent-stderr.log"]) fs.writeFileSync(path.join(dir, file), "mine\n");
  return dir;
}
const untouched = (dir, label) => {
  assert.deepEqual(fs.readdirSync(dir).sort(), ["agent-stderr.log", "logs", "result.md"], `${label}: nothing new`);
  for (const file of ["result.md", "logs/agent-stderr.log", "agent-stderr.log"]) assert.equal(fs.readFileSync(path.join(dir, file), "utf8"), "mine\n", `${label}: ${file}`);
};
const failing = { command: process.execPath, args: ["-e", 'console.error("it broke"); process.exit(3)'] };
const job = (files) => ({ ...files, cwd, taskId: task.id, phase: "Map", prompt: "p" });

const first = prepareWorker(run, task);
const workerDir = path.dirname(first.inputPath);
for (const dir of [kept("outside"), kept("inside", paths.runDir)]) {
  fs.rmSync(workerDir, { recursive: true, force: true });
  fs.symlinkSync(dir, workerDir);
  await runAgent(failing, job({ ...first, workerDir }));
  untouched(dir, `${dir}, the worker folder is a link during a try`);
  const files = prepareWorker(run, task);
  untouched(dir, `${dir}, the next try is made ready`);
  assert.ok(!fs.lstatSync(workerDir).isSymbolicLink(), "the worker folder is a plain one again");
  assert.ok(fs.existsSync(files.inputPath));
}

const dir = kept("logs-target");
fs.rmSync(path.join(workerDir, "logs"), { recursive: true, force: true });
fs.symlinkSync(dir, path.join(workerDir, "logs"));
await runAgent(failing, job({ ...first, workerDir }));
untouched(dir, "logs/ is a link");

console.log("agent-linked-folder: ok");
