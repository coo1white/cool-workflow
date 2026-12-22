#!/usr/bin/env node
// agent-stderr-reason-smoke — a failed agent's own words reach the person
// (docs/reference.md, "Resume a run").
//
// Any CW_AGENT_COMMAND that exits non-zero has the tail of its stderr kept
// at <workerDir>/logs/agent-stderr.log, with secrets redacted, and never
// over a log the wrapper wrote itself. The recorded `reason` and the --json payload keep
// their bytes: the stderr text is in the log only, and the --json `hint`
// names the log's path (2026-11-03). On a terminal, the parked summary
// shows `Why:` (the reason, the log's last line, the log's path) and
// ends with `Next: cw --resume --run <id>`.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import * as pipelineCliModule from "../dist/shell/commands/pipeline-cli.js";
import { persistStderr } from "../scripts/agents/agent-adapter-core.mjs";
import { writeProgram } from "./helpers/program.mjs";
import { tmpDir } from "./helpers/workspace.mjs";

const pluginRoot = path.resolve(import.meta.dirname, "..");
const cwBin = path.join(pluginRoot, "scripts", "cw.js");
const work = tmpDir("cw-agent-stderr-");

function stub(name, lines) {
  const file = path.join(work, name);
  fs.writeFileSync(file, lines.join("\n"), "utf8");
  return file;
}

const failing = stub("fail.js", [
  'process.stderr.write("Authorization: Bearer made-up-key-77\\nOTHER_API_KEY=made-up-key-88\\nENOTFOUND api.example.test marker-5c1 token=abcdef1234567890\\n");',
  "process.exit(3);",
]);
const wrapperLike = stub("wrapper-like.js", [
  'const fs = require("fs"); const path = require("path");',
  'const dir = path.join(path.dirname(process.argv[3]), "logs");',
  "fs.mkdirSync(dir, { recursive: true });",
  'fs.writeFileSync(path.join(dir, "agent-stderr.log"), "written by the wrapper\\n");',
  'process.stderr.write("raw stderr that must not replace it\\n");',
  "process.exit(1);",
]);

function repo(name) {
  const dir = path.join(work, name);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "README.md"), "# target\n", "utf8");
  spawnSync("git", ["init", "-q"], { cwd: dir });
  return dir;
}

function run(dir, agent) {
  const env = { ...process.env, CW_AGENT_COMMAND: `node ${agent} {{input}} {{result}}`, CW_NO_AUTO_AGENT: "1", CW_NO_OPEN: "1" };
  for (const key of ["CW_AGENT_ENDPOINT", "CW_AGENT_STREAM", "CW_DRIVE_PROGRESS"]) delete env[key];
  const child = spawnSync(process.execPath, [cwBin, "-q", "How does routing work?", "--json"], { cwd: dir, env, encoding: "utf8", timeout: 120000 });
  // Every run here parks: a stopped run exits 2 (0.4.3), with its JSON on stdout.
  assert.equal(child.status, 2, `cw -q exits 2 on a parked run (stderr: ${child.stderr})`);
  return { child, result: JSON.parse(child.stdout) };
}

function logs(result) {
  const workers = path.join(path.dirname(result.statePath), "workers");
  return fs.readdirSync(workers)
    .map((name) => path.join(workers, name, "logs", "agent-stderr.log"))
    .filter((file) => fs.existsSync(file))
    .map((file) => fs.readFileSync(file, "utf8"));
}

