#!/usr/bin/env node
// agent-config-space-path — the builtin agents work when cw is installed
// under a path with a space.
//
// The fault this guards: builtin:<name> was one line of text,
// `node <install path>/scripts/agents/x.js {{input}} {{result}}`, split on
// white space later. Under "/opt/My Tools" or "/mnt/c/Program Files" node
// was asked for "/opt/My", so every builtin agent failed 3 times.
//
// The package is copied to such a folder and run with a fake `claude` on
// PATH: by flag, and found on PATH.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { writeProgram } from "../helpers/program.mjs";
import { tmpDir, tmpWorkspace } from "../helpers/workspace.mjs";

const pluginRoot = path.resolve(import.meta.dirname, "../..");
const tmp = tmpDir("cw-space-path-");
const install = path.join(tmp, "My Tools", "cool-workflow");
for (const name of ["dist", "scripts", "apps", "package.json"]) fs.cpSync(path.join(pluginRoot, name), path.join(install, name), { recursive: true });

const bin = path.join(tmp, "bin");
fs.mkdirSync(bin);
writeProgram(
  bin,
  "claude",
  [
    'const fence = "`".repeat(3);',
    'const result = "# R\\n\\n" + fence + "cw:result\\n" + JSON.stringify({ summary: "s", findings: [], evidence: ["README.md:1"] }) + "\\n" + fence + "\\n";',
    'process.stdin.resume().on("end", () => console.log(JSON.stringify({ type: "result", result, usage: { input_tokens: 1 } })));',
  ].join("\n")
);
const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, CW_HOME: path.join(tmp, "home"), CW_NO_OPEN: "1" };
for (const key of ["CW_AGENT_COMMAND", "CW_AGENT_MODEL", "CW_AGENT_TIMEOUT_MS", "CW_AGENT_STREAM", "CW_NO_STREAM", "CW_NO_AUTO_AGENT"]) delete env[key];

for (const pick of [["-claude"], []]) {
  const repo = tmpWorkspace("cw-space-path-repo-");
  const run = spawnSync(process.execPath, [path.join(install, "dist", "cli.js"), "-q", "q?", ...pick, "--repo", repo, "--json"], { cwd: repo, env, encoding: "utf8", timeout: 100000 });
  const result = JSON.parse(run.stdout);
  assert.equal(result.status, "complete", `${pick[0] || "auto-detect"}: ${result.steps.at(-1).reason}`);
}

// The spawn argv is the same shape as from a path with no space, and a saved
// setup's own args still come last.
const { resolveAgentConfig } = await import(pathToFileURL(path.join(install, "dist/shell/agent-config.js")).href);
const { agentCommandArgv } = await import(pathToFileURL(path.join(install, "dist/core/util/cli-args.js")).href);
const cfg = resolveAgentConfig({ agentCommand: "builtin:codex", agentArgs: ["--more"] }, { CW_HOME: env.CW_HOME, CW_NO_AUTO_AGENT: "1", PATH: "" });
assert.deepEqual(agentCommandArgv(cfg.command, cfg.args), { binary: "node", args: [path.join(install, "scripts/agents/codex-agent.js"), "{{input}}", "{{result}}", "--more"] });

console.log("agent-config-space-path: ok");
