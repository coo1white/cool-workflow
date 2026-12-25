#!/usr/bin/env node
// verdict-keygen-smoke — verdict-keygen.mjs never writes over a release key.
//
// The fault this guards: a second run in the same folder replaced the private
// key with no word, so no later cut could be signed for the committed public
// key; and the new key took the old file's mode, so over a 0644 file it was
// open to every user while the output said "(chmod 0600)".

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { tmpDir } from "./helpers/workspace.mjs";

const script = path.resolve(import.meta.dirname, "..", "scripts", "verdict-keygen.mjs");
const dir = path.join(tmpDir("cw-verdict-keygen-"), "keys");
const key = path.join(dir, "verdict-signing.key");
const pub = path.join(dir, "verdict-signing.pub");
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

const first = run("--out-dir", dir);
assert.equal(first.status, 0, first.stderr);
if (process.platform !== "win32") assert.equal(fs.statSync(key).mode & 0o777, 0o600, "the private key is the owner's only");

// Either file is enough to refuse, and no half pair is written beside it.
for (const [gone, left] of [[undefined, key], [key, pub], [pub, key]]) {
  if (gone) fs.renameSync(gone, `${gone}.away`);
  const before = fs.readFileSync(left, "utf8");
  const again = run("--out-dir", dir);
  assert.equal(again.status, 1, `${path.basename(left)} is there: refused`);
  assert.ok(again.stderr.startsWith(`verdict-keygen: ${left} is already there; nothing was written.`), again.stderr);
  assert.equal(fs.readFileSync(left, "utf8"), before, "the old file is as it was");
  if (gone) {
    assert.ok(!fs.existsSync(gone), "no half pair");
    fs.renameSync(`${gone}.away`, gone);
  }
}
assert.equal(run("--print").status, 0, "--print writes no file, so it still works");

console.log("verdict-keygen-smoke: ok");
