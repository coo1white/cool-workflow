#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const RESULT_CONTRACT = `
=== HOW TO RETURN YOUR ANSWER (overrides any 'write to result.md' instruction above) ===
You have NO file-write access. Do NOT attempt to write, create, or edit any file -
result.md is persisted FOR YOU from your final message, so writing it yourself is
neither needed nor possible. Use ONLY read-only tools (read files, grep, list).
Respond with ONLY your FINAL answer as Markdown, and it MUST END WITH a fenced
cw:result block that EXACTLY follows this schema:

\`\`\`cw:result
{
  "summary": "one-paragraph direct answer",
  "findings": [
    {
      "id": "unique-kebab-id",
      "title": "short finding title",
      "severity": "P0",
      "classification": "real",
      "evidence": ["path/to/file.ts:42"]
    }
  ],
  "evidence": ["path/to/file.ts:42", "path/to/other.ts:10"]
}
\`\`\`

HARD RULES (the result is REJECTED otherwise):
- Every object in "findings" MUST have a unique "id" (non-empty string).
- "classification", if present, MUST be one of: real, conditional, non-issue, unknown.
- Any finding with "severity" P0, P1, or P2 MUST include a NON-EMPTY "evidence" array.
- The top-level "evidence" array MUST be NON-EMPTY with REAL file:line locators from this repo.
- If you have no structured findings, use "findings": [] (empty) - never omit a finding's id.`;

// A release review (CW_RELEASE_REVIEW=1) gets the input as it is: the verdict
// format and the "your final message is the verdict" rule live in ONE place,
// release-flow.mjs buildReviewerInput(). The worker contract below says it
// overrides any write-to-file instruction; appending it to a review made muse
// answer in prose plus JSON (0.2.8 cut), and a second review-only contract
// here would be a second source to drift from.
function buildPrompt(inputPath, env = process.env) {
  const input = fs.readFileSync(inputPath, "utf8");
  return env.CW_RELEASE_REVIEW === "1" ? input : `${input}\n${RESULT_CONTRACT}`;
}

// The model to ask the vendor for. `--model NAME` after {{input}} {{result}} is
// what `cw --agent-model NAME` puts there; it wins over the wrapper's own
// variable (`own`). "" means: name no model, the vendor CLI picks.
function requestedModel(own, args = process.argv.slice(4)) {
  const at = args.indexOf("--model");
  return (at >= 0 && String(args[at + 1] || "").trim()) || own || "";
}

function streamEnabled(env = process.env) {
  return env.CW_AGENT_STREAM !== "0" && env.CW_NO_STREAM !== "1";
}

function traceEnabled(env = process.env, stderr = process.stderr) {
  return streamEnabled(env) && Boolean(stderr.isTTY);
}

function trace(line, env = process.env, stderr = process.stderr) {
  if (!traceEnabled(env, stderr)) return;
  stderr.write(`${line}\n`);
}

// ---- live renderer (zero-dep, hand-rolled — kept self-contained so this wrapper stays a
//      copyable "config", not a build-coupled dependency) -----------------------------------

