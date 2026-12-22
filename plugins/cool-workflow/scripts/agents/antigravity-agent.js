#!/usr/bin/env node

// antigravity-agent.js - Google Antigravity CLI adapter for CW Agent
// Delegation Drive (beta: no real login has been checked with it yet).
//
// CONFIG wrapper, not a CW runtime dependency: CW spawns this out-of-
// process; this spawns `agy` out-of-process. argv[2]/argv[3] are the
// worker input.md / result.md ({{input}}/{{result}}). stdout: one JSON
// { model, usage, result }. stderr: live trace only under CW_AGENT_STREAM=1.
//
// Flags, from Google's own codelab (codelabs.developers.google.com/
// antigravity-cli-hands-on, read 2026-11-04): `-p <prompt>` runs one prompt
// and exits. `--model <slug>` (antigravity.google/docs/cli/headless, read
// 2026-12-22) only when cw was given --agent-model; an unknown name fails, agy
// does not fall back. With none, agy uses the model set in its own config and
// the report names no model (CW records `unreported`).
//
// The answer is agy's whole plain stdout. A non-zero exit or an empty
// answer fails closed (no result.md). The prompt is an argument, so a prompt
// past the system's limit for one argument (Linux: 131072 bytes) fails at the
// spawn with E2BIG, written to logs/agent-stderr.log: a failed hop, never a
// cut prompt.

import path from "node:path";
import {
  buildPrompt,
  createRenderer,
  finishPlainTextRun,
  persistStderr,
  recordVendorPid,
  requestedModel,
  spawnVendor
} from "./agent-adapter-core.mjs";

const inputPath = process.argv[2];
const resultPath = process.argv[3];
if (!inputPath || !resultPath) {
  process.stderr.write("usage: antigravity-agent.js <inputPath> <resultPath>  (CW substitutes {{input}} {{result}})\n");
  process.exit(2);
}

const render = createRenderer({ env: process.env, stderr: process.stderr, label: "antigravity" });
const transcriptPath = path.join(path.dirname(resultPath), "transcript.md");
const askedModel = requestedModel();
const args = ["-p", buildPrompt(inputPath), ...(askedModel ? ["--model", askedModel] : [])];
let stdoutText = "";
let childStderr = "";

render.action("agy: running…");
const child = spawnVendor("antigravity", "agy", args, { stdio: ["ignore", "pipe", "pipe"], shell: false }, resultPath, () => render.finishLive());
recordVendorPid(child);

child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  stdoutText += chunk;
  render.text(chunk);
});

child.stderr.setEncoding("utf8");
child.stderr.on("data", (chunk) => {
  childStderr = (childStderr + chunk).slice(-65536); // the end, where the reason is
});

child.on("error", (error) => {
  render.finishLive();
  persistStderr(resultPath, `antigravity spawn failed: ${error.message}`);
  process.stderr.write(`antigravity spawn failed: ${error.message}\n`);
  process.exit(1);
});

child.on("close", (code) => {
  render.finishLive();
  render.writeTranscript(transcriptPath);
  finishPlainTextRun({ label: "antigravity", code, stdoutText, childStderr, resultPath, model: askedModel || undefined });
});
