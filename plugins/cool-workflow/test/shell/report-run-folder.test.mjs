#!/usr/bin/env node
// report-run-folder — a run folder can come from someone else (an archive, a
// clone), so `cw report` stays inside it whatever the folder holds.
//
// 1. report.md or report.html as a symlink: the link is replaced, the file
//    it points to is not written. The same for a worker's input.md.
// 2. A result that is not a plain file of the run (a resultPath elsewhere,
//    a symlink out, a pipe) is not read into the report, nor into the next
//    worker's input.md; a receipts/ link out is not listed.
// 3. A run folder that was moved still shows its own results.
// 4. A state.json or telemetry.json that is a pipe or a link out is not read.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { writeReport } from "../../dist/shell/report.js";
import { verifyTelemetryLedger } from "../../dist/shell/telemetry-ledger-io.js";
import { prepareWorker } from "../../dist/shell/worker.js";
import { loadRun, runsDir } from "../../dist/shell/run-store.js";
import { RUN_STATE_SCHEMA_VERSION } from "../../dist/core/state/types.js";
import { cw } from "../helpers/cw.mjs";
import { tmpDir } from "../helpers/workspace.mjs";

const cwd = tmpDir("cw-report-folder-");
const outside = tmpDir("cw-report-outside-");
const task = (id, extra = {}) => ({ id, kind: "agent", phase: "Map", status: "completed", prompt: "p", requiresEvidence: false, ...extra });

function makeRun(id, tasks) {
  const dir = path.join(runsDir(cwd), id);
  fs.mkdirSync(path.join(dir, "results"), { recursive: true });
  const state = {
    schemaVersion: RUN_STATE_SCHEMA_VERSION, id, createdAt: "t0", updatedAt: "t0", cwd,
    workflow: { id: "w", title: "W", summary: "", limits: { maxAgents: 1, maxConcurrentAgents: 1 } },
    inputs: { question: "q" }, loopStage: "observe", tasks, commits: [],
    phases: [{ id: "map", name: "Map", status: "completed", taskIds: tasks.map((t) => t.id), mode: "parallel" }],
  };
  fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify(state));
  return dir;
}

{
  const dir = makeRun("links", [task("map:a")]);
  for (const name of ["report.md", "report.html"]) {
    fs.writeFileSync(path.join(outside, name), "keep me\n");
    fs.symlinkSync(path.join(outside, name), path.join(dir, name));
  }
  writeReport(loadRun("links", cwd));
  for (const name of ["report.md", "report.html"]) {
    assert.equal(fs.readFileSync(path.join(outside, name), "utf8"), "keep me\n", `${name}: the link's target is not written`);
    assert.ok(fs.lstatSync(path.join(dir, name)).isFile(), `${name}: a plain file takes the link's place`);
  }
  // A hard link is another name of the file outside: not written through either.
  for (const name of ["report.md", "report.html"]) {
    fs.rmSync(path.join(dir, name));
    fs.linkSync(path.join(outside, name), path.join(dir, name));
  }
  writeReport(loadRun("links", cwd));
  assert.equal(fs.readFileSync(path.join(outside, "report.md"), "utf8") + fs.readFileSync(path.join(outside, "report.html"), "utf8"), "keep me\n".repeat(2), "a hard link's other name is not written");
  // CW's own plain file is written in place: with remove-then-create, two
  // `cw report` at once made one of them fail with EEXIST.
  const inode = () => ["report.md", "report.html"].map((name) => fs.statSync(path.join(dir, name)).ino);
  const kept = [inode(), fs.openSync(path.join(dir, "report.md"), "r")];
  writeReport(loadRun("links", cwd));
  assert.deepEqual(inode(), kept[0], "a plain report file is never missing while it is written again");
  assert.ok(fs.fstatSync(kept[1]).nlink === 1, "the open file is still the report");
  fs.closeSync(kept[1]);
  const run = loadRun("links", cwd);
  const { inputPath } = prepareWorker(run, run.tasks[0]);
  fs.rmSync(inputPath);
  fs.symlinkSync(path.join(outside, "report.md"), inputPath);
  prepareWorker(run, run.tasks[0]);
  assert.equal(fs.readFileSync(path.join(outside, "report.md"), "utf8"), "keep me\n", "input.md: the link's target is not written");
  assert.ok(fs.lstatSync(inputPath).isFile());
}

