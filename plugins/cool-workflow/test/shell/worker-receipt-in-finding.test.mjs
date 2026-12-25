#!/usr/bin/env node
// worker-receipt-in-finding — a receipt cited by one finding is checked like
// one cited at the top of the result. Before, only the top `evidence` list was
// looked at, so a finding could rest on a receipt that was never made, or on a
// check that failed, and the result was accepted.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sealReceipt } from "../../dist/core/trust/receipt.js";
import { acceptResult, prepareWorker } from "../../dist/shell/worker.js";
import { runPaths } from "../../dist/shell/run-store.js";
import { saveReceipt } from "../../dist/shell/receipt-io.js";
import { tmpWorkspace } from "../helpers/workspace.mjs";

const cwd = tmpWorkspace("cw-receipt-finding-");
const stream = { sha256: "sha256:0", bytes: 0, tail: "" };
const failed = sealReceipt({ kind: "check-receipt", schemaVersion: 1, argv: ["npm", "test"], cwd, gitHead: "a".repeat(40), dirty: false, treeDigest: "sha256:0", exitCode: 1, signal: null, startedAt: "a", endedAt: "b", stdout: stream, stderr: stream, cwVersion: "0" });
saveReceipt(cwd, failed);

/** Accept a result with one finding resting on `ref`; the refusal text, or "". */
function accept(ref) {
  const task = { id: "map:a", kind: "agent", phase: "Map", status: "running", prompt: "p", requiresEvidence: true };
  const run = { id: "r1", cwd, phases: [{ id: "map", name: "Map", taskIds: [task.id] }], tasks: [task], commits: [], paths: runPaths(path.join(cwd, ".cw", "runs", "r1")) };
  const files = prepareWorker(run, task);
  const fence = "`".repeat(3);
  const body = { summary: "s", findings: [{ id: "f1", severity: "P1", evidence: ["README.md:1", ref] }], evidence: ["README.md:1"] };
  fs.writeFileSync(files.resultPath, `# R\n\n${fence}cw:result\n${JSON.stringify(body)}\n${fence}\n`);
  try {
    acceptResult(run, task, files, { stdout: "{}" });
    return "";
  } catch (error) {
    return error.message;
  }
}

assert.equal(accept("README.md:1"), "", "a finding with file evidence is accepted");
assert.match(accept("receipt:rc-0000000000000000"), /cites a receipt CW cannot accept: receipt rc-0000000000000000 was not found/, "a missing receipt in a finding is refused");
assert.match(accept(`receipt:${failed.id}`), /shows the check failed \(exit 1/, "a failed receipt in a finding is refused");

console.log("worker-receipt-in-finding: ok");
