#!/usr/bin/env node
// receipt-io-nested-repo — git gives a git repository inside the project as
// one folder line, not as files: an untracked one (a cloned dependency, a
// worktree such as .claude/worktrees/x) and a submodule with changes.
// readCodeState reads such a folder as a repository of its own:
//   - untracked: before, reading the folder as a file failed, so no receipt
//     in that project could ever be cited;
//   - submodule: before, git's diff line was the same whatever changed inside
//     ("-dirty"), so a receipt stayed good after the submodule's code changed.
// Without such a folder the digest is the one v0.5.0 made.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readCodeState } from "../../dist/shell/receipt-io.js";
import { tmpDir } from "../helpers/workspace.mjs";

const work = tmpDir("cw-nested-repo-");
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", "-c", "protocol.file.allow=always", ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const plainState = (folder) => JSON.parse(JSON.stringify(readCodeState(folder))); // as data, without sameFolder()
const newRepo = (dir) => {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q");
  fs.writeFileSync(path.join(dir, "a.txt"), "one\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "init");
  return dir;
};
const digest = (dir) => readCodeState(dir).treeDigest;

/** The state can be read, is the same twice, and `change` makes it another. */
function follows(repo, label, change) {
  const before = digest(repo);
  assert.match(String(before), /^sha256:[0-9a-f]{64}$/, `${label}: the code state can be read`);
  assert.equal(digest(repo), before, `${label}: the same code gives the same digest`);
  change();
  assert.notEqual(digest(repo), before, `${label}: a change inside is seen`);
}

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
/** The digest as v0.5.0 made it: the diff, then name and sha256 of each new file. */
const plain = (dir, ...files) => `sha256:${sha(git(dir, "diff", "HEAD", "--binary", "--no-ext-diff", "--no-color", "--", ".", ":(exclude).cw") + files.map((f) => `\0${f}\0${sha(fs.readFileSync(path.join(dir, f)))}`).join(""))}`;

const main = newRepo(path.join(work, "main"));
const nested = newRepo(path.join(main, "vendor", "dep"));
follows(main, "untracked repo, a file changed", () => fs.writeFileSync(path.join(nested, "a.txt"), "two\n"));
follows(main, "untracked repo, a commit", () => git(nested, "commit", "-qam", "two"));
follows(main, "untracked repo, a new file", () => fs.writeFileSync(path.join(nested, "new.txt"), "x\n"));
git(main, "worktree", "add", "-q", path.join(".claude", "worktrees", "x"));
const tree = path.join(main, ".claude", "worktrees", "x");
follows(main, "worktree folder", () => fs.writeFileSync(path.join(tree, "a.txt"), "three\n"));
follows(main, "a repo in an untracked repo", () => newRepo(path.join(nested, "in", "deep")));
follows(main, "a repo in an untracked repo, a file changed", () => fs.writeFileSync(path.join(nested, "in", "deep", "a.txt"), "deep\n"));
// One that git ignores is not code of this project: someone may work there all day.
fs.appendFileSync(path.join(main, ".git", "info", "exclude"), ".claude/worktrees/\n");
const ignored = digest(main);
fs.writeFileSync(path.join(tree, "a.txt"), "four\n");
assert.equal(digest(main), ignored, "work in an ignored worktree changes nothing");

// From a sub folder of the project the paths still resolve.
const sub = path.join(main, "pkg");
newRepo(path.join(sub, "dep"));
follows(sub, "untracked repo under a sub folder", () => fs.writeFileSync(path.join(sub, "dep", "a.txt"), "four\n"));

const source = newRepo(path.join(work, "source"));
const host = newRepo(path.join(work, "host"));
git(host, "submodule", "add", "-q", source, "lib");
git(host, "commit", "-qm", "add lib");
const lib = path.join(host, "lib");
assert.deepEqual([readCodeState(host).dirty, digest(host)], [false, plain(host)], "a clean submodule is clean");
// Its own receipts are not a change; a new commit in it is in the outer diff, as in v0.5.0.
fs.mkdirSync(path.join(lib, ".cw", "receipts"), { recursive: true });
fs.writeFileSync(path.join(lib, ".cw", "receipts", "x.json"), "{}\n");
assert.equal(digest(host), plain(host), "a receipt kept in the submodule is not code");
follows(host, "submodule, a new commit", () => git(lib, "commit", "-q", "--allow-empty", "-m", "next"));
assert.equal(digest(host), plain(host), "a new commit alone: the digest v0.5.0 made");
fs.writeFileSync(path.join(lib, "a.txt"), "five\n");
follows(host, "submodule, changed again", () => fs.writeFileSync(path.join(lib, "a.txt"), "six\n"));
git(lib, "checkout", "-q", "a.txt");
fs.writeFileSync(path.join(lib, "new.txt"), "x\n");
follows(host, "submodule, an untracked file changed again", () => fs.writeFileSync(path.join(lib, "new.txt"), "y\n"));

// `ignore` hides a submodule's changes from a plain `git status`.
fs.rmSync(path.join(lib, "new.txt"));
git(host, "config", "submodule.lib.ignore", "all");
follows(host, "submodule with ignore = all", () => fs.writeFileSync(path.join(lib, "a.txt"), "seven\n"));
follows(host, "submodule in a submodule", () => git(lib, "submodule", "add", "-q", source, "inner"));
git(lib, "commit", "-qm", "add inner");
follows(host, "submodule in a submodule, a file changed", () => fs.writeFileSync(path.join(lib, "inner", "a.txt"), "eight\n"));
follows(host, "submodule in a submodule, changed again", () => fs.writeFileSync(path.join(lib, "inner", "a.txt"), "nine\n"));
follows(host, "submodule with ignore = all, taken away", () => fs.rmSync(lib, { recursive: true }));

// A copied submodule still names the first folder as its work tree: git would
// read that one, and a change in the copy would go unseen. Unknown, as in 0.5.0.
git(host, "submodule", "add", "-q", source, "lib2");
git(host, "commit", "-qm", "add lib2");
fs.cpSync(path.join(host, "lib2"), path.join(host, "lib2-copy"), { recursive: true });
assert.equal(digest(host), null, "a copied submodule cannot be read");
fs.rmSync(path.join(host, "lib2-copy"), { recursive: true });

// An untracked link to a folder is read as a link, not followed.
fs.symlinkSync(source, path.join(host, "link"));
assert.match(String(digest(host)), /^sha256:/);

// A plain repo: the digest v0.5.0 made. With no change only `git status` runs, and it
// does not write the index. With one `git diff` runs too, and it may, as in v0.5.0.
const flat = newRepo(path.join(work, "flat"));
fs.writeFileSync(path.join(flat, "d"), "d\n");
git(flat, "add", "d");
git(flat, "commit", "-qm", "d");
assert.equal(digest(flat), plain(flat));
fs.utimesSync(path.join(flat, "a.txt"), 1, 1); // git would now like to refresh its index
const index = fs.readFileSync(path.join(flat, ".git", "index"));
assert.equal(readCodeState(flat).dirty, false);
assert.deepEqual(fs.readFileSync(path.join(flat, ".git", "index")), index, "a repo with no change: the index is not written");
fs.rmSync(path.join(flat, "d"));
fs.mkdirSync(path.join(flat, "d"));
fs.writeFileSync(path.join(flat, "d", "new"), "new\n");
fs.symlinkSync(source, path.join(flat, "to-repo"));
git(flat, "add", "to-repo");
assert.equal(digest(flat), plain(flat, "d/new"));

// A rename git sees only through `add -N` is " R new\0old". The old name must not
// be taken for an entry: cut to a path, a short one is "", the project itself,
// and reading that never ended. In a child, so that a loop fails the test.
const moved = newRepo(path.join(work, "moved"));
git(moved, "mv", "a.txt", "a.c");
git(moved, "commit", "-qm", "a.c");
fs.renameSync(path.join(moved, "a.c"), path.join(moved, "main.c"));
git(moved, "add", "-N", "main.c");
const script = `import(${JSON.stringify(import.meta.resolve("../../dist/shell/receipt-io.js"))}).then((m) => console.log(m.readCodeState(process.argv[1]).treeDigest))`;
const read = spawnSync(process.execPath, ["-e", script, moved], { encoding: "utf8", timeout: 30_000 });
assert.equal(read.error, undefined, "the read ends");
assert.equal(read.stdout.trim(), plain(moved));

// A repository with no commit has no HEAD to tie to: still unknown, not guessed.
git(host, "init", "-q", "empty");
fs.writeFileSync(path.join(host, "empty", "f"), "x\n");
assert.equal(digest(host), null);

// Inner repos whose config names the outer folder as their own list each other:
// unknown, and no endless loop.
const odd = newRepo(path.join(work, "odd"));
for (const name of ["x", "y"]) {
  const dir = newRepo(path.join(odd, name));
  git(dir, "config", "core.worktree", odd);
  fs.writeFileSync(path.join(dir, ".git", "info", "exclude"), `/${name}/\n`);
}
assert.equal(digest(odd), null);

// GIT_DIR and its kind from outside (a git hook, a wrapper) are for another
// folder: they must not send the read round in the outer repo, make it
// unknown, or point it at a repo elsewhere.
const seen = plainState(main);
assert.match(seen.treeDigest, /^sha256:/);
for (const outer of [{ GIT_DIR: path.join(main, ".git"), GIT_WORK_TREE: main }, { GIT_DIR: path.join(source, ".git"), GIT_WORK_TREE: source }, { GIT_INDEX_FILE: ".git/index" }]) {
  Object.assign(process.env, outer);
  assert.deepEqual(plainState(main), seen, `the same code state with ${Object.keys(outer)} set`);
  for (const name of Object.keys(outer)) delete process.env[name];
}

console.log("receipt-io-nested-repo: ok");
