#!/usr/bin/env node
// receipt-io-real-git — shell/receipt-io.ts readCodeState in real git repos:
// each change to the code must change the digest a receipt is tied to.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { judgeStoredReceipt, readCodeState, runCheck, saveReceipt } from "../../dist/shell/receipt-io.js";
import { tmpDir } from "../helpers/workspace.mjs";

const work = tmpDir("cw-receipt-git-");
// The user's own git settings live in a scratch home.
process.env.HOME = work;
process.env.XDG_CONFIG_HOME = path.join(work, "xdg");
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const plainState = (folder) => JSON.parse(JSON.stringify(readCodeState(folder))); // as data, without sameFolder()

/** A new repo with one commit that holds `files`. */
function newRepo(name, files) {
  const repo = path.join(work, name);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  }
  git(repo, "init", "-q");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "init");
  return repo;
}

// A textconv that shows the same text for two different files must not hide
// the change (an image tool that prints only the size, for one).
{
  const repo = newRepo("textconv", { ".gitattributes": "*.dat diff=meta\n", "a.dat": "one\n" });
  const tool = path.join(work, "textconv.sh");
  fs.writeFileSync(tool, "#!/bin/sh\necho same\n", { mode: 0o755 });
  git(repo, "config", "--global", "diff.meta.textconv", tool);
  const before = readCodeState(repo);
  fs.writeFileSync(path.join(repo, "a.dat"), "two\n");
  const after = readCodeState(repo);
  assert.equal(after.dirty, true);
  assert.notEqual(after.treeDigest, before.treeDigest, "a changed file behind a textconv changes the digest");
}

// From a subfolder the whole repo counts: a check in app/ can rest on ../lib.
// CW's own receipts, in any folder's .cw/, never count.
{
  const repo = newRepo("subfolder", { "app/a.txt": "a\n", "lib/l.txt": "l\n" });
  git(repo, "config", "diff.relative", "true");
  const app = path.join(repo, "app");
  const clean = readCodeState(app);
  assert.equal(clean.dirty, false);
  fs.writeFileSync(path.join(repo, "lib", "l.txt"), "changed\n");
  const changed = readCodeState(app);
  assert.notEqual(changed.treeDigest, clean.treeDigest, "a change in ../lib counts");
  fs.writeFileSync(path.join(repo, "lib", "new.txt"), "new\n");
  const added = plainState(app);
  assert.match(added.treeDigest, /^sha256:/, "an untracked file outside the subfolder can be read");
  assert.notEqual(added.treeDigest, changed.treeDigest, "a new file in ../lib counts");
  assert.deepEqual(plainState(repo), added, "the same code state from the root");
  for (const dir of [repo, app]) {
    fs.mkdirSync(path.join(dir, ".cw", "receipts"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".cw", "receipts", "x.json"), "{}\n");
  }
  assert.deepEqual(plainState(repo), added, "a receipt kept in app/.cw is not code");
  assert.deepEqual(plainState(app), added);
  // Named by a link to the subfolder: ../lib is still the repo's, not what lies beside the link.
  const link = path.join(work, "links", "app");
  fs.mkdirSync(path.join(work, "links", "lib"), { recursive: true });
  fs.writeFileSync(path.join(work, "links", "lib", "new.txt"), "not of the repo\n");
  fs.symlinkSync(app, link);
  assert.deepEqual(plainState(link), added, "a link to the subfolder gives the same code state");
  // Some editors start hooks with this set; the whole-repo path must still work.
  process.env.GIT_LITERAL_PATHSPECS = "1";
  assert.deepEqual(plainState(app), added, "GIT_LITERAL_PATHSPECS does not hide the changes");
  delete process.env.GIT_LITERAL_PATHSPECS;
}

