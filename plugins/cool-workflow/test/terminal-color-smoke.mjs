#!/usr/bin/env node
// terminal-color-smoke — the color switches, on a real pseudo terminal.
//
// The live view of a lone agent is drawn by its wrapper, in a child process.
// CW gave that child a fixed env with no NO_COLOR and no TERM, so
// `NO_COLOR=1 cw -q ... -claude` still drew in color, and a TERM=dumb
// terminal got colors and cursor moves. A stub agent with the real
// createRenderer stands in for a vendor here.
//
// Text on stdout was colored when STDERR was a terminal: `cw help | cat`,
// typed in a terminal, put escape bytes in the pipe, and `cw help 2>log` had
// no color. Each stream is asked about its own text only.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRenderer } from "../scripts/agents/agent-adapter-core.mjs";
import { CLI } from "./helpers/cw.mjs";
import { hasTerminal, onTerminal, quote } from "./helpers/pty.mjs";
import { tmpWorkspace } from "./helpers/workspace.mjs";

const COLOR = /\x1b\[[0-9;]*m/;
const work = tmpWorkspace("cw-terminal-color-");
spawnSync("git", ["init", "-q"], { cwd: work });
const base = { ...process.env, CW_NO_AUTO_AGENT: "1", CW_NO_OPEN: "1", TERM: "xterm-256color" };
for (const name of ["NO_COLOR", "CW_NO_COLOR", "FORCE_COLOR", "CW_AGENT_STREAM", "CW_NO_STREAM", "CW_DRIVE_PROGRESS"]) delete base[name];

function liveViewOnDumbTerminal() {
  const drawn = (env) => {
    let text = "";
    const view = createRenderer({ env, stderr: { isTTY: true, columns: 80, write: (s) => (text += s) } });
    view.action("Read(a.ts)");
    view.finishLive();
    return text;
  };
  assert.match(drawn({ TERM: "xterm" }), /\x1b\[\?25l/, "a normal terminal gets the live view");
  assert.equal(drawn({ TERM: "dumb" }), "", "TERM=dumb: no cursor moves, no live view");
  assert.equal(drawn({ TERM: "dumb", CW_AGENT_STREAM: "1" }).includes("\x1b"), false);
  assert.match(drawn({ TERM: "dumb", CW_AGENT_STREAM: "1" }), /→ Read\(a\.ts\)\n/, "asked for, the plain trace is there");
}

function liveViewOfTheAgent() {
  const agent = path.join(work, "agent.mjs");
  const core = pathToFileURL(path.resolve(import.meta.dirname, "..", "scripts", "agents", "agent-adapter-core.mjs")).href;
  fs.writeFileSync(
    agent,
    [
      'import fs from "node:fs";',
      `import { createRenderer } from ${JSON.stringify(core)};`,
      'const view = createRenderer({ label: "stub" });',
      'view.action("Read(a.ts)");',
      "view.finishLive();",
      'const fence = "`".repeat(3);',
      "fs.writeFileSync(process.argv[3], `# R\\n\\n${fence}cw:result\\n${JSON.stringify({ summary: 's', findings: [], evidence: ['README.md:1'] })}\\n${fence}\\n`);",
    ].join("\n")
  );
  const run = (env, flag = "") => onTerminal(`${quote(process.execPath)} ${quote(CLI)} -q hi ${flag} --agent-command ${quote(`node ${agent} {{input}} {{result}}`)} > /dev/null`, { cwd: work, env: { ...base, ...env } });
  const plain = run({});
  assert.match(plain, /stub · 1 step/, "the agent's live view is on the terminal");
  assert.match(plain, COLOR, "with color when nothing turns it off");
  for (const [name, out] of [["NO_COLOR", run({ NO_COLOR: "1" })], ["CW_NO_COLOR", run({ CW_NO_COLOR: "1" })], ["--no-color", run({}, "--no-color")]]) {
    assert.match(out, /stub · 1 step/, `${name}: the live view stays`);
    assert.doesNotMatch(out, COLOR, `${name}: no color in the agent's live view`);
  }
  const dumb = run({ TERM: "dumb" });
  assert.match(dumb, /\[drive\] ==> Verdict ✓/, "TERM=dumb: CW's own lines are there");
  assert.equal(dumb.includes("\x1b"), false, "TERM=dumb: no escape at all");
}

function eachStreamByItself() {
  fs.writeFileSync(path.join(work, "bad.json"), "{\n");
  const cli = `${quote(process.execPath)} ${quote(CLI)}`;
  const out = path.join(work, "out.txt");
  const split = (args, to) => {
    const terminal = onTerminal(`${cli} ${args} ${to} out.txt`, { cwd: work, env: base });
    return { terminal, file: fs.readFileSync(out, "utf8") };
  };
  // Every command that prints styled text on stdout, then the --tee line,
  // which is on stderr.
  for (const args of ["help", "report verify-bundle bad.json", "check -- false", "check -- true", "check list", "check show rc-0123456789abcdef"]) {
    const piped = split(args, ">");
    assert.notEqual(piped.file, "", `cw ${args}: wrote to stdout`);
    assert.equal(piped.file.includes("\x1b"), false, `cw ${args} > file, typed in a terminal: no escape byte in the file`);
    assert.match(split(args, "2>").terminal, COLOR, `cw ${args} 2> file: stdout is the terminal, so it has color`);
  }
  const tee = "check --tee -- echo hi";
  assert.match(split(tee, ">").terminal, COLOR, "--tee: the receipt line on a terminal has color");
  assert.equal(split(tee, "2>").file.includes("\x1b"), false, "--tee: the receipt line in a file has none");
}

liveViewOnDumbTerminal();
if (hasTerminal) {
  liveViewOfTheAgent();
  eachStreamByItself();
}
console.log(`terminal-color-smoke: ok${hasTerminal ? "" : " (no pseudo terminal here: those checks not run)"}`);
