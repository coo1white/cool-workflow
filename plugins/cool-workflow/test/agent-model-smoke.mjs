#!/usr/bin/env node
// agent-model-smoke — `--agent-model NAME` reaches the vendor CLI of every
// shipped wrapper.
//
// The fault this guards: no builtin template held {{model}} and no wrapper
// read the name, so `cw -q ... -claude --agent-model opus` started claude
// with no model and said nothing. A PATH stand-in for each vendor writes down
// its argv, so no login and no real agent is needed. Checks, for every
// builtin in builtin-templates.json:
//   1. with no model set, the vendor's argv is word for word what it was;
//   2. --agent-model adds the vendor's own model flag and nothing else;
//   3. --agent-model wins over the wrapper's own CW_<VENDOR>_MODEL;
// and that a found (not named) agent gets it too, that codex's report names
// the model asked for, and that a whole `cw -q` run passes it on.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { resolveAgentConfig } from "../dist/shell/agent-config.js";
import { parseAgentReport, runAgent } from "../dist/shell/execution-backend/agent.js";
import { cw } from "./helpers/cw.mjs";
import { writeProgram } from "./helpers/program.mjs";
import { tmpDir, tmpWorkspace } from "./helpers/workspace.mjs";

const agentsDir = path.resolve(import.meta.dirname, "..", "scripts", "agents");
const templates = JSON.parse(fs.readFileSync(path.join(agentsDir, "builtin-templates.json"), "utf8")).templates;

const OPENCODE = ["run", "--format", "json", "--dangerously-skip-permissions"];
const CLAUDE = ["-p", "--output-format", "stream-json", "--verbose", "--allowedTools", "Read,Grep,Glob"];
const CODEX = ["exec", "--json", "-c", "model_reasoning_effort=low", "--output-last-message", "<file>", "--sandbox", "read-only"];
const GROK = ["-p", "<prompt>", "--output-format", "json", "--no-auto-update"];
const muse = (model) => ["exec", "--json", "--prompt-file", "<file>", "--model", model, "--reasoning-effort", "low", "--workspace", "<cwd>", "--approval-mode", "never"];
// builtin -> the CLI it runs, its own model variable, its argv with no model
// set, and its argv when a model is asked for.
const VENDORS = {
  claude: { cli: "claude", plain: CLAUDE, asked: (m) => [...CLAUDE, "--model", m] },
  codex: { cli: "codex", plain: [...CODEX, "--color", "never", "-"], asked: (m) => [...CODEX, "--model", m, "--color", "never", "-"] },
  gemini: { cli: "opencode", own: "CW_GEMINI_MODEL", plain: [...OPENCODE, "--model", "google/gemini-3.7-flash"], asked: (m) => [...OPENCODE, "--model", m] },
  "gemini-cli": { cli: "gemini", plain: ["--output-format", "stream-json", "--approval-mode", "plan"], asked: (m) => ["--output-format", "stream-json", "--approval-mode", "plan", "--model", m] },
  opencode: { cli: "opencode", own: "CW_OPENCODE_MODEL", plain: OPENCODE, asked: (m) => [...OPENCODE, "--model", m] },
  deepseek: { cli: "opencode", own: "CW_DEEPSEEK_MODEL", plain: [...OPENCODE, "--model", "deepseek/deepseek-v4-flash"], asked: (m) => [...OPENCODE, "--model", m] },
  muse: { cli: "muse", own: "CW_MUSE_MODEL", plain: muse("muse-spark-1.3-contributor"), asked: muse },
  copilot: { cli: "copilot", own: "CW_COPILOT_MODEL", plain: ["-p", "<prompt>", "--allow-all-tools"], asked: (m) => ["-p", "<prompt>", "--allow-all-tools", "--model", m] },
  antigravity: { cli: "agy", plain: ["-p", "<prompt>"], asked: (m) => ["-p", "<prompt>", "--model", m] },
  grok: { cli: "grok", own: "CW_GROK_MODEL", plain: GROK, asked: (m) => [...GROK, "-m", m] },
};
assert.deepEqual(Object.keys(VENDORS).sort(), Object.keys(templates).sort(), "every shipped builtin is checked here");