// The repo's own config must not make a read run its fsmonitor or hooks. A
// stub git first on PATH writes down what CW asks for, so the test holds
// whatever git the machine has.
{
  const bin = path.join(work, "bin");
  const log = path.join(work, "git-args.log");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "git"), `#!/bin/sh\necho "$*" >> '${log}'\ncase "$*" in *--verify*) echo ${"a".repeat(40)};; *status*) printf ' M a.txt\\0';; esac\n`, { mode: 0o755 });
  const kept = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${kept}`;
  try {
    assert.match(readCodeState(work).treeDigest, /^sha256:/);
  } finally {
    process.env.PATH = kept;
  }
  const calls = fs.readFileSync(log, "utf8").trim().split("\n");
  assert.ok(calls.some((c) => c.includes(" status ")) && calls.some((c) => c.includes(" diff ")), calls.join("\n"));
  for (const call of calls) {
    assert.match(call, /^-c core\.fsmonitor=false -c core\.hooksPath=\/dev\/null -c diff\.relative=false /, "no program from the repo's config");
  }
}

// Where git reads another folder than this one, a change here goes unseen: the code state is unknown.
{
  const here = newRepo("here", { "a.txt": "1\n", "sub/b.txt": "1\n" });
  const other = newRepo("other", { "a.txt": "1\n" });
  fs.writeFileSync(path.join(other, "new.txt"), "x");
  const unknown = (folder, why) => assert.equal(readCodeState(folder).treeDigest, null, why);
  Object.assign(process.env, { GIT_DIR: path.join(other, ".git"), GIT_WORK_TREE: other });
  unknown(path.join(here, "sub"), "GIT_WORK_TREE names another folder");
  delete process.env.GIT_DIR;
  delete process.env.GIT_WORK_TREE;
  assert.match(readCodeState(path.join(here, "sub")).treeDigest, /^sha256:/);
  for (const [tree, why] of [[path.join(here, "sub"), "core.worktree is a folder below"], [other, "core.worktree is another folder"]]) {
    git(here, "config", "core.worktree", tree);
    unknown(here, why);
  }
  // A submodule copied with `cp -r`: its .git file still names the first one's place.
  git(other, "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", newRepo("lib-src", { "a.txt": "1\n" }), "lib");
  git(other, "commit", "-qm", "lib");
  fs.cpSync(path.join(other, "lib"), path.join(other, "lib-old"), { recursive: true });
  unknown(path.join(other, "lib-old"), "inside a copied submodule");
  assert.match(readCodeState(path.join(other, "lib")).treeDigest, /^sha256:/);
}

// A receipt is for the folder its command ran in. A copy in another package of
// the same repo is refused; a repo that was moved, cloned or reached by a link is not.
{
  const repo = newRepo("packages", { "packages/web/a.txt": "a\n", "packages/api/a.txt": "a\n" });
  const [web, api] = ["web", "api"].map((name) => path.join(repo, "packages", name));
  const verdict = (folder, receipt) => {
    saveReceipt(folder, receipt);
    const { ok, code } = judgeStoredReceipt(folder, receipt.id);
    return ok ? "ok" : code;
  };
  const made = (folder) => runCheck([process.execPath, "-e", "0"], { repo: folder, echo: false });
  const [root, inWeb] = [await made(repo), await made(web)];
  assert.equal(verdict(repo, root), "ok");
  assert.equal(verdict(web, inWeb), "ok");
  for (const [folder, receipt, label] of [[api, inWeb, "web's in api"], [repo, inWeb, "web's at the root"], [web, root, "the root's in web"]]) {
    assert.equal(verdict(folder, receipt), "receipt-other-folder", label);
  }
  const link = path.join(work, "packages-link");
  fs.symlinkSync(repo, link);
  assert.equal(verdict(path.join(link, "packages", "web"), inWeb), "ok", "judged through a link");
  assert.equal(verdict(web, await made(path.join(link, "packages", "web"))), "ok", "made through a link");
  assert.equal(verdict(api, await made(path.join(link, "packages", "web"))), "receipt-other-folder", "made through a link, for another package");

  const clone = path.join(work, "packages-clone");
  git(work, "clone", "-q", repo, clone);
  assert.equal(verdict(clone, root), "ok", "a clone, the first repo still there");
  assert.equal(verdict(path.join(clone, "packages", "web"), inWeb), "ok");
  assert.equal(verdict(path.join(clone, "packages", "api"), inWeb), "receipt-other-folder");
  assert.equal(verdict(clone, inWeb), "receipt-other-folder", "a package's at the root of a clone");
  fs.rmSync(link);
  const moved = path.join(work, "packages-moved");
  fs.renameSync(repo, moved);
  assert.equal(verdict(moved, root), "ok", "the repo was moved");
  assert.equal(verdict(path.join(moved, "packages", "web"), inWeb), "ok");
  assert.equal(verdict(path.join(moved, "packages", "api"), inWeb), "receipt-other-folder");
}

console.log("receipt-io-real-git: ok");
