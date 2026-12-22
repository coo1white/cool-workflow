#!/usr/bin/env node
// worker-prior-result-bytes — an earlier phase's result is quoted into the
// next worker's input.md up to 200,000 BYTES, as the note there says. Before,
// the cut counted UTF-16 units, so a Chinese result came out about three
// times over the limit. No character is cut in half.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { prepareWorker } from "../../dist/shell/worker.js";
import { runPaths } from "../../dist/shell/run-store.js";
import { tmpDir } from "../helpers/workspace.mjs";

const LIMIT = 200_000;
const cwd = tmpDir("cw-prior-bytes-");

/** The prior result as the next worker's input.md quotes it. */
function quoted(text) {
  const paths = runPaths(path.join(cwd, ".cw", "runs", "r1"));
  const resultPath = path.join(paths.resultsDir, "map:a.md");
  fs.mkdirSync(paths.resultsDir, { recursive: true });
  fs.writeFileSync(resultPath, text);
  const done = { id: "map:a", phase: "Map", status: "completed", prompt: "p", resultPath };
  const next = { id: "assess:a", phase: "Assess", status: "running", prompt: "p", includePriorResults: true };
  const run = { id: "r1", cwd, phases: [{ name: "Map", taskIds: [done.id] }, { name: "Assess", taskIds: [next.id] }], tasks: [done, next], paths };
  const input = fs.readFileSync(prepareWorker(run, next).inputPath, "utf8");
  return input.split(/^----- BEGIN PRIOR RESULT: map:a \(Map\) sha256:[0-9a-f]{64} -----\n/m)[1].split("\n----- END PRIOR RESULT")[0];
}

const note = `\n\n[prior result truncated to ${LIMIT} bytes]`;
assert.equal(quoted("界".repeat(1000)), "界".repeat(1000), "a short result is quoted whole");
assert.equal(quoted("a".repeat(LIMIT)), "a".repeat(LIMIT), "exactly at the limit: whole");
assert.equal(quoted("a".repeat(LIMIT + 1)), "a".repeat(LIMIT) + note);

// 3 bytes each: 66,666 characters fit in 200,000 bytes, 2 bytes to spare.
const cut = quoted("界".repeat(100_000));
assert.ok(cut.endsWith(note), "the cut is noted");
const body = cut.slice(0, -note.length);
assert.equal(Buffer.byteLength(body, "utf8"), 199_998, "the limit is in bytes");
assert.equal(body, "界".repeat(66_666), "no half character at the cut");

console.log("worker-prior-result-bytes: ok");
