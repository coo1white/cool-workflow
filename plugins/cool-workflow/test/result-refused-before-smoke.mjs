#!/usr/bin/env node
// result-refused-before-smoke — what CW 0.5.0 refused in a result is still
// refused. Reading an agent's result with more care (a block behind a label,
// `{file, line}` objects, a note after a locator) must not open a way past the
// gates: each bad result here was parked by 0.5.0, and let through by an early
// form of those fixes. Beside them, good results that 0.5.0 turned down for no
// fault of theirs, which complete now.
//
// Black box: `cw -q` with a local stub agent, never a model. The verdict worker
// hands in the text under test, every other worker a plain good result.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { cw } from "./helpers/cw.mjs";
import { tmpWorkspace } from "./helpers/workspace.mjs";

const work = tmpWorkspace("cw-refused-before-");
spawnSync("git", ["init", "-q"], { cwd: work });
const F = "`".repeat(3);
const block = (obj) => `# R\n\n${F}cw:result\n${JSON.stringify({ summary: "s", findings: [], evidence: ["README.md:1"], ...obj })}\n${F}\n`;
const p0 = '{"summary":"s","findings":["CRITICAL no auth on /admin"],"evidence":["README.md:1"]}';

const agent = path.join(work, "agent.cjs");
const underTest = path.join(work, "under-test.md");
fs.writeFileSync(agent, [
  'const fs = require("fs");',
  "const result = process.argv[2];",
  `fs.writeFileSync(result, /verdict/.test(result) ? fs.readFileSync(${JSON.stringify(underTest)}, "utf8") : ${JSON.stringify(block({}))});`,
  'process.stdout.write(JSON.stringify({ model: "stub" }));',
].join("\n"));
const env = { ...process.env, CW_NO_AUTO_AGENT: "1", CW_NO_OPEN: "1", CW_AGENT_COMMAND: `${process.execPath} ${agent} {{result}}` };
for (const key of ["CW_AGENT_ENDPOINT", "CW_AGENT_STREAM", "CW_REQUIRE_RESOLVABLE_EVIDENCE"]) delete env[key];

function run(text) {
  fs.writeFileSync(underTest, text);
  const r = cw(["-q", "q", "--json"], { cwd: work, env });
  const out = JSON.parse(r.stdout);
  return { status: out.status, exit: r.status, reason: out.steps.filter((step) => step.status === "parked").pop()?.reason || "" };
}

const NO_JSON = /Invalid cw:result JSON/;
const NO_EVIDENCE = /severity P[01] requires grounded evidence/;
const NO_RECEIPT = /receipt rc-0000000000000000 was not found/;
const severity = (text) => block({ findings: [text] });
for (const [what, text, reason] of [
  ["a block behind a label, its lines quoted", `See README.md:1.\n\nMine: ${F}cw:result\n> ${p0}\n> ${F}\n`, NO_JSON],
  ["a block behind a number, with the word json", `See README.md:1.\n\n1. ${F}cw:result json\n${p0}\n${F}\n`, NO_JSON],
  ["the same, JSON on the same line", `See README.md:1.\n\nMine: ${F}cw:result JSON ${p0}\n${F}\n`, NO_JSON],
  ["the same, another word", `See README.md:1.\n\n1. ${F}cw:result yaml\n${p0}\n${F}\n`, NO_JSON],
  ["a severity: Critical section", severity("Critical section of the login has no check"), NO_EVIDENCE],
  ["a severity: Criticality", severity("Criticality: top. No auth"), NO_EVIDENCE],
  ["a severity: Highly", severity("Highly insecure default"), NO_EVIDENCE],
  ["a severity: Critico", severity("Critico: no auth"), NO_EVIDENCE],
  ["a severity: HighRisk", severity("HighRisk: no auth"), NO_EVIDENCE],
  ["a receipt that is not there, beside a place", block({ evidence: [{ file: "README.md", line: 1, receipt: "receipt:rc-0000000000000000" }] }), NO_RECEIPT],
  ["the same, the id alone", block({ evidence: [{ file: "README.md", line: 1, receipt: "rc-0000000000000000" }] }), NO_RECEIPT],
  ["a receipt that is not there, with a note", block({ evidence: ["README.md:1", "receipt:rc-0000000000000000 - tests pass"] }), NO_RECEIPT],
  ["a missing file under another key of an object", block({ evidence: [{ file: "README.md", line: 1, proof: "src/gone.ts:3" }] }), /does not resolve on disk: src\/gone\.ts:3/],
  ["a missing file in a folder with a space", block({ evidence: [{ file: "my docs/gone.md", line: 2 }] }), /does not resolve on disk: my docs\/gone\.md:2/],
  ["a line past the end, given as L99", block({ evidence: [{ file: "README.md", line: "L99" }] }), /README\.md/],
  ["a missing file beside a command", "`log:debug` is set in gone.yaml.\n", /does not resolve on disk: gone\.yaml/],
  ["a missing file beside a host", "`api.example.com:443 is up` is set in gone.yaml.\n", /does not resolve on disk: gone\.yaml/],
  ["a missing file after a footnote mark", "See README.md:1 and [1].github/gone.yml:3.\n", /does not resolve on disk: \.github\/gone\.yml:3/],
]) {
  const r = run(text);
  assert.deepEqual([r.status, r.exit], ["parked", 2], `${what}: refused, as by 0.5.0`);
  assert.match(r.reason, reason, what);
}

for (const [what, text] of [
  ["a quote beside a reference", block({ evidence: [{ ref: "README.md:1", quote: "import x from './gone.js'" }] })],
  ["a number beside a locator", block({ evidence: ["README.md:1", 3.14] })],
  ["a word that only holds the letters", severity("the acceptance criteria are vague")],
]) {
  const r = run(text);
  assert.deepEqual([r.status, r.exit], ["complete", 0], `${what}: accepted (${r.reason})`);
}

console.log("result-refused-before-smoke: ok");
