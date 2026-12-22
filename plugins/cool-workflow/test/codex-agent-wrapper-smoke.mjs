#!/usr/bin/env node
// codex-agent-wrapper-smoke -- the Codex builtin agent adapter works without a
// live Codex login. A PATH shim stands in for `codex exec`.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import * as agentConfigModule from "../dist/shell/agent-config.js";
import { tmpDir } from "./helpers/workspace.mjs";
import { writeProgram } from "./helpers/program.mjs";

const pluginRoot = path.resolve(import.meta.dirname, "..");
const repoRoot = path.resolve(pluginRoot, "..", "..");
const wrapper = path.join(pluginRoot, "scripts", "agents", "codex-agent.js");

const RESULT = `# Analysis

codex shim answer

\`\`\`cw:result
{
  "summary": "codex shim answer",
  "findings": [],
  "evidence": ["README.md:1"]
}
\`\`\`
`;

function shimDir(behavior) {
  const dir = tmpDir("cw-codex-shim-");
  const source = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
if (${JSON.stringify(behavior)} === "early-exit") {
  process.stderr.write("codex shim: not logged in\\n");
  process.exit(7);
}
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => input += chunk);
process.stdin.on("end", () => {
  fs.writeFileSync(path.join(__dirname, "invocation.json"), JSON.stringify({ args, input }));
  if (${JSON.stringify(behavior)} === "crash") {
    process.stderr.write("codex shim boom");
    process.exit(3);
  }
  if (${JSON.stringify(behavior)} === "limit") {
    process.stdout.write(JSON.stringify({ type: "turn.failed", error: { message: "usage limit reached" } }) + "\\n");
    process.exit(1);
  }
  const finalPath = args[args.indexOf("--output-last-message") + 1];
  if (${JSON.stringify(behavior)} === "garbage") {
    fs.writeFileSync(finalPath, ${JSON.stringify(RESULT)});
    process.stdout.write("not-json\\n");
    process.exit(0);
  }
  // Real codex exec --json (>=0.139) schema: thread/turn events + usage, NO model field.
  process.stdout.write(JSON.stringify({ type: "thread.started", thread_id: "thr_shim" }) + "\\n");
  process.stdout.write(JSON.stringify({ type: "turn.started" }) + "\\n");
  process.stdout.write(JSON.stringify({ type: "item.completed", item: { type: "tool_call", name: "Read", input: { file_path: "README.md" } } }) + "\\n");
  process.stdout.write(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 13, output_tokens: 8 } }) + "\\n");
  if (${JSON.stringify(behavior)} !== "nofinal") fs.writeFileSync(finalPath, ${JSON.stringify(RESULT)});
  process.exit(0);
});
`;
  writeProgram(dir, "codex", source);
  return dir;
}

// A throwaway CODEX_HOME with a known configured model, so the wrapper's config
// fallback (real codex emits no model in its JSONL) is exercised deterministically.
let codexHome;
function makeCodexHome() {
  const dir = tmpDir("cw-codex-home-");
  fs.writeFileSync(path.join(dir, "config.toml"), 'model = "codex-config-model"\n', "utf8");
  return dir;
}

function runWrapper(dir, inputPath, resultPath, extraEnv = {}) {
  return spawnSync(process.execPath, [wrapper, inputPath, resultPath], {
    encoding: "utf8",
    env: {
      ...process.env,
      CODEX_HOME: codexHome,
      // Hermetic base: an ambient CW_RELEASE_REVIEW/CW_CODEX_SANDBOX/
      // CW_CODEX_REASONING_EFFORT (this smoke can itself run inside a real
      // release review, which sets CW_RELEASE_REVIEW=1 for the reviewer's whole
      // process tree) must never leak into a case that did not ask for it —
      // clear them here; a case that wants review mode passes it explicitly via
      // extraEnv below, which wins.
      CW_RELEASE_REVIEW: "",
      CW_CODEX_SANDBOX: "",
      CW_CODEX_REASONING_EFFORT: "",
      ...extraEnv,
      PATH: `${dir}${path.delimiter}${process.env.PATH}`
    },
    timeout: 30000
  });
}

function readInvocation(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, "invocation.json"), "utf8"));
}

function main() {
  codexHome = makeCodexHome();
  const work = tmpDir("cw-codex-wrapper-smoke-");
  const inputPath = path.join(work, "input.md");
  const resultPath = path.join(work, "result.md");
  const marker = "Check release path marker-codex-42.";
  fs.writeFileSync(inputPath, `# Worker w-1\n\n- Result: ${resultPath}\n\n## Task\n\n${marker}\n`, "utf8");

  {
    const dir = shimDir("ok");
    const child = runWrapper(dir, inputPath, resultPath);
    assert.equal(child.status, 0, `codex wrapper exits 0 (stderr: ${child.stderr})`);
    const invocation = readInvocation(dir);
    assert.deepEqual(invocation.args.slice(0, 2), ["exec", "--json"], "codex runs in exec JSONL mode");
    assert.ok(invocation.args.includes("--output-last-message"), "codex final response is written to a file");
    assert.deepEqual(invocation.args.slice(invocation.args.indexOf("--sandbox"), invocation.args.indexOf("--sandbox") + 2), ["--sandbox", "read-only"], "default worker/probe run stays read-only (POLA)");
    assert.deepEqual(invocation.args.slice(invocation.args.indexOf("-c"), invocation.args.indexOf("-c") + 2), ["-c", "model_reasoning_effort=low"], "default run stays low effort (speed)");
    // codex exec is non-interactive and never prompts; it has no --ask-for-approval flag.
    // Passing one makes `codex exec` exit 2 ("unexpected argument"). Keep it absent.
    assert.ok(!invocation.args.includes("--ask-for-approval"), "codex exec must NOT receive --ask-for-approval (rejected by codex >=0.139)");
    assert.equal(invocation.args[invocation.args.length - 1], "-", "prompt is fed on stdin");
    assert.ok(invocation.input.includes(marker), "worker input reaches codex stdin");
    assert.ok(invocation.input.includes("cw:result"), "cw result contract is appended");
    assert.equal(fs.readFileSync(resultPath, "utf8"), RESULT, "final message is persisted to result.md");
    assert.equal(child.stderr, "", "default piped success is silent on stderr");
    const report = JSON.parse(child.stdout);
    assert.equal(report.model, "codex-config-model", "model falls back to CODEX_HOME/config.toml (codex JSONL carries none)");
    assert.equal(report.usage.input_tokens, 13, "usage comes from codex turn.completed");
    assert.equal(report.result, RESULT, "stdout report carries final result for CW provenance");
  }

  {
    // Regression: an AMBIENT CW_RELEASE_REVIEW=1 (e.g. this smoke itself running
    // inside a real release review, whose whole process tree inherits the
    // signal) must not leak into a call that never asked for review mode. Found
    // live cutting v0.1.98 — runWrapper used to spread ...process.env with
    // nothing clearing this key, so "the default" silently became "workspace-write"
    // whenever the gate ran under review.
    const savedReview = process.env.CW_RELEASE_REVIEW;
    process.env.CW_RELEASE_REVIEW = "1";
    try {
      fs.rmSync(resultPath, { force: true });
      const dir = shimDir("ok");
      const child = runWrapper(dir, inputPath, resultPath);
      assert.equal(child.status, 0, `ambient-leak wrapper exits 0 (stderr: ${child.stderr})`);
      const invocation = readInvocation(dir);
      assert.deepEqual(
        invocation.args.slice(invocation.args.indexOf("--sandbox"), invocation.args.indexOf("--sandbox") + 2),
        ["--sandbox", "read-only"],
        "a call with no explicit CW_RELEASE_REVIEW stays read-only EVEN WHEN the ambient env has it set"
      );
    } finally {
      if (savedReview === undefined) delete process.env.CW_RELEASE_REVIEW;
      else process.env.CW_RELEASE_REVIEW = savedReview;
    }
  }

  {
    // RELEASE REVIEW path: CW_RELEASE_REVIEW=1 (the vendor-agnostic signal that
    // release-flow.mjs sets on the reviewer spawn) must raise codex to high effort
    // and a workspace-write sandbox so it can re-run the gate it judges. A
    // read-only/low reviewer can't execute the gate and fabricates verdicts.
    fs.rmSync(resultPath, { force: true });
    const dir = shimDir("ok");
    const child = runWrapper(dir, inputPath, resultPath, { CW_RELEASE_REVIEW: "1" });
    assert.equal(child.status, 0, `review-mode codex wrapper exits 0 (stderr: ${child.stderr})`);
    const invocation = readInvocation(dir);
    assert.deepEqual(invocation.args.slice(invocation.args.indexOf("--sandbox"), invocation.args.indexOf("--sandbox") + 2), ["--sandbox", "workspace-write"], "release review opens an exec-capable sandbox");
    assert.deepEqual(invocation.args.slice(invocation.args.indexOf("-c"), invocation.args.indexOf("-c") + 2), ["-c", "model_reasoning_effort=high"], "release review raises reasoning effort to high");
  }

  {
    // Explicit env overrides win over the review signal (operator escape hatch).
    fs.rmSync(resultPath, { force: true });
    const dir = shimDir("ok");
    const child = runWrapper(dir, inputPath, resultPath, {
      CW_RELEASE_REVIEW: "1",
      CW_CODEX_SANDBOX: "read-only",
      CW_CODEX_REASONING_EFFORT: "medium"
    });
    assert.equal(child.status, 0, `override codex wrapper exits 0 (stderr: ${child.stderr})`);
    const invocation = readInvocation(dir);
    assert.deepEqual(invocation.args.slice(invocation.args.indexOf("--sandbox"), invocation.args.indexOf("--sandbox") + 2), ["--sandbox", "read-only"], "explicit CW_CODEX_SANDBOX overrides the review signal");
    assert.deepEqual(invocation.args.slice(invocation.args.indexOf("-c"), invocation.args.indexOf("-c") + 2), ["-c", "model_reasoning_effort=medium"], "explicit CW_CODEX_REASONING_EFFORT overrides the review signal");
  }

  {
    // An unknown sandbox fails closed — never silently downgraded to read-only,
    // which would re-create the can't-verify failure mode this fix removes.
    fs.rmSync(resultPath, { force: true });
    const dir = shimDir("ok");
    const child = runWrapper(dir, inputPath, resultPath, { CW_CODEX_SANDBOX: "wide-open" });
    assert.notEqual(child.status, 0, "invalid CW_CODEX_SANDBOX fails closed");
    assert.ok(!fs.existsSync(resultPath), "no result.md on invalid sandbox");
    assert.match(child.stderr, /invalid CW_CODEX_SANDBOX/, "invalid sandbox is reported on stderr");
  }

  {
    fs.rmSync(resultPath, { force: true });
    const dir = shimDir("ok");
    const child = runWrapper(dir, inputPath, resultPath, { CW_AGENT_STREAM: "1" });
    assert.equal(child.status, 0, `stream codex wrapper exits 0 (stderr: ${child.stderr})`);
    assert.ok(!/\x1b\[/.test(child.stderr), "non-TTY trace carries NO ANSI/cursor escapes");
    assert.match(child.stderr, /→ codex: reading/, "CW_AGENT_STREAM=1 opts non-TTY into a plain append-only trace");
    assert.equal(fs.readFileSync(resultPath, "utf8"), RESULT, "stream path persists final message");
  }

  {
    fs.rmSync(resultPath, { force: true });
    const crash = runWrapper(shimDir("crash"), inputPath, resultPath);
    assert.notEqual(crash.status, 0, "crashing codex exits nonzero");
    assert.ok(!fs.existsSync(resultPath), "no result.md on crash");

    // codex that stops before it reads stdin, with a prompt larger than the
    // pipe holds: the write fails with EPIPE, which used to crash the wrapper
    // (exit 1, a stack trace, no log) and lose codex's own reason.
    const bigInput = path.join(work, "big-input.md");
    fs.writeFileSync(bigInput, `# Worker\n${"x".repeat(1024 * 1024)}\n`, "utf8");
    const early = runWrapper(shimDir("early-exit"), bigInput, resultPath);
    assert.equal(early.status, 7, `codex's own exit code is kept (stderr: ${early.stderr.slice(0, 200)})`);
    assert.equal(early.stderr, "codex shim: not logged in\n", "codex's own words, no stack trace");
    assert.match(fs.readFileSync(path.join(work, "logs", "agent-stderr.log"), "utf8"), /not logged in/, "and they are kept in the log");

    // A failure told only on stdout: its reason used to be lost ("codex exited 1").
    const limit = runWrapper(shimDir("limit"), inputPath, resultPath);
    assert.equal(limit.status, 1);
    assert.match(fs.readFileSync(path.join(work, "logs", "agent-stderr.log"), "utf8"), /^codex exited 1 .*usage limit reached\n$/, "the log holds codex's reason");

    const nofinal = runWrapper(shimDir("nofinal"), inputPath, resultPath);
    assert.notEqual(nofinal.status, 0, "missing final output fails closed");
    assert.ok(!fs.existsSync(resultPath), "no result.md when final output is missing");

    const garbage = runWrapper(shimDir("garbage"), inputPath, resultPath);
    assert.notEqual(garbage.status, 0, "non-JSONL codex stdout fails closed");
  }

  {
    const { resolveAgentConfig } = agentConfigModule;
    const cfg = resolveAgentConfig({ "agent-command": "builtin:codex" }, {});
    assert.ok(cfg.command && cfg.command.includes("codex-agent.js"), "builtin:codex expands to the packaged wrapper");
    assert.ok(cfg.command.includes("{{input}}") && cfg.command.includes("{{result}}"), "expanded template carries worker substitutions");
    assert.throws(() => resolveAgentConfig({ "agent-command": "builtin:nope" }, {}), /Unknown builtin agent template/, "unknown builtin fails closed");
  }

  fs.rmSync(work, { recursive: true, force: true });
  console.log("codex-agent-wrapper-smoke: ok");
}

main();
