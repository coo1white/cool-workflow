#!/usr/bin/env node

// opencode-agent.js - OpenCode CLI adapter for CW Agent Delegation Drive.
//
// This is a CONFIG wrapper, not a CW runtime dependency. CW spawns this script
// out-of-process; this script spawns `opencode run` out-of-process. Vendor JSONL
// parsing stays here in userland policy.
//
// Contract:
//   argv[2] = {{input}}   worker input.md
//   argv[3] = {{result}}  worker result.md to persist
//
// stdout: one JSON object { model, usage, result } for CW provenance.
// stderr: optional live trace when CW_AGENT_STREAM=1 and attached to a TTY.
//
// NOTE: --dangerously-skip-permissions is used because OpenCode lacks a native
// --read-only or --allowed-tools flag. Nothing else stops a write: CW runs the
// agent with no sandbox. If OpenCode adds a cleaner read-only flag, prefer that
// here.

import path from "node:path";
import {
  buildFailureDetail,
  buildPrompt,
  createRenderer,
  emitReport,
  flushJsonLines,
  parseJsonLines,
  persistStderr,
  recordVendorPid,
  requestedModel,
  spawnVendor,
  writeResult
} from "./agent-adapter-core.mjs";

const inputPath = process.argv[2];
const resultPath = process.argv[3];
if (!inputPath || !resultPath) {
  process.stderr.write("usage: opencode-agent.js <inputPath> <resultPath>  (CW substitutes {{input}} {{result}})\n");
  process.exit(2);
}

// Same runner serves both `opencode` (provider default model) and `deepseek`
// (DeepSeek via opencode). The variant sets CW_OPENCODE_LABEL + CW_OPENCODE_MODEL;
// see deepseek-agent.js. Unset = plain opencode, unchanged behavior.
const label = process.env.CW_OPENCODE_LABEL || "opencode";
// cw --agent-model wins over that variable.
const askedModel = requestedModel(process.env.CW_OPENCODE_MODEL);

const prompt = buildPrompt(inputPath);
const render = createRenderer({ env: process.env, stderr: process.stderr, label });
const transcriptPath = path.join(path.dirname(resultPath), "transcript.md");
const state = {
  provider: label,
  buffer: "",
  // opencode --format json carries NO model field; record the model we asked for.
  model: askedModel || undefined,
  usage: undefined,
  textFragments: [],
  finalResult: undefined,
  lastMessageId: undefined,
  lastMessageText: "",
  renderer: render
};
let childStderr = "";

// opencode (>=1.x) --format json emits JSONL events of shape { type, part }:
//   type:"text"        -> part.text         assistant text, grouped by part.messageID
//   type:"step_finish" -> part.tokens       { input, output, ... } per step
//   type:"error"       -> error.data.message why the run failed (an API error,
//                         a blocked host); kept so a failed hop names its reason
// The final answer is the LAST message's text (earlier "text" parts are mid-run
// narration). Older opencode shapes (ev.result / ev.text / ev.delta) are still
// accepted as a fallback so the wrapper is not pinned to one CLI version.
function recordJsonLine(line) {
  let ev;
  try {
    ev = JSON.parse(line);
  } catch {
    state.invalidJson = true;
    return;
  }
  const part = ev && typeof ev.part === "object" && ev.part ? ev.part : {};
  if (ev && ev.type === "error" && ev.error && typeof ev.error === "object") {
    const data = ev.error.data && typeof ev.error.data === "object" ? ev.error.data : {};
    const reason = [ev.error.name, data.message || ev.error.message].filter((v) => typeof v === "string" && v).join(": ");
    if (reason) state.errorText = reason;
    return;
  }

  if (ev.type === "text" && typeof part.text === "string") {
    const mid = typeof part.messageID === "string" ? part.messageID : "";
    if (mid !== state.lastMessageId) {
      state.lastMessageId = mid;
      state.lastMessageText = "";
    }
    state.lastMessageText += (state.lastMessageText ? "\n" : "") + part.text;
    if (part.text.trim()) state.textFragments.push(part.text);
    return;
  }

  if (ev.type === "step_finish" && part.tokens && typeof part.tokens === "object") {
    state.usage = state.usage || { input_tokens: 0, output_tokens: 0 };
    state.usage.input_tokens += Number(part.tokens.input) || 0;
    state.usage.output_tokens += Number(part.tokens.output) || 0;
    return;
  }

  // Fallback: older opencode JSON shapes (single result object / delta stream).
  if (ev.result && typeof ev.result === "string") {
    state.finalResult = ev.result;
    return;
  }
  const legacy = typeof ev.text === "string" ? ev.text : (ev.delta ? (typeof ev.delta === "string" ? ev.delta : ev.delta.text) : undefined);
  if (typeof legacy === "string" && legacy.trim()) state.textFragments.push(legacy);
}

