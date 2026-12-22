#!/usr/bin/env node
// claude-p-agent-wrapper-smoke — the documented onboarding agent template works.
//
// An independent audit of v0.1.77 found the README advertised an agent command
// (bare `claude -p`) that can NEVER complete a worker: headless claude received
// no prompt content and had no way to produce result.md. The bundled wrapper
// (scripts/agents/claude-p-agent.js — the template the docs now point at) is the
// working path: it feeds input.md to claude READ-ONLY, persists claude's final
// markdown to result.md itself, and forwards claude's JSON for provenance.
//
// Hermetic: a PATH-shimmed fake `claude` binary stands in for the real CLI (CI
// has no live agent). Proves:
//   1. the wrapper delivers the WORKER'S FULL input.md content as the -p prompt
//      ON STDIN, never as an argument (a Verdict prompt passes Linux's 131072-
//      byte limit for one argument: spawn E2BIG), a 1.2 MB input included
//      (plus the cw:result contract), runs claude with READ-ONLY allowedTools
//      (no Write — the readonly sandbox profile stays honest), and requests
//      --output-format json by default;
//   2. claude's `result` markdown is persisted to the worker's result.md and
//      claude's JSON (model + usage) is forwarded verbatim on stdout — so CW
//      records the agent-reported model/usage as provenance;
//   3. default piped success is silent on stderr (Rule of Silence); CW_AGENT_STREAM=1
//      opts non-TTY into a PLAIN append-only trace (→/✓ lines, zero ANSI) for CI;
//   4. FAIL CLOSED: a crashing claude ⇒ nonzero exit + NO result.md (CW counts a
//      failed hop); non-JSON claude output ⇒ the same;
//   5. doc-drift guard: the README quickstart references the wrapper and no doc
//      re-advertises the broken bare `--agent-command "claude -p"`.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { tmpDir } from "./helpers/workspace.mjs";
import { writeProgram } from "./helpers/program.mjs";

const pluginRoot = path.resolve(import.meta.dirname, "..");
const repoRoot = path.resolve(pluginRoot, "..", "..");
const wrapper = path.join(pluginRoot, "scripts", "agents", "claude-p-agent.js");
// The single canonical contract shared by every vendor wrapper. The claude
// wrapper must send THIS verbatim — not a drifted private copy.
import { RESULT_CONTRACT } from "../scripts/agents/agent-adapter-core.mjs";
import * as agentConfigModule from "../dist/shell/agent-config.js";

function shimDir(behavior) {
  const dir = tmpDir("cw-claude-shim-");
  const lines = ["#!/usr/bin/env node"];
  if (behavior === "crash") {
    lines.push('process.stderr.write("shim boom"); process.exit(3);');
  } else if (behavior === "garbage") {
    // Exits 0 but emits no `result` event ⇒ wrapper must fail closed.
    lines.push('process.stdout.write("not json at all\\n");');
  } else if (behavior === "auth-error") {
    // Real claude failures (auth, rate limit, relay error) are reported as a
    // stream-json `result` event with is_error:true on STDOUT, then the
    // process exits nonzero with EMPTY real stderr — the exact shape that
    // used to collapse to a bare "claude exited 1" with no reason at all.
    lines.push(
      "const emit = (o) => process.stdout.write(JSON.stringify(o) + '\\n');",
      "emit({ type: 'system', subtype: 'init', tools: ['Read'] });",
      "emit({ type: 'result', subtype: 'error', is_error: true, result: 'Please run /login' });",
      "process.exit(1);"
    );
  } else if (behavior === "error-exit-0" || behavior === "empty") {
    // A failed run that still exits 0, and an answer with no text, in both output modes.
    const result = behavior === "empty" ? { type: "result", is_error: false, result: "" } : { type: "result", subtype: "success", is_error: true, result: "API Error: 529 overloaded" };
    lines.push(`process.stdout.write(${JSON.stringify(JSON.stringify(result))} + "\\n");`);
  } else {
    // Capture invocation for assertions, then emit either the legacy JSON object
    // or stream-json NDJSON depending on the requested output format.
    lines.push(
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "const args = process.argv.slice(2);",
      "fs.writeFileSync(path.join(__dirname, 'invocation.json'), JSON.stringify(args));",
      "fs.writeFileSync(path.join(__dirname, 'stdin.txt'), fs.readFileSync(0));",
      "const format = args[args.indexOf('--output-format') + 1];",
      "if (format !== 'stream-json') { process.stdout.write(JSON.stringify({ result: '# Analysis\\n\\nstub markdown answer', model: 'claude-shim-model', usage: { input_tokens: 11, output_tokens: 7 }, extra: 'legacy-verbatim' })); process.exit(0); }",
      "const emit = (o) => process.stdout.write(JSON.stringify(o) + '\\n');",
      "emit({ type: 'system', subtype: 'init', tools: ['Read'] });",
      "emit({ type: 'assistant', message: { model: 'claude-shim-model', content: [ { type: 'tool_use', id: 'tu_1', name: 'Read', input: { file_path: 'app.js' } }, { type: 'text', text: '# Analysis\\n\\nstub markdown answer' } ] } });",
      "emit({ type: 'user', message: { content: [ { type: 'tool_result', tool_use_id: 'tu_1', is_error: false, content: 'line one\\nline two\\nline three' } ] } });",
      "emit({ type: 'system', subtype: 'post_turn_summary', status_detail: 'analyzed app.js' });",
      "emit({ type: 'result', subtype: 'success', is_error: false, result: '# Analysis\\n\\nstub markdown answer', usage: { input_tokens: 11, output_tokens: 7 } });"
    );
  }
  writeProgram(dir, "claude", lines.join("\n"));
  return dir;
}