// The live "thinking" glyph grows and shrinks (Claude-Code feel): small to large and back, one
// frame every FRAME_MS. 0.4.1 (operator's yes): was ✶✸✹✺ at 90 ms, which jumped and looked like flicker.
// 0.4.2 (operator's yes): off macOS, ✳ (U+2733, an
// emoji) is drawn as a wide emoji box by Windows Terminal/WSL, so it is a plain * there, as in
// Claude Code.
function sparkleFor(platform) {
  const big = platform === "darwin" ? "✳" : "*";
  return ["·", "✢", big, "✶", "✻", "✽", "✻", "✶", big, "✢"];
}
const SPARKLE = sparkleFor(process.platform);
const FRAME_MS = 150;
// Synchronized output (DEC 2026): the terminal shows a frame only when it is whole. A terminal
// that does not know the mode ignores it.
const SYNC_ON = "\x1b[?2026h";
const SYNC_OFF = "\x1b[?2026l";
const ANSI = { reset: "\x1b[0m", dim: "\x1b[2m", green: "\x1b[32m", red: "\x1b[31m", cyan: "\x1b[36m", hideCursor: "\x1b[?25l", showCursor: "\x1b[?25h", clearLine: "\r\x1b[2K" };
const ANSI_RE = /\x1b\[[0-9;]*m/g;

function colorOn(env, stderr) {
  if ((env.NO_COLOR ?? "") !== "" || (env.CW_NO_COLOR ?? "") !== "") return false;
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== "" && env.FORCE_COLOR !== "0") return true;
  // A terminal that says it cannot show escapes gets none (same as src/shell/term.ts).
  if (env.TERM === "dumb") return false;
  return Boolean(stderr.isTTY);
}
// Cut text to max columns (cli-render-smoke holds the cases): max<=0 → ""; a string that fits returns
// the ORIGINAL text (ANSI intact); otherwise stripped + sliced + "…".
function truncate(text, max) {
  if (max <= 0) return "";
  const chars = [...String(text).replace(ANSI_RE, "")];
  if (chars.length <= max) return String(text);
  return max <= 1 ? "…" : `${chars.slice(0, max - 1).join("")}…`;
}
// The live row counts whole seconds, so the number does not change ten times a second.
function fmtLiveElapsed(ms) {
  const s = Math.floor(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s`;
}
function fmtElapsed(ms) {
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)}s` : `${Math.floor(s / 60)}m${String(Math.round(s % 60)).padStart(2, "0")}s`;
}

/** A calm, FOLDING live view (interactive) or append-only lines (non-TTY), plus an always-on
 *  transcript buffer. Interactive: a rolling window redrawn IN PLACE — the current action (spinner)
 *  plus the last WINDOW completed tools (dimmed). Older tools fold away (the full trail is always in
 *  the transcript), so the region stays a few rows and never grows into a wall; at the end it
 *  collapses to ONE summary line. `action(label)` commits the PREVIOUS action then makes `label` the
 *  current spinning action — vendor-neutral folding without needing reliable start/end pairing. */
function createRenderer(opts = {}) {
  const env = opts.env || process.env;
  const stderr = opts.stderr || process.stderr;
  const label = String(opts.label || "agent"); // provider name, only for the end-of-run summary line
  // TERM=dumb: a terminal that cannot show escapes cannot be redrawn, so it is as a pipe is here.
  const interactive = streamEnabled(env) && Boolean(stderr.isTTY) && env.TERM !== "dumb";
  // Non-TTY default stays SILENT (CW's Rule of Silence). Plain append-only logging in non-TTY
  // is an explicit opt-in for CI debuggability — `CW_AGENT_STREAM=1`, mirroring CW_DRIVE_PROGRESS=1.
  const plain = streamEnabled(env) && !interactive && env.CW_AGENT_STREAM === "1";
  const verbose = env.CW_VERBOSE === "1" || env.CW_VERBOSE === "true";
  const color = colorOn(env, stderr);
  const paint = (code, text) => (color ? `${code}${text}${ANSI.reset}` : text);

  // How many completed tools stay visible above the spinner (the rolling window). Env-tunable.
  const WINDOW = Math.max(0, Math.min(20, Number(env.CW_LIVE_ROWS) || 4));
  const INDENT = "  ";
  const cols = () => Math.max(20, Math.min(200, Number(stderr.columns) || 80));

  const transcript = [];
  const recent = [];    // [{ label, ms, failed }] — last WINDOW completed actions (interactive)
  let blockRows = 0;    // terminal rows the live block occupied last frame (for in-place erase)
  let steps = 0;        // total completed actions (for the summary line)
  const runStart = Date.now();
  let timer = null;
  let frame = 0;
  let cursorHidden = false;
  let current = null;   // { label, startedAt, failed }

  // 0.3.3: while this live view redraws on the terminal it holds the file cw
  // names in CW_DRIVE_TTY_CLAIM, so drive's still-working ticker (which
  // writes to the same terminal) keeps quiet and cannot break the redraw.
  const claimFile = interactive ? String(env.CW_DRIVE_TTY_CLAIM || "") : "";
  let claimed = false;
  const claim = () => {
    if (!claimFile || claimed) return;
    try { replaceFile(claimFile, `${process.pid}\n`); claimed = true; } catch { /* advisory */ }
  };
  const restoreCursor = () => {
    if (cursorHidden) { try { stderr.write(ANSI.showCursor); } catch { /* noop */ } cursorHidden = false; }
    if (claimed) { try { fs.unlinkSync(claimFile); } catch { /* already gone */ } claimed = false; }
  };
  // Cursor hygiene: ALWAYS restore on exit / Ctrl-C / kill, even on crash.
  // End by the signal itself, not process.exit: the vendor's pid record stays, and CW stops the vendor.
  const onSignal = (sig) => { stop(); process.kill(process.pid, sig); };
  if (interactive) {
    process.once("exit", restoreCursor);
    process.once("SIGINT", onSignal);
    process.once("SIGTERM", onSignal);
  }

  // One completed-tool row, Claude-tree style: `  ● Read(foo.ts)` — the bullet is green (red on
  // failure), the tool name bold + its (arg) dimmed; no per-tool duration. Width-truncated.
  const styledLabel = (label, width) => {
    const text = truncate(label, width - 4);
    const m = /^(\w+)\((.*)\)$/.exec(text);
    if (m) return `${m[1]}${paint(ANSI.dim, `(${m[2]})`)}`;
    return text;
  };
  const doneLine = (item, width) => {
    const bullet = paint(item.failed ? ANSI.red : ANSI.green, "●");
    return `${INDENT}${bullet} ${styledLabel(item.label, width)}`;
  };
  // The live "thinking" row, Claude-tree style: `  ✶ Reading foo.ts… (4s)` — a sparkle + a
  // tool-derived verb phrase + dim elapsed. A non-tool status label is shown as-is (sans trailing …).
  const livePhrase = () => {
    const m = /^(\w+)\((.*)\)$/.exec(current.label);
    if (m) return `${verbFor(m[1])} ${m[2]}`;
    return current.label.replace(/…+$/, "");
  };
  const liveLine = (width) => {
    const elapsed = `(${fmtLiveElapsed(Date.now() - current.startedAt)})`;
    const el = paint(ANSI.dim, elapsed);
    const sp = paint(ANSI.cyan, SPARKLE[frame % SPARKLE.length]);
    // Reserve EXACT room for the fixed decorations + the VARIABLE elapsed string (which grows from 6
    // chars `(4s)` to 9 `(100m00s)`): indent(2) + sparkle+space(2) + ellipsis+space(2) + elapsed,
    // minus 1 column of margin. A fixed `width - N` budget overflowed past 1 minute and wrapped.
    const budget = width - 6 - elapsed.length - 1;
    return `${INDENT}${sp} ${truncate(livePhrase(), budget)}${paint(ANSI.dim, "…")} ${el}`;
  };

  // Erase the previously-drawn block in place: go to its first row, clear to end of screen.
  const eraseBlock = () => {
    if (!interactive || blockRows <= 0) return;
    stderr.write("\r");
    if (blockRows > 1) stderr.write(`\x1b[${blockRows - 1}A`);
    stderr.write("\x1b[0J");
    blockRows = 0;
  };

  // The `⎿ result` tree line under a completed tool (dimmed), e.g. `    ⎿ 245 lines`.
  const resultLine = (result, width) => `${INDENT}  ${paint(ANSI.dim, `⎿ ${truncate(result, width - 6)}`)}`;

  // Redraw the rolling window (recent ● rows + their ⎿ results + the live spinner) in place, as ONE
  // write: go back to the block's first row, write each row over the old one (clearing what is left
  // of it), then clear below. Nothing is wiped before the new rows are there, so no blank frame
  // flashes; the sync markers keep a half-written frame off the screen.
  // `above` (a --verbose narration row) goes in the same write, over the old block's first row.
  const renderBlock = (above = "") => {
    if (!interactive) return;
    claim();
    if (!cursorHidden) { stderr.write(ANSI.hideCursor); cursorHidden = true; }
    const width = cols();
    const lines = [];
    for (const item of recent.slice(-WINDOW)) {
      lines.push(doneLine(item, width));
      if (item.result) lines.push(resultLine(item.result, width));
    }
    if (current) lines.push(liveLine(width));
    if (!lines.length && !above) { eraseBlock(); return; }
    // HARD GUARD: cap EVERY emitted line to the terminal width so none can wrap to a 2nd physical
    // row. A wrapped row would make blockRows (logical count) under-count the real cursor movement,
    // so eraseBlock's cursor-up would land a row short and corrupt/creep the block. This also closes
    // the resize path: each frame caps to the CURRENT width, so a narrowed terminal can't desync.
    const safe = lines.map((l) => truncate(l, width));
    let back = "";
    if (blockRows > 0) back = blockRows > 1 ? `\r\x1b[${blockRows - 1}A` : "\r";
    const head = above ? `${truncate(above, width)}\x1b[K${safe.length ? "\n" : "\x1b[0J\n"}` : "";
    const rows = safe.length ? `${safe.join("\x1b[K\n")}\x1b[K\x1b[0J` : "";
    stderr.write(`${SYNC_ON}${back}${head}${rows}${SYNC_OFF}`);
    blockRows = safe.length;
  };

  const ensureTimer = () => {
    if (interactive && !timer) timer = setInterval(() => { frame++; renderBlock(); }, FRAME_MS);
  };

  // Commit the current action: record it to the transcript + roll it into the window (interactive)
  // or append a plain line (CI). The interactive REDRAW happens in the caller (action/stop), so a
  // commit never leaves a permanent per-tool line — that was the 0.1.91 "wall".
  const commit = () => {
    if (!current) return;
    const ms = Date.now() - current.startedAt;
    transcript.push(`- ${current.failed ? "✗" : "✓"} ${current.label} (${fmtElapsed(ms)})`);
    steps += 1;
    if (interactive) {
      recent.push({ label: current.label, id: current.id, result: current.result, failed: current.failed });
      while (recent.length > WINDOW) recent.shift();
    } else if (plain) {
      stderr.write(`${current.failed ? "✗" : "✓"} ${current.label} (${fmtElapsed(ms)})\n`);
    }
    current = null;
  };

  return {
    /** Begin a new active action (folds the previous one into the rolling window). `id` (a vendor
     *  tool_use id) lets a later result() attach to THIS tool even after it has folded — needed when
     *  one assistant turn dispatches several tools before their results arrive. */
    action(label, id) {
      commit();
      current = { label: String(label || "working…"), id, startedAt: Date.now(), failed: false };
      ensureTimer();
      if (interactive) renderBlock();
      else if (plain) stderr.write(`→ ${current.label}\n`);
    },
    /** Mark the current action as failed (it folds in as a red ●). */
    fail() { if (current) current.failed = true; },
    /** Attach a short result summary to a tool — rendered as a dim `⎿ summary` tree line. `id` keys
     *  it to a SPECIFIC tool_use so a batch of tools dispatched in one turn each keep their own result
     *  (without an id it falls back to the current tool). Always recorded to the transcript. */
    result(summary, failed, id) {
      const s = String(summary || "").replace(/\s+/g, " ").trim();
      if (!s && !failed) return;
      // Find the target: prefer the matching id (current, else the most-recent committed item with
      // that id); otherwise the current tool. This keeps earlier batched tools' ⎿ from being lost.
      let target = null;
      if (id != null) {
        if (current && current.id === id) target = current;
        else for (let k = recent.length - 1; k >= 0; k -= 1) { if (recent[k].id === id) { target = recent[k]; break; } }
      }
      if (!target) target = current;
      if (target) { if (s) target.result = s; if (failed) target.failed = true; }
      if (s) transcript.push(`  ⎿ ${s}`);
      if (plain && s) stderr.write(`  ⎿ ${s}\n`);
      // A result attached to an ALREADY-folded item must redraw the block to show its new ⎿.
      if (interactive && target && target !== current) renderBlock();
    },
    /** Narration text from the model. Always to the transcript; inline only in --verbose (printed
     *  ABOVE the live window, which then redraws below it). */
    text(chunk) {
      const t = String(chunk || "").trim();
      if (!t) return;
      transcript.push(t);
      if (!verbose) return;
      if (interactive) renderBlock(`${INDENT}${paint(ANSI.dim, truncate(t, cols() - 2))}`);
      else if (plain) stderr.write(`${truncate(t, cols())}\n`);
    },
    /** A short status note (e.g. provider summary). Transcript always; inline in --verbose. */
    note(text) { this.text(text); },
    /** Stop the spinner + restore the terminal. Idempotent. */
    finishLive() { stop(); },
    /** Persist the full transcript (narration + tool I/O) regardless of verbosity, keys hidden:
     *  a tool line holds the command the agent ran, and `cw report bundle` packs this file. */
    writeTranscript(filePath) {
      try { replaceFile(filePath, redactSecrets(`# Agent transcript\n\n${transcript.join("\n")}\n`)); } catch { /* advisory */ }
    },
    isVerbose: () => verbose
  };

  // Stop: fold the last action in, erase the live window, and collapse to ONE permanent summary
  // line (`  ✓ <provider> — N steps · 2m41s`) so the worker leaves a single calm trace.
  function stop() {
    if (timer) { clearInterval(timer); timer = null; }
    commit();
    if (interactive) {
      eraseBlock();
      if (steps > 0) {
        const summary = `${paint(ANSI.green, "●")} ${paint(ANSI.dim, `${label} · ${steps} step${steps === 1 ? "" : "s"} · ${fmtElapsed(Date.now() - runStart)}`)}`;
        stderr.write(`${INDENT}${summary}\n`);
      }
    }
    restoreCursor();
  }
}

function shortText(value, max = 100) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

function maybeObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}

