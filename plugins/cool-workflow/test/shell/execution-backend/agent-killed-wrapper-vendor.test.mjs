#!/usr/bin/env node
// agent-killed-wrapper-vendor — when a wrapper is killed, its vendor process
// is stopped too, whoever killed the wrapper.
//
// The fault this guards: a shipped wrapper records its vendor CLI's pid for
// CW (CW_AGENT_VENDOR_PIDFILE), and CW stopped that process only after its
// own time limit. When the system killed the wrapper (out of memory), CW threw
// the record away and tried again: each try left one more vendor CLI running
// and spending.
//
// 1. A wrapper killed by someone else: failed hop, vendor stopped. The same
//    for one with a live view, which catches SIGTERM to restore the terminal.
// 2. A wrapper past CW's time limit: the same, as before.
// 3. A wrapper that ends by itself: its record is gone, nothing is stopped.
// 4. A wrapper that exits 0 and leaves a record: its vendor is long done, and
//    the system may have given that pid to another process. The record is
//    taken away and nothing is stopped. After a failed exit the vendor is
//    stopped: so it is with cw-attest-wrap.js, when the wrapper inside it is killed.
// 5. A record that is no pid, or cw's own, stops nothing.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runAgent } from "../../../dist/shell/execution-backend/agent.js";
import { tmpWorkspace } from "../../helpers/workspace.mjs";

const work = tmpWorkspace("cw-killed-wrapper-");
const coreUrl = pathToFileURL(path.resolve(import.meta.dirname, "../../../scripts/agents/agent-adapter-core.mjs")).href;
const wrapper = path.join(work, "wrapper.mjs");
fs.writeFileSync(
  wrapper,
  [
    'import fs from "node:fs";',
    'import { spawn } from "node:child_process";',
    `import { createRenderer, recordVendorPid } from ${JSON.stringify(coreUrl)};`,
    "const [, , vendorFile, mode] = process.argv;",
    'const vendor = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });',
    "recordVendorPid(vendor);",
    "fs.writeFileSync(vendorFile, String(vendor.pid));",
    'if (mode === "killed") process.kill(process.pid, "SIGKILL");',
    'if (mode === "live") { createRenderer({ env: {}, stderr: { isTTY: true, columns: 80, write: () => {} } }).action("x"); process.kill(process.pid, "SIGTERM"); }',
    'if (mode === "ends") process.exit(0);',
    // Past recordVendorPid's own clean-up, which runs on "exit" too.
    'if (mode.startsWith("leaves")) { process.on("exit", () => fs.writeFileSync(process.env.CW_AGENT_VENDOR_PIDFILE, String(vendor.pid))); process.exit(Number(mode.slice(6))); }',
  ].join("\n")
);

async function hop(mode, timeoutMs, before = []) {
  const vendorFile = path.join(work, `${mode}.pid`);
  const outcome = await runAgent(
    { command: process.execPath, args: [...before, wrapper, vendorFile, mode], timeoutMs, source: "flag" },
    { runId: "r", taskId: "t", phase: "p", workerId: "w", workerDir: work, inputPath: "in.md", resultPath: path.join(work, "result.md"), prompt: "", cwd: work, priorResults: [], streamStderr: false }
  );
  const pid = Number(fs.readFileSync(vendorFile, "utf8"));
  // A dead process that no parent has collected yet is still listed, as Z.
  const isAlive = () => /^[^Z\s]/.test(spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim());
  let alive = isAlive();
  for (let i = 0; i < 40 && alive; i++) {
    await new Promise((done) => setTimeout(done, 25)); // the kill was sent: give the system a moment
    alive = isAlive();
  }
  if (alive) process.kill(pid, "SIGKILL");
  return { ok: outcome.ok, timedOutMs: outcome.timedOutMs, vendorAlive: alive };
}

assert.deepEqual(await hop("killed", 15000), { ok: false, timedOutMs: undefined, vendorAlive: false }, "a wrapper killed by the system");
assert.deepEqual(await hop("live", 15000), { ok: false, timedOutMs: undefined, vendorAlive: false }, "a wrapper with a live view, stopped by SIGTERM");
assert.deepEqual(await hop("hangs", 3000), { ok: false, timedOutMs: 3000, vendorAlive: false }, "a wrapper past the time limit");
assert.deepEqual(await hop("ends", 15000), { ok: true, timedOutMs: undefined, vendorAlive: true }, "a wrapper that ends by itself");
assert.deepEqual(await hop("leaves0", 15000), { ok: true, timedOutMs: undefined, vendorAlive: true }, "a record left by a wrapper that ended well");
assert.deepEqual(await hop("leaves1", 15000), { ok: false, timedOutMs: undefined, vendorAlive: false }, "a record left by a wrapper that failed");
const attest = path.resolve(import.meta.dirname, "../../../scripts/agents/cw-attest-wrap.js");
assert.deepEqual(await hop("killed", 15000, [attest, "--", process.execPath]), { ok: false, timedOutMs: undefined, vendorAlive: false }, "a wrapper killed inside cw-attest-wrap");
for (const record of ["junk", "", "0", "-1", "1", "$PPID"]) {
  const outcome = await runAgent(
    { command: "sh", args: ["-c", `echo ${record} > "$CW_AGENT_VENDOR_PIDFILE"; kill -9 $$`], source: "flag" },
    { runId: "r", taskId: "t", phase: "p", workerId: "w", workerDir: work, inputPath: "in.md", resultPath: path.join(work, "result.md"), prompt: "", cwd: work, priorResults: [], streamStderr: false }
  );
  assert.equal(outcome.reason, "agent process returned no exit code (killed)", `a record of "${record}"`);
}
assert.deepEqual(fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith(`cw-agent-vendor-${process.pid}-`)), [], "no record is left in the temp folder");

console.log("agent-killed-wrapper-vendor: ok");