try {
  // 1. Concurrent (batch) path: the default Map + Assess round.
  {
    const { child, result } = run(repo("batch"), failing);
    assert.equal(result.status, "parked");
    const park = result.steps.filter((step) => step.status === "parked").pop();
    assert.match(park.reason, /^agent hop failed: (?:map|assess):[a-z-]+: failed \(exit 3\) \(attempt 3\/3\)$/, "the recorded reason keeps its bytes");
    assert.ok(!child.stdout.includes("marker-5c1"), "the --json payload does not carry the stderr text");
    const shown = result.hint.match(/^a worker failed and stopped after its retries\. What the agent said is in (\S+) — fix the cause, then run: cw --resume --run (\S+)$/);
    assert.ok(shown, `the hint names the log: ${result.hint}`);
    assert.equal(shown[2], result.runId);
    assert.match(shown[1], /^\.cw[\\/]runs[\\/][^\\/]+[\\/]workers[\\/][^\\/]+[\\/]logs[\\/]agent-stderr\.log$/, "a path relative to where cw ran");
    assert.ok(fs.readFileSync(path.join(work, "batch", shown[1]), "utf8").includes("marker-5c1"), "the named file holds the agent's words");
    const found = logs(result);
    assert.ok(found.length > 0, "a failed worker has logs/agent-stderr.log");
    assert.ok(found.every((text) => text.includes("ENOTFOUND api.example.test marker-5c1")), "the log keeps the agent's own words");
    assert.ok(found.every((text) => !text.includes("abcdef1234567890") && text.includes("[REDACTED]")), "a token in stderr is redacted");
    assert.ok(found.every((text) => !text.includes("made-up-key")), "nor is a key in a header or a NAME_API_KEY= pair kept (every shape: redact-secrets.test.mjs)");
    console.log("agent-stderr: concurrent path keeps the reason in the log OK");
  }

  // 2. A log the wrapper wrote is never replaced.
  {
    const { result } = run(repo("wrapper"), wrapperLike);
    const found = logs(result);
    assert.ok(found.length > 0 && found.every((text) => text === "written by the wrapper\n"), "the wrapper's own log wins");
    console.log("agent-stderr: the wrapper's own log is kept OK");
  }

  // 3. The terminal summary for a parked run: Why:, then one Next:.
  {
    const { formatQuickstartHuman } = pipelineCliModule;
    const { result } = run(repo("summary"), failing);
    const text = formatQuickstartHuman(result).replace(/\x1b\[[0-9;]*m/g, "");
    const lines = text.split("\n");
    assert.match(text, /\n {2}Why: agent hop failed: (?:map|assess):[a-z-]+: failed \(exit 3\) \(attempt 3\/3\)\n {7}ENOTFOUND api\.example\.test marker-5c1 toke\*\*\*\[REDACTED\]\n {7}All of it: \S+agent-stderr\.log\n/, "Why: names the reason, the agent's last line, then the log");
    assert.equal(lines[lines.length - 1], `  Next: cw --resume --run ${result.runId}`, "the last line is the one resume command");
    assert.equal(lines[1], "  ! Status: parked — 0/14 workers", "the run-wide count says it counts workers, not a phase");
    assert.ok(!text.includes("Try: cw report --show"), "one Next, not a second Try");
    console.log("agent-stderr: parked terminal summary shows Why and Next OK");
  }

  // 4. A long stderr is cut at the front. The reason is at its end, and it
  // must stay the log's last line, which `Why:` shows; a wrapper used to keep
  // the start, and both logs ended in the cut note.
  {
    const long = stub("long.js", ['process.stderr.write("progress line\\n".repeat(1000) + "the true reason\\n");', "process.exitCode = 1;"]);
    const text = pipelineCliModule.formatQuickstartHuman(run(repo("long"), long).result);
    assert.match(text, /\n {7}the true reason\n/, "Why: shows the last line of a long stderr");
    persistStderr(path.join(work, "wrapped", "result.md"), `${"progress line\n".repeat(1000)}the true reason\n`);
    const kept = fs.readFileSync(path.join(work, "wrapped", "logs", "agent-stderr.log"), "utf8");
    assert.match(kept, /^\[cut to the last 4096 of 14015 characters\]\n/, "a wrapper's log says it was cut");
    assert.ok(kept.endsWith("\nthe true reason\n") && kept.length < 4200, "and ends in the reason");
    // Each wrapper also held only the first megabyte of what the vendor wrote.
    const agents = path.join(pluginRoot, "scripts", "agents");
    const bin = path.join(work, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(work, "wrapped", "input.md"), "# Worker\n");
    for (const [wrapper, cli, env] of [["claude-p", "claude"], ["claude-p", "claude", { CW_AGENT_STREAM: "0" }], ["codex", "codex"], ["gemini", "gemini"], ["opencode", "opencode"], ["copilot", "copilot"], ["antigravity", "agy"], ["grok", "grok"], ["muse", "muse"]]) {
      fs.rmSync(path.join(work, "wrapped", "logs"), { recursive: true });
      writeProgram(bin, cli, 'process.stderr.write("progress line\\n".repeat(100000) + "the true reason\\n"); process.exitCode = 1;');
      const child = spawnSync(process.execPath, [path.join(agents, `${wrapper}-agent.js`), path.join(work, "wrapped", "input.md"), path.join(work, "wrapped", "result.md")], { env: { ...process.env, CW_AGENT_STREAM: "", CW_NO_STREAM: "", ...env, PATH: `${bin}${path.delimiter}${process.env.PATH}` }, stdio: "ignore", timeout: 60000 });
      assert.equal(child.status, 1, cli);
      assert.ok(fs.readFileSync(path.join(work, "wrapped", "logs", "agent-stderr.log"), "utf8").endsWith("\nthe true reason\n"), `${wrapper} ${JSON.stringify(env ?? {})}: over a megabyte of stderr, the reason is kept`);
    }
    console.log("agent-stderr: a long stderr keeps its last line OK");
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}

console.log("agent-stderr-reason-smoke: ok");
