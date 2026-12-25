#!/usr/bin/env node
// drive-stale-tty-claim — a terminal claim no wrapper holds any more does not
// silence the still-working line.
//
// The fault this guards: a wrapper that draws a live view holds a claim file,
// and the drive's still-working line keeps quiet while the file is there. A
// wrapper that was killed (by CW on the time limit, or by the system) never
// took its file away, so the line stayed quiet for the rest of the drive; and
// the file was named by pid alone, so a later cw with the same pid (each run
// in a fresh container has the same one) was quiet from its first round.
//
// 1. The lone Verify wrapper claims the terminal and is killed; the second
//    try is a silent one, and gets the line. No claim file is left.
// 2. A file left by an earlier process with this pid changes nothing.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { CLI } from "../helpers/cw.mjs";
import { tmpDir, tmpWorkspace } from "../helpers/workspace.mjs";

const tmp = tmpDir("cw-stale-claim-");
const coreUrl = pathToFileURL(path.resolve(import.meta.dirname, "../../scripts/agents/agent-adapter-core.mjs")).href;
const agent = path.join(tmp, "agent.mjs");
fs.writeFileSync(
  agent,
  [
    'import fs from "node:fs";',
    `import { createRenderer } from ${JSON.stringify(coreUrl)};`,
    "const [, , resultPath, phase, killedFile] = process.argv;",
    'if (phase === "Verify" && killedFile && !fs.existsSync(killedFile)) {',
    '  fs.writeFileSync(killedFile, "");',
    '  createRenderer({ stderr: { isTTY: true, columns: 80, write: () => {} }, label: "stub" }).action("working");',
    '  if (!fs.existsSync(process.env.CW_DRIVE_TTY_CLAIM)) throw new Error("the wrapper holds no claim");',
    '  process.kill(process.pid, "SIGKILL");',
    "}",
    "await new Promise((done) => setTimeout(done, 900));",
    'const fence = "`".repeat(3);',
    'fs.writeFileSync(resultPath, "# R\\n\\n" + fence + "cw:result\\n" + JSON.stringify({ summary: "s", findings: [], evidence: ["README.md:1"] }) + "\\n" + fence + "\\n");',
  ].join("\n")
);

/** One run by a shell that execs cw, so `setup` knows cw's own pid ($$). */
function run(setup, killedFile = "") {
  const repo = tmpWorkspace("cw-stale-claim-repo-");
  const claims = tmpDir("cw-stale-claim-tmp-");
  const env = { ...process.env, TMPDIR: claims, CW_HOME: path.join(tmp, "home"), CW_NO_AUTO_AGENT: "1", CW_NO_OPEN: "1", CW_DRIVE_PROGRESS: "1", CW_AGENT_STREAM: "1", CW_DRIVE_TICK_MS: "200" };
  for (const key of ["CW_AGENT_COMMAND", "CW_AGENT_TIMEOUT_MS", "CW_NO_STREAM"]) delete env[key];
  const args = [CLI, "-q", "q?", "--repo", repo, "--json", "--agent-command", `node ${agent} {{result}} {{phase}} ${killedFile}`];
  const child = spawnSync("/bin/sh", ["-c", `${setup}\nexec "$@"`, "sh", process.execPath, ...args], { cwd: repo, env, encoding: "utf8", timeout: 100000 });
  assert.equal(child.status, 0, child.stderr);
  return { stderr: child.stderr, left: fs.readdirSync(claims).filter((name) => name.endsWith(".claim")) };
}

{
  const { stderr, left } = run(":", path.join(tmp, "killed"));
  assert.match(stderr, /^\[drive\] ✗ .*\(Verify\) — .*trying again \(2\/3\)$/m, "the first Verify wrapper was killed");
  assert.match(stderr, /^\[drive\] {3}… Verify still working — /m, "the second try has the still-working line");
  assert.deepEqual(left, [], "the killed wrapper's claim file is gone");
}
{
  const { stderr } = run('echo 1 > "$TMPDIR/cw-drive-tty-$$.claim"');
  assert.match(stderr, /^\[drive\] {3}… Map still working — /m, "an old claim file with this pid does not silence the line");
}

console.log("drive-stale-tty-claim: ok");
