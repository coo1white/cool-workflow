#!/usr/bin/env node
// receipt-io-untracked-mode — the code state sees when an untracked file is
// made a program, or is swapped for a link, as git does for a tracked file.
//
// The fault this guards: only the bytes of an untracked file were in the
// digest. After `chmod +x new.sh`, or a link put in place of a file that held
// the link's own target text, the receipt of an earlier check still counted.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readCodeState } from "../../dist/shell/receipt-io.js";
import { tmpWorkspace } from "../helpers/workspace.mjs";

const repo = tmpWorkspace("cw-untracked-mode-");
const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8" });
git("init", "-q");
git("add", "README.md");
git("commit", "-qm", "one");

const file = path.join(repo, "new.sh");
const digest = () => readCodeState(repo).treeDigest;

fs.writeFileSync(file, "README.md", { mode: 0o644 });
const plain = digest();
// A plain file's digest is what it always was, so receipts on disk still hold.
const bytes = createHash("sha256").update("README.md").digest("hex");
assert.equal(plain, `sha256:${createHash("sha256").update(`\0new.sh\0${bytes}`).digest("hex")}`);

fs.chmodSync(file, 0o755);
const program = digest();
assert.notEqual(program, plain, "a file made a program changes the code state");
fs.chmodSync(file, 0o644);
assert.equal(digest(), plain, "and changing it back brings the first state back");

fs.rmSync(file);
fs.symlinkSync("README.md", file);
assert.notEqual(digest(), plain, "a link in place of the file changes the code state");
assert.notEqual(digest(), program);

console.log("receipt-io-untracked-mode: ok");