render.action(`${label}: reading the repo…`);

// The prompt goes to `opencode run` on STDIN, never as an argument: Linux
// takes at most 131072 bytes in one argument (macOS about 1 MB for all of
// them), and a Verdict prompt, which carries every earlier result, passes that
// on real runs (spawn E2BIG). With no positional message, `opencode run` takes
// the whole piped stdin as the message.
// --model (provider/model, e.g. deepseek/deepseek-v4-flash) is added only when a
// variant requests it; otherwise opencode uses its configured default model.
const args = [
  "run",
  "--format",
  "json",
  "--dangerously-skip-permissions",
  ...(askedModel ? ["--model", askedModel] : [])
];

const child = spawnVendor("opencode", "opencode", args, {
  stdio: ["pipe", "pipe", "pipe"],
  shell: false
}, resultPath, () => render.finishLive());
// An opencode that exits before reading all of stdin gives EPIPE here; its
// exit code and stderr are what the close handler below reports.
child.stdin.on("error", () => {});
child.stdin.end(prompt);
// Record the vendor PID so cw can reap this opencode process (also used by the
// deepseek wrapper, which re-exports this file) if it SIGKILLs the wrapper on a
// timeout (see agent-adapter-core recordVendorPid).
recordVendorPid(child);

child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  parseJsonLines("opencode", chunk, state, recordJsonLine);
});

// Capture opencode's own stderr (do NOT inherit) so it can never corrupt the live region.
child.stderr.setEncoding("utf8");
child.stderr.on("data", (chunk) => {
  childStderr = (childStderr + chunk).slice(-65536); // the end, where the reason is
});

child.on("error", (error) => {
  render.finishLive();
  persistStderr(resultPath, `opencode spawn failed: ${error.message}`);
  process.stderr.write(`opencode spawn failed: ${error.message}\n`);
  process.exit(1);
});

child.on("close", (code) => {
  flushJsonLines("opencode", state, recordJsonLine);
  render.finishLive();
  render.writeTranscript(transcriptPath);
  if (code !== 0) {
    // opencode's real failure reason is often only in the JSONL text/result
    // fragments already parsed into `state`, not in raw OS-level stderr.
    const partial = state.errorText || state.finalResult || state.lastMessageText || state.textFragments.join("\n\n");
    const detail = buildFailureDetail({ label: "opencode", code, childStderr: childStderr.trim(), partialText: partial });
    persistStderr(resultPath, detail);
    process.stderr.write(`${detail}\n`);
    process.exit(code === null ? 1 : code);
  }
  // opencode can report a failed run as a { type: "error" } event and still
  // exit 0, sometimes after mid-run text. That text is not a result: fail
  // closed with the event's reason, write no result.md, emit no report.
  if (state.errorText) {
    const detail = `opencode reported an error (exit 0): ${state.errorText}`;
    persistStderr(resultPath, childStderr.trim() ? `${detail}\n${childStderr.trim()}` : detail);
    process.stderr.write(`${detail}\n`);
    process.exit(1);
  }
  if (state.invalidJson) {
    const detail = "opencode --format json produced a non-JSONL stdout line - refusing to trust the result";
    persistStderr(resultPath, childStderr.trim() || detail);
    process.stderr.write(`${detail}\n`);
    process.exit(1);
  }

  const resultText = state.finalResult || state.lastMessageText || state.textFragments.join("\n\n");
  if (!resultText.trim()) {
    const detail = "opencode produced no result text - refusing to fabricate a result";
    persistStderr(resultPath, childStderr.trim() || detail);
    process.stderr.write(`${detail}\n`);
    process.exit(1);
  }

  try {
    writeResult(resultPath, resultText);
  } catch (error) {
    persistStderr(resultPath, `opencode produced no final result: ${error.message}`);
    process.stderr.write(`opencode produced no final result: ${error.message}\n`);
    process.exit(1);
  }

  emitReport(state.model, state.usage, resultText);
});
