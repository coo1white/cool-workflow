#!/usr/bin/env node
// run-store — loadRun reads .cw/runs/<id>/state.json by direct path: a
// missing run, an older or newer state format, bad JSON and a mismatched id are each
// refused with one line, and so is a state that lacks a field or holds one of
// a wrong type; paths come from the folder, never from the file.
// latestRunId picks the newest run.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { latestRunId, loadRun, newRunId, OLD_RUN_REFUSAL, runsDir } from "../../dist/shell/run-store.js";
import { RUN_STATE_SCHEMA_VERSION } from "../../dist/core/state/types.js";
import { writeReport } from "../../dist/shell/report.js";
import { tmpDir } from "../helpers/workspace.mjs";

const cwd = tmpDir("cw-run-store-");
const put = (id, state) => {
  fs.mkdirSync(path.join(runsDir(cwd), id), { recursive: true });
  fs.writeFileSync(path.join(runsDir(cwd), id, "state.json"), typeof state === "string" ? state : JSON.stringify(state));
};

/** The least a state.json may hold. */
const least = (id, extra) => ({ schemaVersion: RUN_STATE_SCHEMA_VERSION, id, cwd, workflow: { id: "w", title: "W" }, inputs: {}, tasks: [], phases: [], commits: [], ...extra });

assert.equal(latestRunId(cwd), undefined, "no runs yet");
assert.throws(() => loadRun("nope", cwd), /^Error: Run not found: nope/);
assert.throws(() => loadRun("../x", cwd), /run id/, "an unsafe id is refused before any read");

put("old", { schemaVersion: 1, id: "old", tasks: [], phases: [] });
assert.throws(() => loadRun("old", cwd), (e) => e.message === `Run old ${OLD_RUN_REFUSAL}` && !e.message.includes("\n"));

// A newer format is not "an older cw": the way on is to update cw.
put("newer", { schemaVersion: RUN_STATE_SCHEMA_VERSION + 1, id: "newer", tasks: [], phases: [] });
assert.throws(() => loadRun("newer", cwd), /^Error: Run newer was made by a newer cw and cannot be read by this one; update cw: npm install -g cool-workflow@latest$/);
for (const [name, state] of [["null", null], ["array", []], ["no-version", {}]]) {
  put(name, state);
  assert.throws(() => loadRun(name, cwd), (e) => e.message.endsWith(OLD_RUN_REFUSAL), name);
}

put("bad-json", "{");
assert.throws(() => loadRun("bad-json", cwd), /not valid JSON/);

put("other", least("someone-else"));
assert.throws(() => loadRun("other", cwd), /different or broken run/);

const task = { id: "map:a", phase: "Map", status: "completed", prompt: "p" };
const phase = { id: "map", name: "Map", taskIds: ["map:a"] };
const commit = { id: "state-0001", reason: "r", snapshotPath: "/x" };
put("least", least("least", { tasks: [task], phases: [phase], commits: [commit] }));
assert.equal(loadRun("least", cwd).tasks.length, 1);
for (const [what, extra] of [
  ["no cwd", { cwd: undefined }],
  ["cwd a number", { cwd: 5 }],
  ["no workflow", { workflow: undefined }],
  ["workflow without a title", { workflow: { id: "w" } }],
  ["no inputs", { inputs: undefined }],
  ["inputs null", { inputs: null }],
  ["no commits", { commits: undefined }],
  ["a commit null", { commits: [null] }],
  ["a commit without its fields", { commits: [{}] }],
  ["a task null", { tasks: [null] }],
  ["a task a number", { tasks: [5] }],
  ["a task id a number", { tasks: [{ ...task, id: 5 }] }],
  ["a task error null", { tasks: [{ ...task, errors: [null] }] }],
  ["a phase null", { phases: [null] }],
  ["taskIds a number", { phases: [{ ...phase, taskIds: 5 }] }],
]) {
  put("broken", least("broken", extra));
  assert.throws(() => loadRun("broken", cwd), /^Error: Run broken has a state\.json for a different or broken run; refusing to use it$/, what);
}

const id = newRunId("architecture-review", new Date("2026-01-02T03:04:05.678Z"));
assert.match(id, /^architecture-review-20260102T030405Z-[0-9a-f]{6}$/);
put(id, least(id, { paths: { state: "/elsewhere/state.json" } }));
const run = loadRun(id, cwd);
assert.equal(run.paths.state, path.join(runsDir(cwd), id, "state.json"), "paths come from the folder");
assert.deepEqual(run.commits, []);
const later = new Date(Date.now() + 60_000);
fs.utimesSync(path.join(runsDir(cwd), id, "state.json"), later, later);
assert.equal(latestRunId(cwd), id, "the newest state.json wins");

// The same folder reached by two spellings (macOS: /var -> /private/var):
// paths keep the spelling the run was made under, so `cw report` prints the
// same report path `cw -q` printed. A run.cwd that names another place is
// ignored: paths still come from the folder.
const real = tmpDir("cw-run-store-real-");
const link = path.join(tmpDir("cw-run-store-link-"), "repo");
fs.symlinkSync(real, link);
const putAt = (base, rid, extra) => {
  fs.mkdirSync(path.join(runsDir(base), rid), { recursive: true });
  fs.writeFileSync(path.join(runsDir(base), rid, "state.json"), JSON.stringify(least(rid, extra)));
};
putAt(real, "linked", { cwd: link });
assert.equal(loadRun("linked", real).paths.report, path.join(runsDir(link), "linked", "report.md"), "the spelling the run was made under");
putAt(real, "moved", { cwd: cwd });
assert.equal(loadRun("moved", real).paths.report, path.join(runsDir(real), "moved", "report.md"), "a run.cwd elsewhere is ignored");

// A project folder that was moved or renamed: state.json still names the old
// place, for the results and the commit snapshots as well. They are found in
// the run's own folder, so a fresh report says what the first one said and is
// not written over with "Result file is not present on this host".
const before = path.join(tmpDir("cw-run-store-before-"), "project");
const after = path.join(tmpDir("cw-run-store-after-"), "renamed");
const inRun = (base, ...rest) => path.join(runsDir(base), "kept", ...rest);
putAt(before, "kept", {
  cwd: before,
  workflow: { id: "w", title: "W" },
  inputs: {},
  phases: [{ id: "verdict", name: "Verdict", status: "completed", taskIds: ["verdict:synthesis"] }],
  tasks: [{ id: "verdict:synthesis", phase: "Verdict", status: "completed", prompt: "p", resultPath: inRun(before, "results", "verdict:synthesis.md") }],
  commits: [{ id: "state-0001", reason: "done", loopStage: "checkpoint", snapshotPath: inRun(before, "commits", "state-0001.json") }],
});
fs.mkdirSync(inRun(before, "results"));
fs.writeFileSync(inRun(before, "results", "verdict:synthesis.md"), "The answer is 42.\n");
const first = fs.readFileSync(writeReport(loadRun("kept", before)), "utf8");
assert.match(first, /The answer is 42\./);
fs.renameSync(before, after);
const again = fs.readFileSync(writeReport(loadRun("kept", after)), "utf8");
assert.equal(again.includes("not present on this host"), false, "the results of a moved run are found");
const samePlace = (text, base) => text.replace(/^- Updated: .*$/m, "").replaceAll(runsDir(base), "RUNS");
assert.equal(samePlace(again, after), samePlace(first, before), "a moved run gives the same report");

console.log("run-store: ok");
