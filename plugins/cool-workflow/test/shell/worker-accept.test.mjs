#!/usr/bin/env node
// worker-accept — acceptResult keeps the bytes it checked.
//
// 1. A process the agent left behind writes result.md again between the
//    checks and the save: results/<task>.md is still the checked text.
// 2. The agent changes input.md: the ledger's prompt digest is still that of
//    the prompt CW handed over.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { acceptResult, prepareWorker } from "../../dist/shell/worker.js";
import { runPaths } from "../../dist/shell/run-store.js";
import { tmpWorkspace } from "../helpers/workspace.mjs";

const cwd = tmpWorkspace("cw-worker-accept-");
const FENCE = "`".repeat(3);
const GOOD = `# R\n\n${FENCE}cw:result\n${JSON.stringify({ summary: "checked", findings: [], evidence: ["README.md:1"] })}\n${FENCE}\n`;

function setUp(id) {
  const task = { id: "map:a", kind: "agent", phase: "Map", status: "running", prompt: "p", requiresEvidence: true };
  const run = {
    schemaVersion: 2, id, cwd, workflow: { id: "w", title: "W" }, inputs: {}, loopStage: "act", commits: [], tasks: [task],
    phases: [{ id: "map", name: "Map", status: "running", taskIds: [task.id], mode: "parallel" }],
    paths: runPaths(path.join(cwd, ".cw", "runs", id)),
  };
  const files = prepareWorker(run, task);
  fs.writeFileSync(files.resultPath, GOOD);
  return { run, task, files };
}

{
  const { run, task, files } = setUp("swap");
  // stdout is read after the result's checks and before the save, so its
  // getter stands in for the process left behind.
  const input = { get stdout() { fs.writeFileSync(files.resultPath, "never checked\n"); return ""; } };
  acceptResult(run, task, files, input);
  assert.equal(task.result.summary, "checked");
  assert.equal(fs.readFileSync(task.resultPath, "utf8"), GOOD, "results/<task>.md is the text that was checked");
}

{
  const { run, task, files } = setUp("prompt");
  const handed = createHash("sha256").update(fs.readFileSync(files.inputPath)).digest("hex");
  fs.writeFileSync(files.inputPath, "another prompt");
  acceptResult(run, task, files, { stdout: "" });
  const { records } = JSON.parse(fs.readFileSync(path.join(run.paths.runDir, "telemetry.json"), "utf8"));
  assert.equal(records[0].promptDigest, `sha256:${handed}`, "the digest of the prompt CW wrote");
}

console.log("worker-accept: ok");
