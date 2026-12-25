#!/usr/bin/env node

// claude-p-agent.js — EXAMPLE operator agent config for CW Agent Delegation Drive.
//
// This is a CONFIG, NOT a CW dependency: CW spawns it out-of-process (argv-style,
// shell:false, cwd = the target repo) and records its attested output; the model
// runs in claude's process, never in CW.
//
// It fulfills ONE worker: read the worker's input.md ({{input}}), delegate the
// analysis to headless claude READ-ONLY, persist claude's final markdown to the
// worker's result.md ({{result}}), and forward claude's JSON on STDOUT so CW
// records the agent-reported provenance.
//
// LIVE OUTPUT (Unix discipline): the DEFAULT is claude `stream-json` — this
// wrapper renders a human-readable trace to stderr (only when stderr is a TTY).
// Set CW_AGENT_STREAM=0 (or CW_NO_STREAM=1) to fall back to the legacy
// `--output-format json` contract, forwarded verbatim on stdout. Either way
// diagnostics stay off stdout, and vendor-specific stream parsing lives HERE in
// the wrapper (policy), not in CW's core (which only forwards, never parses).
//
// READ-ONLY by design: claude gets NO Write tool (--allowedTools below; CW adds
// no sandbox). This wrapper (the transport) writes the single result.md artifact
// itself, so the worker completes without granting the model file-write access.
//
// Point CW at it (from plugins/cool-workflow/), or use the `builtin:claude` alias:
//   CW_AGENT_COMMAND="node $(pwd)/scripts/agents/claude-p-agent.js {{input}} {{result}}"

import path from "node:path";
// Share the ONE canonical result contract with the codex/gemini/opencode
// wrappers instead of carrying a private copy. A drifted inline copy (ASCII
// hyphens silently became em-dashes here) meant claude was sent a different
// instruction text than the other providers for the same contract.
import { buildPrompt, createRenderer, persistStderr, spawnVendor, toolLabel, summarizeToolResult, buildFailureDetail, recordVendorPid, requestedModel, writeResult } from "./agent-adapter-core.mjs";

const inputPath = process.argv[2];
const resultPath = process.argv[3];
if (!inputPath || !resultPath) {
  process.stderr.write("usage: claude-p-agent.js <inputPath> <resultPath>  (CW substitutes {{input}} {{result}})\n");
  process.exit(2);
}

// The prompt goes to `claude -p` on STDIN, never as an argument: Linux takes
// at most 131072 bytes in one argument (macOS about 1 MB for all of them), and
// a Verdict prompt, which carries every earlier result, passes that on real
// runs (spawn E2BIG). stdin has no such limit.
const prompt = buildPrompt(inputPath);
// `claude --model <alias or full name>`, only when cw was given --agent-model.
const askedModel = requestedModel();
const modelArgs = askedModel ? ["--model", askedModel] : [];

// Save the answer to result.md (CW is transport). claude can report a failed run
// (`is_error`: an API error, a limit) or give no text, and still exit 0. That is
// not an answer: no result.md, no report, exit 1. The same when it cannot be saved.
function saveAnswer(text, isError, stderrText) {
  const hasText = typeof text === "string" && text.trim();
  let detail = "claude produced no result text - refusing to fabricate a result";
  if (isError) detail = `claude reported an error (exit 0): ${hasText ? text.trim() : "no reason given"}`;
  else if (hasText) {
    try {
      return writeResult(resultPath, text);
    } catch (error) {
      detail = `claude's answer was not saved: ${error.message}`;
    }
  }
  persistStderr(resultPath, stderrText.trim() ? `${stderrText.trim()}\n${detail}` : detail);
  process.stderr.write(`${detail}\n`);
  process.exit(1);
}
const streamEnabled = process.env.CW_AGENT_STREAM !== "0" && process.env.CW_NO_STREAM !== "1";
const traceEnabled = streamEnabled && Boolean(process.stderr.isTTY);

if (!streamEnabled) {
  // Legacy default: --output-format json and verbatim stdout forwarding. This is
  // the public wrapper contract existing users already scripted against.
  const child = spawnVendor("claude", "claude", ["-p", "--output-format", "json", "--allowedTools", "Read,Grep,Glob", ...modelArgs], { stdio: ["pipe", "pipe", "pipe"] }, resultPath);
  child.stdin.on("error", () => {});
  child.stdin.end(prompt);
  // Not spawnSync: the PID must be on record while claude runs, so cw can stop
  // claude too when it kills this wrapper at the time limit.
  recordVendorPid(child);
  let out = "";
  let err = "";
  child.stdout.setEncoding("utf8").on("data", (d) => { out += d; });
  child.stderr.setEncoding("utf8").on("data", (d) => { err = (err + d).slice(-65536); });
  const code = await new Promise((resolve) => {
    child.on("error", (error) => {
      persistStderr(resultPath, `claude spawn failed: ${error.message}`);
      process.stderr.write(`claude spawn failed: ${error.message}\n`);
      process.exit(1);
    });
    child.on("close", resolve);
  });
  if (code !== 0) {
    const detail = err || `claude exited ${code}`;
    persistStderr(resultPath, detail);
    process.stderr.write(detail);
    process.exit(code === null ? 1 : code);
  }

  let parsed;
  try {
    parsed = JSON.parse(out);
  } catch (error) {
    persistStderr(resultPath, `claude output was not JSON: ${error.message}`);
    process.stderr.write(`claude output was not JSON: ${error.message}\n`);
    process.exit(1);
  }

  saveAnswer(parsed?.result, parsed?.is_error, err);
  // Exit only when all of it is written: a pipe takes 64 KB at a time, and exit drops the rest.
  await new Promise((resolve) => process.stdout.write(out, resolve));
  process.exit(0);
}

