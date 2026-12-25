#!/usr/bin/env node
// auto-receipt-hook.mjs — PreToolUse hook for the Bash tool: a test run
// becomes a CW receipt by itself (docs/reference.md, "Test runs in Claude
// Code"). Reads the hook input JSON on stdin. When the command is one plain
// test command (`npm test`, `pytest -x`, `go test ./...`, ...), it prints
// Claude Code's PreToolUse JSON with `updatedInput`, which runs
//   cw check --tee -- <the same command>
// instead. `--tee` passes the command's stdout, stderr and exit code through
// unchanged and adds one receipt line on stderr. Anything else: exit 0, no
// output, no change.
//
// It never decides a permission: no `permissionDecision` is printed, so
// Claude Code runs its normal permission check on the changed command
// (https://code.claude.com/docs/en/hooks, "PreToolUse decision control").
//
// Off: CW_AUTO_RECEIPT=off. Skipped when the `cw` on PATH has no `check --tee`:
// none, one older than 0.5.0, or another tool of that name (the rewrite names
// `cw`, the command the user and their permission rules know; a path into the
// plugin's versioned cache would change on every update). Skipped too when the
// test program is not on PATH: a shell function or alias, which `cw`, not
// being a shell, cannot run.
//
// The command string is reused only when it is ONE simple command: no
// pipe, `&`, `;`, redirect, subshell, backtick, `$`, backslash or newline. Then the
// shell splits `cw check --tee -- <cmd>` into the same words as `<cmd>`,
// after three fixed words. Nothing from the input is quoted or built into
// new syntax.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The first words of a test command, then a space or the end.
const TEST_RE = /^(?:(?:npm|pnpm|yarn|bun) (?:test|run test[\w:.-]*)|npx (?:vitest|jest)|pytest|go test|cargo test|make test)(?:\s|$)/;
// Shell syntax that makes more than one simple command, or changes where
// output goes. `$` covers `$(` and variables; a variable would still split
// the same way, but no test command needs one here.
const COMPOUND_RE = /[|&;<>()`$\n\r\\]/;

export function rewrite(input, env = process.env) {
  if (/^(?:off|0|false|no)$/i.test(String(env.CW_AUTO_RECEIPT || ""))) return null;
  const toolInput = input && input.tool_name === "Bash" && input.tool_input;
  if (!toolInput || typeof toolInput.command !== "string") return null;
  const command = toolInput.command.trim();
  if (!TEST_RE.test(command) || COMPOUND_RE.test(command)) return null;
  if (!onPath(command.split(/\s/)[0], env)) return null;
  // Asked only for a test command; a missing `cw` gives no stdout.
  const help = spawnSync("cw", ["check", "--help"], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 });
  if (!/cw check[^]*--tee/.test(help.stdout || "")) return null;
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      updatedInput: { ...toolInput, command: `cw check --tee -- ${command}` },
    },
  };
}

function onPath(name, env) {
  for (const dir of String(env.PATH || "").split(":")) {
    if (!dir) continue;
    try {
      fs.accessSync(path.join(dir, name), fs.constants.X_OK);
      return true;
    } catch {}
  }
  return false;
}

function isMain() {
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

// Fail open: a hook fault must never stop a Bash call; the command then runs
// as it was, with no receipt. (Imported by its smoke, it reads no stdin.)
if (isMain()) {
  let stdin = "";
  process.stdin.on("data", (d) => {
    stdin += d;
  });
  process.stdin.on("end", () => {
    try {
      const out = rewrite(JSON.parse(stdin));
      if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
    } catch {}
    process.exit(0);
  });
}
