#!/usr/bin/env node
// attest-keygen-smoke — cw-attest-keygen.js never writes over a key.
//
// The fault this guards: a second run in the same folder replaced the private
// key with no word, and the new key took the old file's mode: over a 0644
// file (or through a link) it was open to every user, while the output said
// "(chmod 0600)".

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { tmpDir } from "./helpers/workspace.mjs";

const script = path.resolve(import.meta.dirname, "..", "scripts", "agents", "cw-attest-keygen.js");
const dir = path.join(tmpDir("cw-keygen-"), "keys");
const key = path.join(dir, "cw-attest.key");
const pub = path.join(dir, "cw-attest.pub");
const run = () => spawnSync(process.execPath, [script, "--out-dir", dir], { encoding: "utf8" });

const first = run();
assert.equal(first.status, 0, first.stderr);
if (process.platform !== "win32") assert.equal(fs.statSync(key).mode & 0o777, 0o600, "the private key is the owner's only");
const pem = fs.readFileSync(key, "utf8");

for (const [gone, left] of [[undefined, key], [key, pub], [pub, key]]) {
  if (gone) fs.renameSync(gone, `${gone}.away`);
  const before = fs.readFileSync(left, "utf8");
  const again = run();
  assert.equal(again.status, 1, `${path.basename(left)} is there: refused`);
  assert.ok(again.stderr.startsWith(`cw-attest-keygen: ${left} is already there; nothing was written.`), again.stderr);
  assert.equal(fs.readFileSync(left, "utf8"), before, "the old file is as it was");
  if (gone) {
    assert.ok(!fs.existsSync(gone), "and no half pair is written");
    fs.renameSync(`${gone}.away`, gone);
  }
}
assert.equal(fs.readFileSync(key, "utf8"), pem);

console.log("attest-keygen-smoke: ok");