{
  const secret = path.join(outside, "secret.txt");
  fs.writeFileSync(secret, "MARKER\n");
  const dir = makeRun("reads", [
    task("map:path", { resultPath: secret }),
    task("map:link", { resultPath: "x" }),
    task("map:pipe", { resultPath: "x" }),
    task("map:good", { resultPath: "/gone/results/map:good.md" }),
    task("verdict:x", { resultPath: secret }),
  ]);
  fs.symlinkSync(secret, path.join(dir, "results", "map:link.md"));
  execFileSync("mkfifo", [path.join(dir, "results", "map:pipe.md")]);
  fs.writeFileSync(path.join(dir, "results", "map:good.md"), "good body\n");
  fs.mkdirSync(path.join(outside, "folder"));
  fs.writeFileSync(path.join(outside, "folder", "MARKER.json"), "{}");
  fs.symlinkSync(path.join(outside, "folder"), path.join(dir, "receipts"));
  const run = loadRun("reads", cwd);
  const report = fs.readFileSync(writeReport(run), "utf8");
  assert.ok(!report.includes("MARKER"), "nothing from outside the run folder is in the report");
  assert.ok(!report.includes("## Answer"));
  assert.ok(report.includes("## Check Receipts\n\n- NOT verified: receipts/ is not a plain folder"), "receipts that are not read are not passed over in silence");
  assert.equal(report.split("_Result file is not present on this host").length - 1, 4, "the other four count as not there");
  assert.ok(report.includes("good body"), "a moved run shows its own result");
  run.phases.push({ id: "next", name: "Next", status: "pending", taskIds: ["next:a"], mode: "sequential" });
  run.tasks.push(task("next:a", { phase: "Next", status: "pending", includePriorResults: true }));
  const input = fs.readFileSync(prepareWorker(run, run.tasks.at(-1)).inputPath, "utf8");
  assert.ok(!input.includes("MARKER") && !input.includes("## Prior Findings"), "a bad prior result leaves none in input.md");
}

// state.json and telemetry.json are read under the same rule. A pipe there, or a
// link to a pipe outside, hung `cw report`; a child, so that a hang can be ended.
{
  const pipe = path.join(outside, "pipe");
  execFileSync("mkfifo", [pipe]);
  fs.writeFileSync(path.join(outside, "secret.json"), "MARKER");
  for (const target of [pipe, path.join(outside, "secret.json")]) {
    const dir = makeRun("ledger", [task("map:a", { usageAttestation: "attested" })]);
    fs.rmSync(path.join(dir, "telemetry.json"), { force: true });
    fs.symlinkSync(target, path.join(dir, "telemetry.json"));
    assert.equal(cw(["report", "ledger"], { cwd, timeout: 20_000 }).status, 0, "telemetry.json: the report is written");
    assert.equal(verifyTelemetryLedger(loadRun("ledger", cwd)).verified, false, "telemetry.json: a broken ledger, not an empty one");
    fs.rmSync(path.join(dir, "state.json"));
    fs.symlinkSync(target, path.join(dir, "state.json"));
    const r = cw(["report", "ledger"], { cwd, timeout: 20_000 });
    assert.equal(r.status, 1, "state.json: refused");
    assert.match(r.stderr, /refusing to use it/);
    assert.ok(!r.stderr.includes("MARKER"), "state.json: no text from outside the run folder is shown");
    fs.rmSync(path.join(dir, "state.json"));
  }
}

// A worker's folder that is a link out: clearing result.md would take away a
// folder of that name out there, with all in it. The link is taken away and a
// plain folder made; when workers/ itself is the link, nothing is done.
{
  const run = loadRun("links", cwd);
  const workerDir = path.join(run.paths.workersDir, "worker-map:a-0001");
  fs.rmSync(workerDir, { recursive: true });
  fs.mkdirSync(path.join(outside, "theirs", "result.md"), { recursive: true });
  fs.writeFileSync(path.join(outside, "theirs", "result.md", "kept"), "x");
  fs.symlinkSync(path.join(outside, "theirs"), workerDir);
  prepareWorker(run, run.tasks[0]);
  assert.ok(!fs.lstatSync(workerDir).isSymbolicLink());
  fs.rmSync(run.paths.workersDir, { recursive: true });
  fs.symlinkSync(outside, run.paths.workersDir);
  assert.throws(() => prepareWorker(run, { ...run.tasks[0], id: "theirs" }), /is a link out of the run folder/);
  assert.deepEqual(fs.readdirSync(path.join(outside, "theirs")), ["result.md"]);
  assert.ok(fs.existsSync(path.join(outside, "theirs", "result.md", "kept")));
}

console.log("report-run-folder: ok");
