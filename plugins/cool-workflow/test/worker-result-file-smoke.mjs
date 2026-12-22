#!/usr/bin/env node
// worker-result-file-smoke — result.md is whatever the agent left there, so
// the drive must not hang, stop dead or be fooled by it.
//
// 1. A named pipe as result.md is turned down like any bad result; before,
//    the drive waited on it for ever, and Ctrl-C could not stop it.
// 2. A folder as result.md is turned down and cleared for the next try;
//    before, clearing it threw, cw stopped with a raw EISDIR, and every
//    --resume stopped at the same place. A link to a folder goes the same way,
//    and what it points at stays.
//
// Black box through scripts/cw.js, with a stub agent.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { tmpDir } from "./helpers/workspace.mjs";

const cwBin = path.resolve(import.meta.dirname, "..", "scripts", "cw.js");
const work = tmpDir("cw-worker-result-");

/** A run whose first task's agent runs `bad` (with `result`, the path) on its
 *  first two tries, and does well after that. */
function run(name, bad) {
  const dir = path.join(work, name);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "README.md"), "# target\n");
  spawnSync("git", ["init", "-q"], { cwd: dir });
  const agent = path.join(work, `${name}.js`);
  const tries = path.join(work, `${name}.tries`);
  fs.writeFileSync(agent, [
    'const fs = require("fs"), cp = require("child_process");',
    "const [input, result] = process.argv.slice(2);",
    "const fence = String.fromCharCode(96).repeat(3);",
    "const good = '# R\\n\\n' + fence + 'cw:result\\n' + JSON.stringify({ summary: 'stub', findings: [], evidence: ['README.md:1'] }) + '\\n' + fence + '\\n';",
    `const tries = ${JSON.stringify(tries)};`,
    "const n = /server-api/.test(result) ? (fs.existsSync(tries) ? fs.statSync(tries).size : 0) : 9;",
    "if (n < 2) { fs.appendFileSync(tries, 'x'); " + bad + " } else fs.writeFileSync(result, good);",
    "process.stdout.write(JSON.stringify({ model: 'stub' }));",
  ].join("\n"));
  const env = { ...process.env, CW_AGENT_COMMAND: `node ${agent} {{input}} {{result}}`, CW_NO_AUTO_AGENT: "1", CW_NO_OPEN: "1" };
  const child = spawnSync(process.execPath, [cwBin, "-q", "How does it work?", "--json"], { cwd: dir, env, encoding: "utf8", timeout: 30000, killSignal: "SIGKILL" });
  assert.equal(child.error, undefined, `${name}: the drive ends by itself`);
  assert.equal(child.status, 0, `${name}: the third try is taken (stderr: ${child.stderr})`);
  const out = JSON.parse(child.stdout);
  return out.steps.filter((step) => step.status === "failed").map((step) => step.reason);
}

const NOT_PLAIN = /result\.md rejected: Worker \S+ result\.md is not a plain file inside its worker folder; refusing to read it/;

{
  const refused = run("pipe", "cp.execFileSync('mkfifo', [result]);");
  assert.equal(refused.length, 2);
  for (const reason of refused) assert.match(reason, NOT_PLAIN);
  console.log("worker-result-file: a pipe is turned down, tried again ok");
}

{
  const refused = run("folder", "fs.mkdirSync(result); fs.writeFileSync(result + '/result.md', good);");
  assert.equal(refused.length, 2);
  for (const reason of refused) assert.match(reason, NOT_PLAIN);
  console.log("worker-result-file: a folder is turned down, cleared, tried again ok");
}

{
  const kept = path.join(work, "kept");
  fs.mkdirSync(kept);
  fs.writeFileSync(path.join(kept, "keep.txt"), "x");
  const refused = run("folder-link", `fs.symlinkSync(${JSON.stringify(kept)}, result);`);
  assert.equal(refused.length, 2);
  for (const reason of refused) assert.match(reason, NOT_PLAIN);
  assert.ok(fs.existsSync(path.join(kept, "keep.txt")), "the folder a link points at is not cleared");
  console.log("worker-result-file: a link to a folder is taken away, not its folder ok");
}

console.log("worker-result-file-smoke: ok");
