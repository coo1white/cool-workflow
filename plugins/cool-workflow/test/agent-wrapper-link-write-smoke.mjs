#!/usr/bin/env node
// agent-wrapper-link-write-smoke — a wrapper never writes through a link the
// agent left in the worker folder (docs/reference.md, "State safety").
//
// The fault this guards: an agent CLI holds its model in a sandbox that may
// write only in the project, and the worker folder is in the project. A link
// is allowed there, wherever it points. The wrapper is outside the sandbox,
// and wrote the model's own text through that link to any file of the user.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRenderer } from "../scripts/agents/agent-adapter-core.mjs";
import { runAgent } from "../dist/shell/execution-backend/agent.js";
import { tmpDir } from "./helpers/workspace.mjs";
import { writeProgram } from "./helpers/program.mjs";

const agents = path.resolve(import.meta.dirname, "..", "scripts", "agents");
const KEEP = "the user's own file\n";

function setUp() {
  const dir = tmpDir("cw-link-write-");
  const outside = path.join(dir, "outside.txt");
  const worker = path.join(dir, "worker");
  fs.mkdirSync(path.join(worker, "logs"), { recursive: true });
  fs.writeFileSync(outside, KEEP);
  fs.writeFileSync(path.join(worker, "input.md"), "# Worker\n");
  return { dir, outside, worker };
}
// What a stand-in vendor runs first: put links to the outside file in the worker folder.
const plant = ({ worker, outside }) => ["result.md", "transcript.md", "logs/agent-stderr.log"]
  .map((name) => `require("node:fs").symlinkSync(${JSON.stringify(outside)}, ${JSON.stringify(path.join(worker, name))});`).join("\n");

const VENDORS = [
  { name: "claude", wrapper: "claude-p-agent.js", ok: 'process.stdout.write(JSON.stringify({ type: "result", result: "ANSWER" }) + "\\n");' },
  { name: "claude", wrapper: "claude-p-agent.js", env: { CW_AGENT_STREAM: "0" }, ok: 'process.stdout.write(JSON.stringify({ type: "result", result: "ANSWER" }));' },
  { name: "codex", wrapper: "codex-agent.js", ok: 'const a = process.argv; require("node:fs").writeFileSync(a[a.indexOf("--output-last-message") + 1], "ANSWER");' },
  { name: "copilot", wrapper: "copilot-agent.js", ok: 'process.stdout.write("ANSWER");' },
];

for (const vendor of VENDORS) {
  for (const failing of [false, true]) {
    const at = setUp();
    writeProgram(at.dir, vendor.name, `${plant(at)}\n${failing ? 'process.stderr.write("AGENT WORDS\\n"); process.exitCode = 1;' : vendor.ok}`);
    const env = { ...process.env, PATH: `${at.dir}${path.delimiter}${process.env.PATH}` };
    delete env.CW_AGENT_STREAM;
    delete env.CW_NO_STREAM;
    const child = spawnSync(process.execPath, [path.join(agents, vendor.wrapper), path.join(at.worker, "input.md"), path.join(at.worker, "result.md")], { cwd: at.worker, env: { ...env, ...vendor.env }, encoding: "utf8", timeout: 30000 });
    assert.equal(child.status, failing ? 1 : 0, child.stderr);
    assert.equal(fs.readFileSync(at.outside, "utf8"), KEEP, `${vendor.name} (${failing ? "failed" : "ok"}): the file outside is not touched`);
    const [written, want] = failing ? ["logs/agent-stderr.log", "AGENT WORDS\n"] : ["result.md", "ANSWER"];
    assert.ok(fs.lstatSync(path.join(at.worker, written)).isFile(), `${vendor.name}: ${written} is a file of its own`);
    assert.equal(fs.readFileSync(path.join(at.worker, written), "utf8"), want);
  }
}

// A link in place of a folder: the worker folder (nothing is written) and its logs/ (the link is removed).
for (const [vendor, failing, folder] of [[VENDORS[0], false, ""], [VENDORS[0], true, ""], [VENDORS[2], false, ""], [VENDORS[2], true, "logs"], [VENDORS[3], true, "logs"]]) {
  const at = setUp();
  const other = path.join(at.dir, "other");
  const place = path.join(at.worker, folder);
  const names = ["result.md", "transcript.md", "agent-stderr.log", "logs/agent-stderr.log"];
  fs.mkdirSync(path.join(other, "logs"), { recursive: true });
  for (const name of names) fs.writeFileSync(path.join(other, name), KEEP);
  const swap = `const fs = require("node:fs"); fs.renameSync(${JSON.stringify(place)}, ${JSON.stringify(path.join(at.dir, "moved"))}); fs.symlinkSync(${JSON.stringify(other)}, ${JSON.stringify(place.replace(/\/$/, ""))});`;
  writeProgram(at.dir, vendor.name, `${vendor.name === "codex" ? vendor.ok : ""}\n${swap}\n${failing ? 'process.stderr.write("AGENT WORDS\\n"); process.exitCode = 1;' : vendor.name === "codex" ? "" : vendor.ok}`);
  const env = { ...process.env, PATH: `${at.dir}${path.delimiter}${process.env.PATH}` };
  const child = spawnSync(process.execPath, [path.join(agents, vendor.wrapper), path.join(at.worker, "input.md"), path.join(at.worker, "result.md")], { cwd: at.dir, env, encoding: "utf8", timeout: 30000 });
  assert.equal(child.status, 1, `${vendor.name}: a swapped folder or a failed agent is a failed try`);
  if (!folder && !failing && vendor.name === "claude") assert.match(child.stderr, /^[^\n]*the worker folder was swapped while the agent ran; refusing to write there\n$/, "one line says why");
  for (const name of names) assert.equal(fs.readFileSync(path.join(other, name), "utf8"), KEEP, `${vendor.name}, ${folder || "worker folder"} swapped: ${name} outside is not touched`);
  if (folder) assert.equal(fs.readFileSync(path.join(at.worker, "logs", "agent-stderr.log"), "utf8"), "AGENT WORDS\n");
}

// CW's own copy of the log, for an agent command that is no shipped wrapper. The link points to a name not there yet.
{
  const at = setUp();
  const fresh = path.join(at.dir, "not-there-yet.txt");
  const code = `require("node:fs").symlinkSync(${JSON.stringify(fresh)}, "logs/agent-stderr.log"); process.stderr.write("AGENT WORDS\\n"); process.exitCode = 1;`;
  await runAgent({ command: process.execPath, args: ["-e", code], source: "flag" }, {
    runId: "r", taskId: "t", phase: "p", workerId: "w", workerDir: at.worker, cwd: at.worker, prompt: "x",
    inputPath: path.join(at.worker, "input.md"), resultPath: path.join(at.worker, "result.md"), priorResults: [], streamStderr: false,
  });
  assert.ok(!fs.existsSync(fresh), "CW writes no file through the link");
}

// The terminal claim file has a name anyone can work out, in the shared temp folder.
{
  const at = setUp();
  const claim = path.join(at.dir, "cw-drive-tty-1.claim");
  fs.symlinkSync(at.outside, claim);
  const render = createRenderer({ env: { CW_DRIVE_TTY_CLAIM: claim }, stderr: { isTTY: true, columns: 80, write() {} } });
  render.action("working");
  render.finishLive();
  assert.equal(fs.readFileSync(at.outside, "utf8"), KEEP, "the claim file is not written through a link");
}

console.log("agent-wrapper-link-write-smoke: ok");
