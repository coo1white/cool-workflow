#!/usr/bin/env node
// @cw-smoke: tags fast

// cli-epipe-smoke — `cw <verb> --json | head -1` (any reader that goes away
// early) must NOT crash the CLI with an unhandled `write EPIPE` stack trace.
//
// Before the fix, a bare `process.stdout.write` after the read end of the
// pipe was closed made an async 'error' event on process.stdout; main()'s
// promise .catch never sees a stream event, so node came down hard:
// exit 1 + "Unhandled 'error' event ... Error: write EPIPE" on stderr.
// The fix is ONE process-level 'error' listener in cli/entry.ts's main()
// (exitQuietOnEpipe) that covers every raw write point: on EPIPE the CLI
// stops quietly; any other stream error still comes up as before.
//
// The test spawns the REAL built CLI (dist/cli.js) with stdout piped and
// closes the read end at once — before the child even boots — so the
// child's first stdout write is certain to hit a broken pipe (no race).
// Both output forms are covered: --json (printJson) and human text (help).
// The bar: exit 0, empty stderr, for every run.
//
// A reader that leaves early must not turn a failure into a success: the
// handler gave exit 0 whatever the verdict was, so with `set -o pipefail`
// `cw report verify-bundle bad.json | true` passed. Now the exit code is the
// command's own, and 1 when the command was still at work. `cw check --tee`
// is still at work until its command ends: it stops that command and keeps no
// receipt, so `cw check --tee -- yes | head -1` comes to an end.
//
// Included in `npm test`.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { tmpWorkspace } from "./helpers/workspace.mjs";

const pluginRoot = path.resolve(import.meta.dirname, "..");
const cli = path.join(pluginRoot, "dist", "cli.js");
const node = process.execPath;

function runWithBrokenPipe(args, { cwd = pluginRoot, env = process.env, closed = "stdout" } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(node, [cli, ...args], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 60000, // a cw that never ends fails on its signal
    });
    // Close OUR read end of the child's stdout pipe right away. The child
    // is still booting, so its first write to stdout is certain to see a
    // broken pipe — this is the deterministic form of `cw ... | head -1`
    // where head goes away before cw is done writing.
    child[closed].destroy();
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code, signal) => resolve({ code, signal, stderr }));
  });
}

async function failuresStayFailures() {
  const cwd = tmpWorkspace("cw-epipe-");
  spawnSync("git", ["init", "-q"], { cwd });
  fs.writeFileSync(path.join(cwd, "bad.json"), "{\n");
  // One line, then at work for 20 s with no word: only a kill ends it early.
  fs.writeFileSync(path.join(cwd, "beat.js"), 'console.log("up");\nsetInterval(() => require("fs").appendFileSync("beat", "x"), 50);\nsetTimeout(() => process.exit(0), 20000);\n');
  fs.writeFileSync(path.join(cwd, "slow-agent.js"), "setTimeout(() => {}, 5000);\n");
  const env = { ...process.env, CW_NO_AUTO_AGENT: "1", CW_NO_OPEN: "1" };
  for (const name of ["CW_AGENT_COMMAND", "CW_CHECK_PRIVKEY", "CW_DRIVE_PROGRESS"]) delete env[name];
  const cases = [
    [["report", "verify-bundle", "bad.json"], 1],
    [["report", "verify-bundle", "bad.json", "--json"], 1],
    [["check", "--", node, "-e", "process.exit(3)"], 1],
    [["check", "--", node, "-e", ""], 0],
    [["check", "show", "rc-0123456789abcdef"], 1],
    [["-q", "hi"], 2],
    [["check", "--tee", "--", node, "-e", 'setInterval(() => console.log("y"), 1)'], 1],
    [["check", "--tee", "--", node, "beat.js"], 1],
    [["no-such-command"], 1, { closed: "stderr" }],
    // The run is still at work when its progress lines lose their reader.
    [["-q", "hi", "--agent-command", `${node} slow-agent.js`], 1, { closed: "stderr", env: { ...env, CW_DRIVE_PROGRESS: "1" } }],
  ];
  for (const [args, want, options] of cases) {
    const { code, signal, stderr } = await runWithBrokenPipe(args, { cwd, env, ...options });
    assert.equal(signal, null, `cw ${args.join(" ")}: no signal kill`);
    assert.equal(code, want, `cw ${args.join(" ")}: a broken pipe keeps the exit code ${want}, got ${code}\n${stderr}`);
    assert.ok(!stderr.includes("EPIPE"), `cw ${args.join(" ")}: no EPIPE on stderr`);
  }
  const receipts = fs.readdirSync(path.join(cwd, ".cw", "receipts")).map((name) => JSON.parse(fs.readFileSync(path.join(cwd, ".cw", "receipts", name), "utf8")));
  assert.deepEqual(receipts.map((r) => r.exitCode).sort(), [0, 3], "the two checks that ended kept a receipt, the two that were cut off did not");
  const beats = () => fs.statSync(path.join(cwd, "beat"), { throwIfNoEntry: false })?.size;
  const before = beats();
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(beats(), before, "--tee: the command ended with cw");
  return cases.length;
}

async function main() {
  let passed = 0;
  // One --json verb (printJson path) and one human-text verb (raw help
  // write) — the two output shapes a downstream `head` cuts short.
  const cases = [
    ["check", "list", "--json"],
    ["help"],
  ];
  for (const args of cases) {
    // Run each case 3 times: the old crash was an async event, so a single
    // green run could hide a race. All runs must be clean.
    for (let i = 0; i < 3; i++) {
      const { code, signal, stderr } = await runWithBrokenPipe(args);
      const label = `cw ${args.join(" ")} (run ${i + 1})`;
      assert.equal(signal, null, `${label}: no signal kill, got ${signal}`);
      assert.equal(code, 0, `${label}: broken pipe must exit 0, got ${code}\nstderr:\n${stderr}`);
      assert.equal(stderr, "", `${label}: broken pipe must print NOTHING on stderr, got:\n${stderr}`);
      assert.ok(!stderr.includes("EPIPE"), `${label}: no EPIPE stack trace`);
      passed += 1;
    }
  }
  passed += await failuresStayFailures();
  console.log(
    `cli-epipe-smoke: ok (${passed} runs — a reader that goes away early gives no noise and changes no exit code)`
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
