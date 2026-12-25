#!/usr/bin/env node
// agent-wrapper-large-report-smoke — a wrapper's whole JSON report reaches
// CW, also when it is larger than a pipe holds and CW is slow to read.
//
// cw-attest-wrap.js, and claude-p-agent.js with CW_AGENT_STREAM=0, called
// process.exit() right after the write. Node then drops what the pipe has not
// taken: 146 of 600 KB came through, the JSON was cut, CW read no model, no usage
// and no signature. Every other wrapper ends by itself; one of them
// (claude-p-agent.js in its default mode) is run here too. A stub `claude`
// stands in for the real one.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseAgentReport } from "../dist/shell/execution-backend/agent.js";
import { writeProgram } from "./helpers/program.mjs";
import { tmpDir } from "./helpers/workspace.mjs";

const agents = path.resolve(import.meta.dirname, "..", "scripts", "agents");
const work = tmpDir("cw-large-report-");
const input = path.join(work, "input.md");
const result = path.join(work, "result.md");
const manifest = path.join(work, "manifest.json");
fs.writeFileSync(input, "# Worker\n");
fs.writeFileSync(manifest, JSON.stringify({ runId: "r", taskId: "t", inputPath: input, resultPath: result }));

// The usage comes after the long text, as in claude's own report.
writeProgram(work, "claude", `
const usage = { input_tokens: 11, output_tokens: 7 }, big = "x".repeat(600000);
const stream = process.argv.includes("stream-json");
const events = stream ? [{ type: "assistant", message: { model: "m-1", content: [] } }, { type: "result", result: big, usage }] : [{ result: big, model: "m-1", usage }];
process.stdout.write(events.map((e) => JSON.stringify(e) + "\\n").join(""));
`);

/** Run a wrapper and leave its stdout unread for a while. */
function run(args, extraEnv) {
  const env = { ...process.env, ...extraEnv, PATH: `${work}${path.delimiter}${process.env.PATH}` };
  if (!("CW_AGENT_STREAM" in extraEnv)) delete env.CW_AGENT_STREAM;
  delete env.CW_NO_STREAM;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: work, env, stdio: ["ignore", "pipe", "inherit"], timeout: 30000 });
    let stdout = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; }).pause();
    setTimeout(() => child.stdout.resume(), 700);
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout }));
  });
}

const wrapper = path.join(agents, "claude-p-agent.js");
const attest = path.join(agents, "cw-attest-wrap.js");
const key = crypto.generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" });
const cases = {
  "claude-p-agent, stream": [[wrapper, input, result], {}],
  "claude-p-agent, CW_AGENT_STREAM=0": [[wrapper, input, result], { CW_AGENT_STREAM: "0" }],
  "cw-attest-wrap": [[attest, "--manifest", manifest, "--", "claude"], { CW_AGENT_ATTEST_PRIVKEY: key }],
};
for (const [name, [args, env]] of Object.entries(cases)) {
  const { code, stdout } = await run(args, env);
  assert.equal(code, 0, name);
  assert.ok(stdout.length > 600000, `${name}: the whole report arrives (got ${stdout.length} characters)`);
  const report = parseAgentReport(stdout);
  assert.equal(report.model, "m-1", name);
  assert.deepEqual(report.usage, { input_tokens: 11, output_tokens: 7 }, name);
  if (name === "cw-attest-wrap") assert.ok(report.usageSignature, "the signature arrives");
}

// The inner agent's exit code still comes back.
const failed = await run([attest, "--", process.execPath, "-e", "process.exit(7)"], {});
assert.deepEqual(failed, { code: 7, stdout: "" });

console.log("agent-wrapper-large-report-smoke: ok");