function runWrapper(dir, inputPath, resultPath, extraEnv = {}) {
  // Hermetic: the wrapper's default output mode is governed by CW_AGENT_STREAM /
  // CW_NO_STREAM (claude-p-agent.js). Scrub them from the inherited env so the
  // "default mode" case tests the REAL default (stream-json) and each stream case
  // sets the toggle explicitly via extraEnv. Without this, an ambient
  // CW_AGENT_STREAM=0 (e.g. the release machine) flips the default to the legacy
  // json path and breaks the default-mode assertion — a false-red release gate.
  const baseEnv = { ...process.env };
  delete baseEnv.CW_AGENT_STREAM;
  delete baseEnv.CW_NO_STREAM;
  return spawnSync(process.execPath, [wrapper, inputPath, resultPath], {
    encoding: "utf8",
    env: { ...baseEnv, ...extraEnv, PATH: `${dir}${path.delimiter}${process.env.PATH}` },
    timeout: 30000
  });
}

function main() {
  const work = tmpDir("cw-wrapper-smoke-");
  const inputPath = path.join(work, "input.md");
  const resultPath = path.join(work, "result.md");
  const INPUT_MARKER = "Map the server boundaries of demo-repo (marker-7c1).";
  fs.writeFileSync(inputPath, `# Worker w-1\n\n- Result: ${resultPath}\n\n## Task\n\n${INPUT_MARKER}\n`, "utf8");

  // ---- 1+2: default happy path (legacy stdout/stderr contract) ---------------
  {
    const dir = shimDir("ok");
    const child = runWrapper(dir, inputPath, resultPath);
    assert.equal(child.status, 0, `wrapper exits 0 (stderr: ${child.stderr})`);

    const argv = JSON.parse(fs.readFileSync(path.join(dir, "invocation.json"), "utf8"));
    assert.ok(argv.includes("-p"), "claude invoked with -p");
    const prompt = fs.readFileSync(path.join(dir, "stdin.txt"), "utf8");
    assert.ok(prompt.includes(INPUT_MARKER), "the worker's FULL input.md content reaches the prompt, on stdin");
    assert.ok(!argv.some((arg) => arg.includes(INPUT_MARKER)), "the prompt is never passed as an argument");
    assert.ok(prompt.includes("cw:result"), "the cw:result contract is appended to the prompt");
    // No per-provider drift: claude must receive the SHARED canonical contract
    // verbatim (the old inline copy had swapped ASCII hyphens for em-dashes, so
    // this substring check failed against it).
    assert.ok(prompt.includes(RESULT_CONTRACT), "claude receives the shared canonical contract (no provider drift)");
    const allowed = argv[argv.indexOf("--allowedTools") + 1];
    assert.ok(allowed && !/write/i.test(allowed), `claude stays READ-ONLY (no Write tool): ${allowed}`);
    // Bash is not read-only either — an allowlist that grants it would let a
    // prompt-injected model run arbitrary shell despite the "read-only" claim.
    assert.ok(allowed && !/\bbash\b/i.test(allowed), `claude stays READ-ONLY (no Bash tool): ${allowed}`);
    assert.equal(argv[argv.indexOf("--output-format") + 1], "stream-json", "default wrapper uses stream-json mode by default");

    assert.equal(fs.readFileSync(resultPath, "utf8"), "# Analysis\n\nstub markdown answer", "claude's result markdown persisted to result.md by the wrapper");
    assert.equal(child.stderr, "", "default piped success is silent on stderr");
    const forwarded = JSON.parse(child.stdout);
    assert.equal(forwarded.model, "claude-shim-model", "claude's JSON carries the attested model");
    assert.equal(forwarded.usage.input_tokens, 11, "usage tokens forwarded for provenance");
    assert.equal(forwarded.result, "# Analysis\n\nstub markdown answer", "stream result reconstructed for CW");

    // Transcript ALWAYS on disk (Step-2/3 spec): even though the default screen view is SILENT
    // (Rule of Silence, asserted above), the wrapper writes the FULL narration + tool I/O to a
    // transcript.md next to result.md — the complete record is NEVER lost to a compact/silent view.
    const transcriptPath = path.join(work, "transcript.md");
    assert.ok(fs.existsSync(transcriptPath), "wrapper writes transcript.md next to result.md");
    const transcript = fs.readFileSync(transcriptPath, "utf8");
    assert.match(transcript, /# Agent transcript/, "transcript carries its header");
    assert.ok(transcript.includes("Read(app.js)"), "transcript records the tool I/O (Claude-tree label) even though the screen was silent");
    assert.ok(transcript.includes("⎿ 3 lines"), "transcript records the ⎿ tool-result summary (Read -> 3 lines)");
    assert.ok(transcript.includes("stub markdown answer"), "transcript records the model narration even though the screen was silent");
    console.log("wrapper: default stream-json prompt delivery + read-only + result persistence + provenance + transcript-on-disk ok");
  }

  // ---- 3: opt-in stream-json path ------------------------------------------
  {
    fs.rmSync(resultPath, { force: true });
    const dir = shimDir("ok");
    const child = runWrapper(dir, inputPath, resultPath, { CW_AGENT_STREAM: "1" });
    assert.equal(child.status, 0, `stream wrapper exits 0 (stderr: ${child.stderr})`);
    const argv = JSON.parse(fs.readFileSync(path.join(dir, "invocation.json"), "utf8"));
    assert.equal(argv[argv.indexOf("--output-format") + 1], "stream-json", "CW_AGENT_STREAM=1 opts into stream-json mode");
    assert.equal(fs.readFileSync(resultPath, "utf8"), "# Analysis\n\nstub markdown answer", "stream result text persisted to result.md");
    // CW_AGENT_STREAM=1 opts non-TTY into a PLAIN append-only trace (CI debuggability): the live
    // events render as `→ …` / `✓ … (Xs)` lines with ZERO ANSI/cursor bytes (rich is TTY-only).
    assert.ok(!/\x1b\[/.test(child.stderr), "non-TTY trace carries NO ANSI/cursor escapes");
    assert.match(child.stderr, /→ Read\(app\.js\)/, "the tool action is logged as a plain append-only line (Claude-tree label)");
    assert.match(child.stderr, /⎿ 3 lines/, "the tool result folds into a ⎿ summary line in the plain trace");
    assert.match(child.stderr, /✓ .*\(\d/, "the action folds to a ✓ line with elapsed time");
    // Default verbosity is COMPACT: the live trace shows the current action + folded tool lines,
    // but HIDES the model's narration/reasoning (that stays in the on-disk transcript).
    assert.ok(!child.stderr.includes("stub markdown answer"), "compact (non-verbose) trace hides the model narration");
    const forwarded = JSON.parse(child.stdout);
    assert.equal(forwarded.model, "claude-shim-model", "stream model reconstructed from assistant event");
    assert.equal(forwarded.usage.input_tokens, 11, "stream usage reconstructed from result event");
    assert.equal(forwarded.result, "# Analysis\n\nstub markdown answer", "stream result reconstructed for CW");
    console.log("wrapper: opt-in stream-json reconstruction ok");
  }

  // ---- 3b: --verbose surfaces the model narration inline; default hides it ----
  {
    fs.rmSync(resultPath, { force: true });
    const dir = shimDir("ok");
    const child = runWrapper(dir, inputPath, resultPath, { CW_AGENT_STREAM: "1", CW_VERBOSE: "1" });
    assert.equal(child.status, 0, `verbose wrapper exits 0 (stderr: ${child.stderr})`);
    assert.ok(!/\x1b\[/.test(child.stderr), "verbose non-TTY trace still carries NO ANSI/cursor escapes");
    assert.ok(child.stderr.includes("stub markdown answer"), "CW_VERBOSE=1 surfaces the full model narration inline");
    console.log("wrapper: --verbose surfaces narration; default compact hides it ok");
  }

  // ---- 3c: a prompt past the argument limit still reaches claude, both paths ----
  {
    const bigInput = path.join(work, "big-input.md");
    const BIG_MARKER = "end of a 1.2 MB worker input (marker-9e4).";
    fs.writeFileSync(bigInput, `# Worker w-big\n\n${"earlier phase result line\n".repeat(48000)}\n${BIG_MARKER}\n`, "utf8");
    for (const env of [{}, { CW_AGENT_STREAM: "0" }]) {
      fs.rmSync(resultPath, { force: true });
      const dir = shimDir("ok");
      const child = runWrapper(dir, bigInput, resultPath, env);
      assert.equal(child.status, 0, `a 1.2 MB prompt completes (${JSON.stringify(env)}; stderr: ${child.stderr.slice(0, 300)})`);
      const prompt = fs.readFileSync(path.join(dir, "stdin.txt"), "utf8");
      assert.ok(prompt.length > 1200000 && prompt.includes(BIG_MARKER), "the whole 1.2 MB prompt arrives on stdin");
      assert.equal(fs.readFileSync(resultPath, "utf8"), "# Analysis\n\nstub markdown answer", "result.md written for the big prompt");
    }
    console.log("wrapper: a 1.2 MB prompt reaches claude on stdin (stream and legacy json paths) ok");
  }

  // ---- 4: fail closed --------------------------------------------------------
  {
    fs.rmSync(resultPath, { force: true });
    const crash = runWrapper(shimDir("crash"), inputPath, resultPath);
    assert.notEqual(crash.status, 0, "crashing claude ⇒ wrapper exits nonzero");
    assert.ok(!fs.existsSync(resultPath), "no result.md on crash (CW records a failed hop, never a fabricated one)");

    const garbage = runWrapper(shimDir("garbage"), inputPath, resultPath);
    assert.notEqual(garbage.status, 0, "non-JSON claude output ⇒ wrapper exits nonzero");
    assert.ok(!fs.existsSync(resultPath), "no result.md on garbage output");
    console.log("wrapper: fail-closed on crash + garbage output ok");
  }

  // ---- 4b: empty-stderr failure surfaces the PARSED stdout result, not a bare code ----
  {
    fs.rmSync(resultPath, { force: true });
    const authErr = runWrapper(shimDir("auth-error"), inputPath, resultPath);
    assert.notEqual(authErr.status, 0, "auth-error shim exits nonzero");
    assert.ok(!fs.existsSync(resultPath), "no result.md on an auth-style failure");
    const logPath = path.join(work, "logs", "agent-stderr.log");
    assert.ok(fs.existsSync(logPath), "agent-stderr.log persisted for the failed hop");
    const log = fs.readFileSync(logPath, "utf8");
    assert.ok(log.includes("Please run /login"), "persisted log carries the PARSED stdout result, not just the bare exit code");
    console.log("wrapper: empty-stderr failure surfaces parsed stdout result (auth-style) ok");
  }

  // ---- 4c: a run that reports itself failed, or has no text, is no answer, though claude exits 0 ----
  for (const env of [{}, { CW_AGENT_STREAM: "0" }]) {
    for (const [behavior, reason] of [["error-exit-0", /reported an error \(exit 0\): API Error: 529 overloaded/], ["empty", /no result text/]]) {
      fs.rmSync(resultPath, { force: true });
      const child = runWrapper(shimDir(behavior), inputPath, resultPath, env);
      const at = `${behavior} ${JSON.stringify(env)}`;
      assert.equal(child.status, 1, `${at}: the wrapper exits 1`);
      assert.ok(!fs.existsSync(resultPath), `${at}: no result.md, so the error text is never a worker's answer`);
      assert.equal(child.stdout, "", `${at}: no report`);
      assert.match(fs.readFileSync(path.join(work, "logs", "agent-stderr.log"), "utf8"), reason, `${at}: the log says why`);
    }
  }
  console.log("wrapper: an error or an empty answer with exit 0 fails closed ok");

  // ---- 4d: keys in what the agent ran or said do not reach transcript.md ------
  {
    const dir = tmpDir("cw-claude-keys-");
    const event = { type: "assistant", message: { content: [
      { type: "tool_use", id: "t", name: "Bash", input: { command: "curl https://x.test" } },
      // Cut to 40 characters, these have no `@` or too few key characters left to know them by.
      { type: "tool_use", id: "u", name: "Bash", input: { command: "psql postgres://application_user:made-up-pw-66@db.x.test/main" } },
      { type: "tool_use", id: "v", name: "Bash", input: { command: `deploy --region x --with ${"s"}k-made-up-key-${"5".repeat(24)}` } },
      { type: "text", text: "The .env file says SERVICE_API_KEY=made-up-key-99 on line 3." },
    ] } };
    const said = { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", content: "DATABASE is https://application_user:made-up-pw-66@db.x.test/main" }] } };
    writeProgram(dir, "claude", `process.stdout.write(${JSON.stringify(`${JSON.stringify(event)}\n${JSON.stringify(said)}\n${JSON.stringify({ type: "result", result: "done" })}\n`)});`);
    const child = runWrapper(dir, inputPath, resultPath);
    assert.equal(child.status, 0, child.stderr);
    const transcript = fs.readFileSync(path.join(work, "transcript.md"), "utf8");
    assert.ok(!transcript.includes("made-up-key-99") && transcript.includes("SERVICE_API_***[REDACTED] on line 3."), `the key is hidden, the words stay: ${transcript}`);
    assert.ok(!transcript.includes("made-up"), `nor is a part of a key left by the cut to 40 characters: ${transcript}`);
    console.log("wrapper: transcript.md hides keys ok");
  }

  // ---- 5: doc-drift guard ----------------------------------------------------
  {
    const readme = fs.readFileSync(path.join(repoRoot, "README.md"), "utf8");
    assert.ok(readme.includes("builtin:claude"), "root README uses the working builtin agent template alias");
    assert.ok(!/--agent-command "claude -p"\s*$/m.test(readme), "root README does not advertise the broken bare claude -p agent command");
    // The explicit wrapper path is documented on the authoritative technical doc
    // (the beginner root README intentionally hides it behind builtin:claude).
    const doc = fs.readFileSync(path.join(pluginRoot, "docs", "reference.md"), "utf8");
    assert.ok(doc.includes("claude-p-agent.js"), "the reference points at the wrapper the alias resolves to");
    console.log("wrapper: doc-drift guard ok");
  }

  // ---- 5: builtin:claude alias resolves to THIS wrapper (npx-safe config) ----
  {
    // v2 cutover: the flat dist/agent-config.js moved to dist/shell/agent-config.js.
    const { resolveAgentConfig } = agentConfigModule;
    const cfg = resolveAgentConfig({ "agent-command": "builtin:claude" }, {});
    assert.ok(cfg.command && cfg.command.includes("claude-p-agent.js"), "builtin:claude expands to the packaged wrapper (absolute path — npx/global installs work)");
    assert.ok(cfg.command.includes("{{input}}") && cfg.command.includes("{{result}}"), "expanded template carries the worker substitutions");
    assert.throws(() => resolveAgentConfig({ "agent-command": "builtin:nope" }, {}), /Unknown builtin agent template/, "unknown builtin fails closed with the available list");
    console.log("wrapper: builtin:claude alias resolution ok");
  }

  fs.rmSync(work, { recursive: true, force: true });
  console.log("claude-p-agent-wrapper-smoke: ok (input.md → prompt; read-only claude; result persisted; provenance forwarded; fail-closed; docs guarded)");
}

main();
