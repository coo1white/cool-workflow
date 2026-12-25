#!/usr/bin/env node
// report-repo-flag-smoke — `cw report` and `cw report bundle` read the run
// from the folder that --repo names (-r, -d, --dir and -dir are the same
// flag), as `cw -q --repo` wrote it there. They used to read only --cwd, so
// --repo was ignored without a word and another folder's report came back.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cw as runCw } from "./helpers/cw.mjs";
import { tmpWorkspace } from "./helpers/workspace.mjs";

const env = { ...process.env, CW_NO_AUTO_AGENT: "1", CW_NO_OPEN: "1" };
delete env.CW_AGENT_COMMAND;
const repo = tmpWorkspace("cw-report-repo-");
const here = tmpWorkspace("cw-report-here-");
const cw = (...args) => runCw(args, { cwd: here, env });

// No agent: each run is planned, then stops blocked (exit 2) with a report.
const there = JSON.parse(cw("-q", "a question", "--repo", repo, "--json").stdout).runId;
const local = JSON.parse(cw("-q", "a question", "--repo", here, "--json").stdout).runId;
const reportOf = (dir, id) => path.join(dir, ".cw", "runs", id, "report.md");

for (const flag of ["--repo", "-r", "-d", "--dir", "-dir"]) {
  const r = cw("report", flag, repo);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `${reportOf(repo, there)}\n`, `cw report ${flag} <folder> uses that folder's newest run`);
}
const rel = path.relative(here, repo);
assert.ok(cw("report", there, "--repo", rel, "--show").stdout.includes(`- Run: ${there}`), "a run id and a relative --repo");
assert.equal(cw("report").stdout, `${reportOf(here, local)}\n`, "with no --repo, still the current folder");
assert.equal(cw("report", "--cwd", repo).stdout, `${reportOf(repo, there)}\n`, "--cwd still works");
assert.equal(cw("report", "--cwd", path.dirname(repo), "--repo", path.basename(repo)).stdout, `${reportOf(repo, there)}\n`, "with both, --repo is under --cwd, as in cw -q");
// A mistyped folder is the fault; it must not read as a project with no runs.
for (const args of [["report"], ["report", there], ["report", "bundle", there]]) {
  const r = cw(...args, "--repo", "no-such-folder");
  assert.deepEqual([r.status, r.stdout, r.stderr], [1, "", `cw: ${path.join(here, "no-such-folder")} is not a folder. Pass --repo <path> to a project folder.\n`]);
}
console.log("report-repo-flag: cw report reads the folder --repo names ok");

// bundle: the run comes from --repo; the file goes in the current folder.
const bundled = cw("report", "bundle", there, "--repo", repo, "--json");
assert.equal(bundled.status, 0, bundled.stderr);
const file = path.join(here, `${there}.cwrun.json`);
assert.equal(JSON.parse(bundled.stdout).archivePath, file);
assert.ok(fs.existsSync(file) && !fs.existsSync(path.join(repo, `${there}.cwrun.json`)));
// verify-bundle takes a path from where the user is; --repo does not move it.
assert.equal(cw("report", "verify-bundle", path.basename(file), "--repo", repo).status, 0);
console.log("report-repo-flag: cw report bundle reads the folder --repo names ok");

// --run names the run too, as in `cw --resume --run <id>` and `cw report
// bundle --run <id>`. It used to be dropped, and the NEWEST run was printed.
const newest = JSON.parse(cw("-q", "a question", "--repo", repo, "--json").stdout).runId;
const later = new Date(Date.now() + 5000);
fs.utimesSync(path.join(repo, ".cw", "runs", newest, "state.json"), later, later);
assert.equal(cw("report", "--repo", repo).stdout, `${reportOf(repo, newest)}\n`);
assert.equal(cw("report", "--run", there, "--repo", repo).stdout, `${reportOf(repo, there)}\n`, "cw report --run <id> prints that run");
assert.equal(cw("report", "--runId", there, "--repo", repo).stdout, `${reportOf(repo, there)}\n`, "--runId is its second name, as in cw --resume");
assert.equal(cw("report", there, "--run", newest, "--repo", repo).stdout, `${reportOf(repo, there)}\n`, "a run id with no flag wins");
assert.equal(cw("report", "--run", "no-such-run").status, 1, "a run that is not there is refused");
const empty = cw("report", "--run", "", "--repo", repo);
assert.deepEqual([empty.status, empty.stdout, empty.stderr], [1, "", "cw: --run needs a value\n"], "an empty --run is not the newest run");
console.log("report-repo-flag: cw report --run ok");