function firstString(...values) {
  for (const value of values) if (typeof value === "string" && value.trim()) return value.trim();
  return undefined;
}

function firstObject(...values) {
  for (const value of values) {
    const obj = maybeObject(value);
    if (obj) return obj;
  }
  return undefined;
}

function modelFromEvent(ev) {
  const msg = maybeObject(ev.message);
  return firstString(ev.model, ev.model_id, ev.modelId, msg && msg.model, ev.provider_model);
}

function usageFromEvent(ev) {
  const msg = maybeObject(ev.message);
  return firstObject(ev.usage, ev.token_usage, ev.tokenUsage, msg && msg.usage);
}

function toolNameFromEvent(ev) {
  const item = maybeObject(ev.item);
  const call = maybeObject(ev.tool_call || ev.toolCall);
  return firstString(ev.name, ev.tool, ev.tool_name, ev.toolName, item && item.name, call && call.name);
}

function toolArgFromEvent(ev) {
  const input = maybeObject(ev.input) || maybeObject(ev.arguments) || maybeObject(ev.args) || maybeObject(ev.item && ev.item.input);
  if (!input) return "";
  return firstString(input.file_path, input.path, input.pattern, input.command, input.query, input.url, input.cmd) || "";
}

// ---- Claude-Code-style tool labels: `ToolName(compactArg)` -------------------------------------
// File tools show the BASENAME (Read(foo.ts), not Read(/Users/…/foo.ts)); everything else (Bash
// commands, Grep/Glob patterns) is collapsed + truncated. Shared by every wrapper so the look can't
// drift per vendor.
const FILE_TOOLS = /^(Read|Write|Edit|MultiEdit|NotebookEdit|NotebookRead)$/i;
function compactToolArg(name, rawArg) {
  const s = String(rawArg || "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  if (FILE_TOOLS.test(String(name || "")) && s.includes("/")) return s.split("/").filter(Boolean).pop() || s;
  return cut40(s);
}
// Keys go before the cut: half a key, or a login cut before its `@`, has no shape to know it by.
function cut40(s) {
  if (s.length <= 40) return s;
  const safe = redactSecrets(s);
  return safe.length > 40 ? `${safe.slice(0, 39)}…` : safe;
}
function toolLabel(name, rawArg) {
  const n = String(name || "").trim();
  const arg = compactToolArg(n, rawArg);
  return arg ? `${n}(${arg})` : n;
}
// The present-tense verb for the live "thinking" line, derived from the tool.
function verbFor(name) {
  const t = String(name || "").toLowerCase();
  if (/read|cat|notebookread/.test(t)) return "Reading";
  if (/write|edit/.test(t)) return "Editing";
  if (/bash|shell|exec|run|command/.test(t)) return "Running";
  if (/grep|glob|search|find|ls|list/.test(t)) return "Searching";
  if (/fetch|web|http|download/.test(t)) return "Fetching";
  if (/task|agent|sub/.test(t)) return "Delegating";
  return "Working";
}

// A short result summary for the `⎿` tree line, derived from the tool + its raw output (Claude-Code
// feel: `⎿ 245 lines` / `⎿ 12 matches` / `⎿ error`). Heuristic + tool-aware; never throws.
function summarizeToolResult(name, text, isError) {
  if (isError) return "error";
  const raw = String(text || "");
  const lines = raw.split("\n").filter((l) => l.trim().length).length;
  const t = String(name || "").toLowerCase();
  let s;
  if (/read|cat/.test(t)) s = `${lines} line${lines === 1 ? "" : "s"}`;
  else if (/glob|ls|find/.test(t)) s = `${lines} file${lines === 1 ? "" : "s"}`;
  else if (/grep|search/.test(t)) s = `${lines} match${lines === 1 ? "" : "es"}`;
  else if (/bash|shell|exec|run/.test(t)) {
    const first = raw.split("\n").map((l) => l.trim()).find(Boolean) || "";
    s = lines <= 1 && first ? first : `${lines} line${lines === 1 ? "" : "s"}`;
  } else s = `${lines} line${lines === 1 ? "" : "s"}`;
  return cut40(s);
}

function textFromEvent(ev) {
  const delta = maybeObject(ev.delta);
  const msg = maybeObject(ev.message);
  return firstString(ev.text, ev.delta, ev.content, ev.output, delta && delta.text, msg && msg.content);
}

function renderJsonEvent(provider, ev, state) {
  if (!ev || typeof ev !== "object") return;
  const model = modelFromEvent(ev);
  if (model && !state.model) state.model = model;
  const usage = usageFromEvent(ev);
  if (usage) state.usage = usage;

  const r = state.renderer;
  const type = String(ev.type || ev.event || ev.kind || "");
  if (ev.is_error === true && r) r.fail();

  const toolName = toolNameFromEvent(ev);
  if (toolName || /tool|command/i.test(type)) {
    const label = toolLabel(toolName || type, toolArgFromEvent(ev));
    if (r) r.action(label);
    else trace(`  -> ${label}`);
    return;
  }

  const text = textFromEvent(ev);
  if (text && /assistant|message|delta|text|response|output/i.test(type || "text")) {
    if (r) r.text(text);
    else trace(`  ${shortText(text, 240)}`);
  } else if (/turn|step|summary|status/i.test(type)) {
    const status = firstString(ev.status, ev.status_detail, ev.summary, ev.message);
    if (status) {
      if (r) r.note(`${provider}: ${status}`);
      else trace(`  . ${provider}: ${shortText(status, 160)}`);
    }
  }
}

function parseJsonLines(provider, chunk, state, onLine) {
  state.buffer = `${state.buffer || ""}${chunk}`;
  let nl;
  while ((nl = state.buffer.indexOf("\n")) >= 0) {
    const line = state.buffer.slice(0, nl).trim();
    state.buffer = state.buffer.slice(nl + 1);
    if (!line) continue;
    if (onLine) onLine(line);
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    renderJsonEvent(provider, ev, state);
  }
}

function flushJsonLines(provider, state, onLine) {
  const line = String(state.buffer || "").trim();
  state.buffer = "";
  if (!line) return;
  if (onLine) onLine(line);
  try {
    renderJsonEvent(provider, JSON.parse(line), state);
  } catch {
    /* ignore incomplete/non-JSON tail */
  }
}

// Write a new file; a link or pipe in its place is removed, never followed (a
// folder there is an error, not removed: a path given by hand may be a mistake).
// The agent may write in the worker folder, often from inside a sandbox; this
// wrapper is outside it, so writing through a link the agent left there would
// carry the agent's text to any file of the user. The same goes for a link in
// place of the worker folder itself: its real place is noted before the agent starts.
function realWorkerDir() {
  try { return fs.realpathSync(path.dirname(process.argv[3] || "")); } catch { return ""; }
}
const WORKER_DIR = realWorkerDir();
function refuseSwappedWorkerDir() {
  if (WORKER_DIR && realWorkerDir() !== WORKER_DIR) throw new Error("the worker folder was swapped while the agent ran; refusing to write there");
}
function replaceFile(file, text) {
  refuseSwappedWorkerDir();
  fs.rmSync(file, { force: true });
  fs.writeFileSync(file, text, { encoding: "utf8", flag: "wx" });
}

function writeResult(resultPath, resultText) {
  if (typeof resultText !== "string" || !resultText.trim()) {
    throw new Error("agent produced no final result");
  }
  replaceFile(resultPath, resultText);
}

function emitReport(model, usage, resultText) {
  process.stdout.write(JSON.stringify({ model, usage, result: resultText }));
}

// What a credential looks like. src/shell/execution-backend/agent.ts holds the
// same list (this file is self-contained); redact-secrets.test.mjs compares the two.
//   1. Known key shapes.
//   2. Private key blocks. With no END line only the header and the key text after
//      it go, so the words after a header someone only talks about stay.
//   3. Headers, flags, and the login in a URL.
//   4. `name=value`, `name: value` and JSON pairs. After `token:` and `api key:` a
//      short word or number, a mark, or one more `name:` is plain text ("token: count",
//      "Unexpected token: }", "max_token: 4096") and stays. A password can be a short
//      word, so after `password:` and `secret:` it goes.
const SECRET_RE = new RegExp([
  /\b(?:sk-[\w-]{20,}|[sr]k_(?:live|test)_\w{16,}|gh[opsur]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{20,}|xox[a-z]-[\w-]{20,}|xai-\w{20,}|gsk_\w{20,}|AIza[\w-]{30,}|(?:npm|hf)_[a-z0-9]{30,}|(?:AKIA|ASIA)[A-Z0-9]{16}\b|eyJ[\w-]{10,}(?:\.[\w-]+)*)/,
  /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----(?:(?:-{0,4}[^-]){0,8000}?-----END|(?:(?:[\s>|"',]|\\[nr])*(?:(?:Proc-Type|DEK-Info):[^\n\\]*|[\w+/=]{16,}))*)/,
  /\bBearer\s+\S+|--(?:api-?key|token|secret|password)\s+(?:["']?bearer\s+)?\S+|:\/\/[^\s/@:]*:[^\s/@]+(?=@)|authorization\\*["']?[ \t]*[=:][ \t]*\\*["']?(?:[a-z][\w-]{0,15}[ \t]+(?:\w+=)?\\*["']?)?[^\s"'\\]+/,
  /(?:(?:secret|passw(?:or)?d|passphrase)[ \t]*(?:\\*["'][ \t]*)?[=:][ \t]*(?!(?:null|true|false)\b)|(?:(?:(?:api|secret|private|access|signing)[_ -]?(?:access[_-]?)?key|[_-]token)[ \t]*|token(?:[ \t]+(?==[ \t]*["']))?)(?:\\*["']\s*)?(?::\s*(?!(?:[a-z]{1,12}|[a-z]+(?:_[a-z]+)+|[^\x00-\x7f]\S*|[\w-]+[:=]|[.,;:!?)}\]])[.,;:!?)}\]]*(?:[\s"']|$))|=\s*)(?!\d{1,5}(?::\d+)*[.,;:!?)}\]]*(?:[\s"']|$)))(?:\\*"[^"\n]*"|\\*'[^'\n]*'|(?:bearer\s+)?\S+)/,
].map((re) => re.source).join("|"), "gi");
function redactSecrets(text) {
  return String(text).replace(SECRET_RE, (m) => `${m.slice(0, 4)}***[REDACTED]`);
}

// Drop the failed agent's stderr beside the worker's result.md so a `failed (exit
// 1)` is readable AFTER the fact. CW core keeps only the child's stdout + exit
// code (byte-stable evidence), so without this the real reason — a relay 5xx, an
// auth error, a killed run — is lost. The worker dir already has a `logs/` folder
// (src/shell/worker-isolation.ts); resultPath is `<workerDir>/result.md`, so its
// `logs/agent-stderr.log` sibling is the natural home. Advisory only: never throws,
// never changes the exit code or the recorded evidence.
function persistStderr(resultPath, text) {
  let t = String(text || "").trim();
  if (!t || !resultPath) return;
  try {
    t = redactSecrets(t);
    // Keep the end, where a CLI says why it failed; `Why:` shows the log's last line.
    const cap = 4096;
    if (t.length > cap) t = `[cut to the last ${cap} of ${t.length} characters]\n${t.slice(-cap)}`;
    const dir = path.join(path.dirname(resultPath), "logs");
    refuseSwappedWorkerDir();
    if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) fs.rmSync(dir);
    fs.mkdirSync(dir, { recursive: true });
    replaceFile(path.join(dir, "agent-stderr.log"), `${t}\n`);
  } catch {
    /* advisory only — diagnostics must never break the run */
  }
}

// Build the failure-path diagnostic string for a non-zero exit. Real OS-level
// stderr wins when present (the common case: a crash, a killed process, a
// vendor CLI that DOES write to stderr) — byte-identical to before this
// helper existed. When stderr is EMPTY, fall back to whatever partial/
// structured text the wrapper already parsed from stdout before the child
// died (a stream-json `result` event with is_error:true is how claude
// reports terminal errors like an auth failure — that text was being parsed
// and then silently thrown away). If there is no partial text either, say so
// plainly instead of just repeating the bare exit code. Never throws; always
// returns a non-empty string.
function buildFailureDetail({ label, code, childStderr, partialText }) {
  const stderrText = String(childStderr || "").trim();
  if (stderrText) return stderrText;
  const partial = String(partialText || "").trim();
  const codeText = `${label} exited ${code === null ? "(timeout/killed)" : code}`;
  if (partial) return `${codeText} — ${label} stdout (no stderr) said: ${partial}`;
  return codeText;
}

// CW may set CW_AGENT_VENDOR_PIDFILE when it runs a shipped wrapper. We write
// the vendor child's PID there so CW can reap the vendor if it has to SIGKILL
// this wrapper on a timeout: a SIGKILL is uncatchable, so the wrapper cannot
// forward the stop to its vendor child itself, and the vendor would otherwise
// live on as an orphan and keep spending (see execution-backend/agent.ts). The
// file is removed as soon as the vendor exits, so a stale PID is never reaped.
// Best-effort: fs errors are ignored -- reaping is a safety net, not a
// correctness dependency -- and an arbitrary CW_AGENT_COMMAND that never calls
// this is simply not covered.
function recordVendorPid(child, env = process.env) {
  const pidfile = env.CW_AGENT_VENDOR_PIDFILE;
  if (!pidfile || !child || !child.pid) return child;
  try { fs.writeFileSync(pidfile, String(child.pid), "utf8"); } catch { /* best-effort */ }
  let cleared = false;
  const clear = () => {
    if (cleared) return;
    cleared = true;
    try { fs.unlinkSync(pidfile); } catch { /* already gone */ }
  };
  child.once("close", clear);
  child.once("exit", clear);
  process.once("exit", clear);
  return child;
}

// Start a vendor CLI. `spawn` THROWS (it does not emit "error") when no process
// can be made at all; E2BIG, a command line past the system's limit, is the
// one seen on real runs, since a Verdict prompt carries every earlier result
// and Linux takes at most 131072 bytes in ONE argument. Uncaught, that throw
// left a bare `failed (exit 1)` and no log. Here it is written to
// logs/agent-stderr.log like any other spawn failure, then the wrapper exits 1
// (a failed hop, never a fabricated one). `cleanup` runs first (restore the
// terminal, remove a prompt file). The vendor never gets the usage signing key:
// only cw-attest-wrap.js signs, and a vendor that has the key could sign too.
function spawnVendor(label, command, args, options, resultPath, cleanup) {
  // Nor CW_AGENT_ATTEST_PUBKEY: only cw checks, and its path names the folder the key pair was made in.
  const { CW_AGENT_ATTEST_PRIVKEY: _key, CW_AGENT_ATTEST_PUBKEY: _pub, ...env } = process.env;
  try {
    return spawn(command, args, { env, ...options });
  } catch (error) {
    if (typeof cleanup === "function") cleanup();
    let message = `${label} spawn failed: ${error && error.message}`;
    if (error && error.code === "E2BIG") {
      const bytes = args.reduce((sum, arg) => sum + Buffer.byteLength(String(arg)) + 1, 0);
      message += ` (the command line holds ${bytes} bytes of arguments, more than this system allows; the prompt is too large to pass as an argument)`;
    }
    persistStderr(resultPath, message);
    process.stderr.write(`${message}\n`);
    process.exit(1);
  }
}

// End of a plain-text vendor run (copilot, antigravity, grok: `<cli> -p`, the
// answer is the whole stdout). Fails closed: a non-zero exit, or an empty
// answer, writes no result.md and no report and exits non-zero.
function finishPlainTextRun({ label, code, stdoutText, childStderr, resultPath, model, usage }) {
  const resultText = String(stdoutText || "");
  if (code !== 0) {
    const detail = buildFailureDetail({ label, code, childStderr: String(childStderr || "").trim(), partialText: resultText });
    persistStderr(resultPath, detail);
    process.stderr.write(`${detail}\n`);
    process.exit(code === null ? 1 : code);
  }
  if (!resultText.trim()) {
    const detail = `${label} produced no result text - refusing to fabricate a result`;
    persistStderr(resultPath, String(childStderr || "").trim() || detail);
    process.stderr.write(`${detail}\n`);
    process.exit(1);
  }
  try {
    writeResult(resultPath, resultText);
  } catch (error) {
    persistStderr(resultPath, `${label} produced no final result: ${error.message}`);
    process.stderr.write(`${label} produced no final result: ${error.message}\n`);
    process.exit(1);
  }
  emitReport(model, usage, resultText);
}

export {
  RESULT_CONTRACT,
  finishPlainTextRun, // close a `<cli> -p` run whose answer is its plain stdout (copilot, antigravity, grok)
  recordVendorPid, // write the vendor child's PID to CW_AGENT_VENDOR_PIDFILE so cw can reap it on a timeout
  buildPrompt,
  requestedModel, // --agent-model, else the wrapper's own model variable
  streamEnabled,
  traceEnabled,
  trace,
  createRenderer,
  SPARKLE, // the live glyph cycle and its frame time: exported so cli-render-smoke can hold them
  sparkleFor,
  FRAME_MS,
  fmtLiveElapsed, // the live row's whole-second clock: exported so cli-render-smoke can hold it
  truncate, // exported only so cli-render-smoke can hold it
  toolLabel, // `ToolName(compactArg)` — shared by the claude wrapper so the label format can't drift
  summarizeToolResult, // `⎿` result summary — shared so vendors derive it identically
  parseJsonLines,
  flushJsonLines,
  replaceFile, // write a new file, never through a link the agent left in its place
  writeResult,
  emitReport,
  spawnVendor, // spawn a vendor CLI; a spawn that throws (E2BIG) is logged like any spawn failure
  redactSecrets, // hide what looks like a credential before text goes to a file CW may share
  persistStderr, // save a failed agent's stderr to <workerDir>/logs/agent-stderr.log (shared by all wrappers)
  buildFailureDetail // fold in parsed partial stdout text when real stderr is empty (shared by all wrappers)
};
