#!/usr/bin/env node
// receipt-io-slow-reader — `cw check --tee` with a reader slower than the
// command: the command waits, as it would with no CW in between. CW must not
// take the whole output into memory, and no byte is lost.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CLI } from "../helpers/cw.mjs";
import { tmpDir } from "../helpers/workspace.mjs";

const work = tmpDir("cw-slow-reader-");
const TOTAL = 32 * 1024 * 1024;
const progress = path.join(work, "written");
const script = path.join(work, "big.mjs");
// Writes TOTAL bytes with synchronous writes and notes how many got out.
fs.writeFileSync(script, `import fs from "node:fs";
const buf = Buffer.alloc(64 * 1024, 120);
const wait = new Int32Array(new SharedArrayBuffer(4));
let sent = 0;
while (sent < ${TOTAL}) {
  try { sent += fs.writeSync(1, buf, 0, Math.min(buf.length, ${TOTAL} - sent)); } catch (e) { if (e.code !== "EAGAIN") throw e; Atomics.wait(wait, 0, 0, 5); }
  fs.writeFileSync(${JSON.stringify(progress)}, String(sent));
}
`);

const child = spawn(process.execPath, [CLI, "check", "--tee", "--", process.execPath, script], { cwd: work, stdio: ["ignore", "pipe", "pipe"] });
let stderr = "";
child.stderr.on("data", (d) => { stderr += d; });
const sent = () => (fs.existsSync(progress) ? Number(fs.readFileSync(progress, "utf8")) : 0);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// Read nothing until the command has stopped getting further.
const deadline = Date.now() + 60_000;
let last = -1;
while (Date.now() < deadline && (sent() === 0 || sent() !== last)) {
  last = sent();
  await pause(500);
}
const held = sent();
let got = 0;
child.stdout.on("data", (d) => { got += d.length; });
const code = await new Promise((r) => child.on("close", r));

assert.ok(held < TOTAL / 4, `the command waits for the reader; it had written ${held} of ${TOTAL} bytes`);
assert.equal(got, TOTAL, "every byte arrives");
assert.equal(code, 0, stderr);
assert.match(stderr, /receipt rc-[0-9a-f]{16}/);

console.log("receipt-io-slow-reader: ok");