// One stand-in for all: writes its argv down. codex also leaves its last
// message, so its report can be read; the others fail, which is enough here.
const bin = tmpDir("cw-agent-model-bin-");
const log = path.join(bin, "argv.jsonl");
for (const cli of new Set(Object.values(VENDORS).map((v) => v.cli))) {
  writeProgram(bin, cli, `
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + "\\n");
const last = args.indexOf("--output-last-message");
if (last < 0) process.exit(9);
fs.writeFileSync(args[last + 1], "answer");
`);
}
const argvLog = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);

for (const key of Object.keys(process.env)) if (/^CW_|^CODEX_/.test(key)) delete process.env[key];
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
const workerDir = tmpDir("cw-agent-model-work-");
process.env.CW_HOME = path.join(workerDir, "home");
process.env.CODEX_HOME = path.join(workerDir, "codex"); // no config.toml: no model to fall back on
const inputPath = path.join(workerDir, "input.md");
fs.writeFileSync(inputPath, "marker-model-7\n");

async function start(args, env = {}) {
  fs.rmSync(log, { force: true });
  Object.assign(process.env, env);
  try {
    const outcome = await runAgent(resolveAgentConfig(args), {
      runId: "r", taskId: "t", phase: "Map", workerId: "w", workerDir, inputPath, resultPath: path.join(workerDir, "result.md"), prompt: "", cwd: workerDir, priorResults: [], streamStderr: false,
    });
    const calls = argvLog();
    assert.equal(calls.length, 1, `one vendor start for ${JSON.stringify(args)}: ${outcome.reason}`);
    const words = calls[0].map((w) => (w.includes("marker-model-7") ? "<prompt>" : fs.realpathSync(workerDir) === w ? "<cwd>" : path.isAbsolute(w) ? "<file>" : w));
    return { words, outcome };
  } finally {
    for (const key of Object.keys(env)) delete process.env[key];
  }
}

for (const [name, vendor] of Object.entries(VENDORS)) {
  const agent = { "agent-command": `builtin:${name}` };
  assert.deepEqual((await start(agent)).words, vendor.plain, `${name}: no model set, the same argv as ever`);
  assert.deepEqual((await start({ ...agent, "agent-model": "m-1" })).words, vendor.asked("m-1"), `${name}: --agent-model reaches the vendor`);
  if (vendor.own) {
    assert.deepEqual((await start(agent, { [vendor.own]: "own-1" })).words, vendor.asked("own-1"), `${name}: ${vendor.own} still works`);
    assert.deepEqual((await start({ ...agent, "agent-model": "m-1" }, { [vendor.own]: "own-1" })).words, vendor.asked("m-1"), `${name}: --agent-model wins over ${vendor.own}`);
  }
}
console.log("every builtin: argv with and without --agent-model OK");

// An agent found on PATH, not named: the first one is claude.
assert.deepEqual((await start({})).words, VENDORS.claude.plain, "found on PATH: no made-up model name is passed");
assert.deepEqual((await start({ "agent-model": "m-1" })).words, VENDORS.claude.asked("m-1"), "found on PATH: --agent-model is passed");

// codex names no model in its output: the report has the one asked for.
assert.equal(parseAgentReport((await start({ "agent-command": "builtin:codex", "agent-model": "m-1" })).outcome.stdout).model, "m-1");

// A whole `cw -q`: the run stops (the stand-in fails), each start had the model.
{
  const repo = tmpWorkspace("cw-agent-model-repo-");
  spawnSync("git", ["init", "-q"], { cwd: repo });
  fs.rmSync(log, { force: true });
  const r = cw(["-q", "q?", "-claude", "--agent-model", "m-1", "--json"], { cwd: repo, env: { ...process.env, CW_NO_AUTO_AGENT: "1", CW_NO_OPEN: "1" } });
  assert.equal(r.status, 2, r.stderr);
  const calls = argvLog();
  assert.ok(calls.length > 0, "claude was started");
  for (const args of calls) assert.deepEqual(args, VENDORS.claude.asked("m-1"), "cw -q -claude --agent-model m-1");
}

console.log("agent-model-smoke: ok");