// The shared `toolLabel` (from the core) renders `ToolName(basename)` — the Claude-tree label format
// every vendor uses, so the look can't drift between wrappers.
function pickInput(input) {
  if (!input || typeof input !== "object") return "";
  return input.file_path || input.path || input.pattern || input.command || input.query || input.url || "";
}

// The live view (spinner + folding actions on a TTY, plain append-only when piped, silent when
// CW_AGENT_STREAM=0) + cursor hygiene + an always-on-disk transcript live in the shared core.
void traceEnabled; // superseded by the renderer (which does its own TTY/stream gating)
const render = createRenderer({ env: process.env, stderr: process.stderr, label: "claude" });
const transcriptPath = path.join(path.dirname(resultPath), "transcript.md");

// stream-json so claude emits incremental NDJSON events we render live. We CAPTURE claude's
// own stderr (do NOT inherit) so it can never corrupt the live region; it's surfaced only on a
// non-zero exit.
const child = spawnVendor(
  "claude",
  "claude",
  ["-p", "--output-format", "stream-json", "--verbose", "--allowedTools", "Read,Grep,Glob", ...modelArgs],
  { stdio: ["pipe", "pipe", "pipe"] },
  resultPath
);
// A claude that exits before reading all of stdin gives EPIPE here; its exit
// code and stderr are what the close handler below reports.
child.stdin.on("error", () => {});
child.stdin.end(prompt);
// Record the vendor PID so cw can reap this claude process if it SIGKILLs the
// wrapper on a timeout (see agent-adapter-core recordVendorPid).
recordVendorPid(child);

let model;
let usage;
let resultText;
let resultIsError = false;
let buf = "";
let childStderr = "";
child.stderr.setEncoding("utf8");
child.stderr.on("data", (d) => { childStderr = (childStderr + d).slice(-65536); });

render.action("claude: reading the repo (read-only)…");

child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      continue; // not a complete JSON line; ignore (defensive)
    }
    renderEvent(ev);
  }
});

const toolIds = new Map(); // tool_use id -> tool name, so a later tool_result can name its tool
function toolResultText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((b) => (b && typeof b.text === "string" ? b.text : "")).join("\n");
  return "";
}

function renderEvent(ev) {
  if (ev.type === "assistant" && ev.message) {
    if (!model && typeof ev.message.model === "string") model = ev.message.model;
    for (const part of ev.message.content || []) {
      if (part.type === "text" && part.text && part.text.trim()) {
        render.text(part.text.trim());
      } else if (part.type === "tool_use") {
        if (part.id) toolIds.set(part.id, part.name);
        render.action(toolLabel(part.name, pickInput(part.input)), part.id);
      }
    }
  } else if (ev.type === "user" && ev.message) {
    // claude runs the tools itself (headless -p) and echoes each result back as a tool_result block;
    // summarize it into the `⎿` tree line for the tool it belongs to.
    for (const part of ev.message.content || []) {
      if (part && part.type === "tool_result") {
        const name = toolIds.get(part.tool_use_id) || "";
        render.result(summarizeToolResult(name, toolResultText(part.content), part.is_error), part.is_error, part.tool_use_id);
      }
    }
  } else if (ev.type === "system" && ev.subtype === "post_turn_summary" && ev.status_detail) {
    render.note(ev.status_detail);
  } else if (ev.type === "result") {
    if (typeof ev.result === "string") resultText = ev.result;
    if (ev.usage && typeof ev.usage === "object") usage = ev.usage;
    resultIsError = Boolean(ev.is_error);
    if (resultIsError) render.fail();
  }
}

child.on("error", (err) => {
  render.finishLive(); // restore the terminal before exiting
  persistStderr(resultPath, `claude spawn failed: ${err.message}`);
  process.stderr.write(`claude spawn failed: ${err.message}\n`);
  process.exit(1);
});

child.on("close", (code) => {
  render.finishLive(); // stop the spinner + restore the cursor BEFORE any further output
  render.writeTranscript(transcriptPath); // full narration + tool I/O always saved
  if (code !== 0) {
    const stderrText = childStderr.trim();
    // childStderr is the OS-level stream; claude's real failure reason (auth,
    // rate limit, relay error) is often reported as a stream-json `result`
    // event on STDOUT instead, already parsed into `resultText` above — fold
    // it in here so a silent-stderr failure still leaves a readable reason.
    const detail = buildFailureDetail({ label: "claude", code, childStderr: stderrText, partialText: resultText });
    persistStderr(resultPath, detail);
    if (stderrText) process.stderr.write(`${stderrText}\n`);
    process.stderr.write(`claude exited ${code === null ? "(timeout/killed)" : code}\n`);
    process.exit(code === null ? 1 : code);
  }
  saveAnswer(resultText, resultIsError, childStderr);
  // The single JSON CW consumes on STDOUT (data channel): model + usage + result.
  process.stdout.write(JSON.stringify({ model, usage, result: resultText }));
});
