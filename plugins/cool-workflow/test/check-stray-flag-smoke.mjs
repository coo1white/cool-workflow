#!/usr/bin/env node
// check-stray-flag-smoke — `cw check` keeps no receipt for a command other
// than the one typed. With no "--", a flag of the command itself was dropped
// without a word: `cw check git diff --exit-code` ran `git diff`, which exits
// 0 on a changed tree, and kept a green receipt. Now it is refused.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { cw as runCw } from "./helpers/cw.mjs";
import { tmpWorkspace } from "./helpers/workspace.mjs";

const work = tmpWorkspace("cw-check-stray-");
const git = (...args) => assert.equal(spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: work }).status, 0);
git("init", "-q");
git("add", "README.md");
git("commit", "-qm", "one");
fs.appendFileSync(path.join(work, "README.md"), "changed\n");
const cw = (...args) => runCw(["check", ...args], { cwd: work });
const receipts = () => (fs.existsSync(path.join(work, ".cw", "receipts")) ? fs.readdirSync(path.join(work, ".cw", "receipts")).length : 0);

const OWN = 'For a flag of the command itself, put "--" before the command: cw check -- <command> [args...]\n  Try: cw help\n';
for (const [args, flag] of [
  [["git", "diff", "--exit-code"], "--exit-code."],
  [["git", "diff", "--exit-code", "README.md"], "--exit-code."],
  [["git", "diff", "--output=x"], "--output."],
  [["--tee", "git", "diff", "--exit-code"], "--exit-code."],
  [["--repp", work, "--", "git", "version"], "--repp. Did you mean: --repo?"],
  // CW reads these elsewhere, not here: they are the command's own too.
  [["git", "log", "-q"], "-q."],
  [["git", "-v"], "-v."],
  [["git", "stash", "--show"], "--show."],
]) {
  const r = cw(...args);
  assert.equal(r.status, 1, `cw check ${args.join(" ")}: refused`);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, `cw: Unknown flag: ${flag} ${OWN}`);
}
// No "--": "--test" is node's own, so "--tee" is no guess to make.
assert.equal(cw("node", "--test").stderr, `cw: Unknown flag: --test. ${OWN}`);
// A word before "--" is refused: the first call ran "npm test --coverage" (npm
// keeps that flag), the second ran "true git version" and passed.
for (const [args, word] of [[["npm", "test", "--", "--coverage"], "npm"], [["--tee", "true", "--", "git", "version"], "true"]]) {
  const r = cw(...args);
  assert.deepEqual([r.status, r.stdout, r.stderr], [1, "", `cw: "${word}" stands before "--". Put "--" before the command: cw check -- <command> [args...]\n`]);
}
// With no "--", a "true" meant for an on/off flag ran as the command: "true false" passes.
for (const [args, word] of [[["--tee", "true", "false"], "true"], [["--json", "false", "git", "version"], "false"]]) {
  const r = cw(...args);
  assert.deepEqual([r.status, r.stdout, r.stderr], [1, "", `cw: "${word}" after an on/off flag would be read as the command. Put "--" before the command: cw check -- <command> [args...]\n`]);
}
assert.equal(receipts(), 0, "a refused check runs nothing and keeps no receipt");

assert.deepEqual(JSON.parse(cw("--", "git", "diff", "--", "README.md").stdout).argv, ["git", "diff", "--", "README.md"], "a second -- is the command's own");
// After "--" the command is run as given, and CW's own flags still work.
const failed = JSON.parse(cw("--", "git", "diff", "--exit-code").stdout);
assert.deepEqual([failed.ok, failed.argv], [false, ["git", "diff", "--exit-code"]]);
for (const own of [["--repo", work], ["-r", work], ["-d", work], ["--dir", work], ["--cwd", work], ["--quiet"], ["--json"], ["--format", "json"], ["--verbose"], ["--no-color"]]) {
  const r = cw(...own, "--", "git", "version");
  assert.equal(r.status, 0, `cw check ${own[0]}: ${r.stderr}`);
}
assert.equal(cw("--tee", "--", "git", "version").status, 0);
assert.equal(cw("--tee=true", "git", "version").status, 0);
assert.deepEqual(JSON.parse(cw("git", "version").stdout).argv, ["git", "version"], "a command with no flags still needs no --");

// A --repo that is no folder is named as the fault. It used to say
// "command not found: git" (missing) or "spawn ENOTDIR" (a file).
for (const bad of ["no-such-folder", "README.md"]) {
  const r = cw("--repo", bad, "--", "git", "version");
  assert.equal(r.status, 1);
  assert.equal(r.stderr, `cw: ${path.join(work, bad)} is not a folder. Pass --repo <path> to a project folder.\n`);
}

console.log("check-stray-flag-smoke: ok");
