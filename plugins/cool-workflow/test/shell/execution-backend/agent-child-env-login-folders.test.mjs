#!/usr/bin/env node
// agent-child-env-login-folders — the agent gets the XDG folder variables, so
// a CLI that keeps its login there finds it in a worker too.
//
// The fault this guards: with XDG_DATA_HOME or XDG_CONFIG_HOME set, an agent
// CLI worked by hand but not under `cw -q`: CW gave it HOME alone, so it looked
// in the default folder and said it was not signed in. The stub here is such a
// CLI: it reads its login from $XDG_DATA_HOME and will not work without it.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { buildAgentChildEnv, runAgent } from "../../../dist/shell/execution-backend/agent.js";
import { tmpDir } from "../../helpers/workspace.mjs";

const work = tmpDir("cw-login-folders-");
const folders = {};
for (const name of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"]) folders[name] = path.join(work, name);
fs.mkdirSync(path.join(folders.XDG_DATA_HOME, "stub"), { recursive: true });
fs.writeFileSync(path.join(folders.XDG_DATA_HOME, "stub", "auth.json"), "{}");

const stub = path.join(work, "stub.cjs");
fs.writeFileSync(stub, `
const fs = require("node:fs"), path = require("node:path");
const data = process.env.XDG_DATA_HOME || path.join(process.env.HOME, ".local", "share");
if (!fs.existsSync(path.join(data, "stub", "auth.json"))) { console.error("not signed in"); process.exit(1); }
fs.writeFileSync(process.argv[2], "# Result\\n");
`);

Object.assign(process.env, folders, { HOME: work, XDG_RUNTIME_DIR: "/run/user/1", GITHUB_TOKEN: "no", XAI_API_KEY: "no" });
const job = { runId: "r", taskId: "map:a", phase: "map", workerId: "w", workerDir: work, inputPath: path.join(work, "input.md"), resultPath: path.join(work, "result.md"), prompt: "p", cwd: work, priorResults: [], streamStderr: false };
const outcome = await runAgent({ command: process.execPath, args: [stub, "{{result}}"], source: "flag" }, job);
assert.equal(outcome.ok, true, `the agent finds its login: ${outcome.reason}`);

const env = buildAgentChildEnv();
for (const [name, folder] of Object.entries(folders)) assert.equal(env[name], folder);
// Folders only: no socket folder, and no key under a name CW does not know.
for (const name of ["XDG_RUNTIME_DIR", "GITHUB_TOKEN", "XAI_API_KEY"]) assert.equal(env[name], undefined, `${name} is not passed on`);
assert.deepEqual(buildAgentChildEnv({ PATH: "/bin", HOME: "/h" }), { PATH: "/bin", HOME: "/h" }, "an unset one stays unset");

console.log("agent-child-env-login-folders: ok");
