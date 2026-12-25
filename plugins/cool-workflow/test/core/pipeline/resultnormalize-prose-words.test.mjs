#!/usr/bin/env node
// resultnormalize-prose-words — evidence taken from a text. A word that only
// has a file's shape (`Node.js`, `console.log`) is not put beside a real
// locator, and "e.g" is never one. A bare file name still counts when the
// text has nothing better. Whole evidence entries are kept as before.

import assert from "node:assert/strict";
import { normalizeResultEnvelope, isEmptyCapture } from "../../../dist/core/pipeline/result-normalize.js";

const evidence = (text) => normalizeResultEnvelope(text).evidence;

assert.deepEqual(
  evidence("A Node.js app, e.g. it calls `console.log` on `/api/users`, i.e. it prints. See src/app.ts:3, docs/a.md, https://x.y/z and `src/b.ts:4`."),
  ["docs/a.md", "https://x.y/z", "src/app.ts:3", "src/b.ts:4"]
);
assert.deepEqual(evidence("The title is in README.md, e.g. at the top."), ["README.md"], "a bare name alone still counts");
assert.deepEqual(evidence("The leak is in a.c, e.g. at the top."), ["a.c"], "a file with a one-letter name is a file");
assert.ok(isEmptyCapture(normalizeResultEnvelope("All is fine, e.g. the tests, i.e. nothing to do.")), "free text is not evidence");

// Only a URL, or a file with a line or a folder, stands in for a bare name.
// Anything else in backticks must not hide a file that is gone.
for (const token of ["log:debug", "node:fs", "exit:0", "localhost:3000", "db.example.com:443 is up", "receipt:rc-0123456789abcdef", "/api/users", "GET http://x.y/z"]) {
  assert.deepEqual(evidence(`The flag \`${token}\` is set in gone.yaml.`), [token, "gone.yaml"].sort(), token);
}
assert.deepEqual(evidence("`receipt:rc-0123456789abcdef` shows it, see src/a.ts:3."), ["receipt:rc-0123456789abcdef", "src/a.ts:3"], "a cited receipt is never dropped: it is checked");
assert.deepEqual(evidence("The tests pass (receipt:rc-0123456789abcdef), see src/a.ts:3."), ["receipt:rc-0123456789abcdef", "src/a.ts:3"], "with no backticks too");
assert.deepEqual(evidence("`node:fs`, `exitCode:0` and `node dist/cli.js`, see gone.ts"), ["exitCode:0", "gone.ts", "node dist/cli.js", "node:fs"]);
assert.deepEqual(evidence("a Node.js leak at `src/Makefile:3`"), ["src/Makefile:3"]);

const block = (obj) => normalizeResultEnvelope("```cw:result\n" + JSON.stringify(obj) + "\n```");
assert.deepEqual(block({ summary: "a Node.js app", findings: [{ id: "f", detail: "seen in src/a.ts:3" }], evidence: [] }).evidence, ["src/a.ts:3"], "across all the texts of the block");
assert.deepEqual(block({ summary: "it is in gone.yaml", findings: [{ id: "README.md" }], evidence: [] }).evidence, ["README.md", "gone.yaml"], "a bare name as a whole text hides nothing");
assert.deepEqual(block({ summary: "s", findings: [{ id: "f", evidence: ["parser.ts", "src/a.ts:3"] }], evidence: ["a.ts:1"] }).findings[0].evidence, ["parser.ts", "src/a.ts:3"]);
assert.deepEqual(block({ summary: "leak in gone.ts", findings: [{ id: "auth:1" }], evidence: [] }).evidence, ["auth:1", "gone.ts"]);
assert.deepEqual(block({ summary: "s", findings: ["P1 leak in parser.ts"], evidence: ["a.ts:1"] }).findings[0].evidence, ["parser.ts"]);

// The time grows with the size of the text: 100 KB of slashes took seconds.
for (const unit of ["/", "/a.b", "/a.b:", "\\", "a:1", ".a", "/a:1.b"]) {
  const started = performance.now();
  assert.ok(evidence(`see \`${unit.repeat(1_000_000 / unit.length)}-\` and src/a.ts:3`).includes("src/a.ts:3"));
  const ms = Math.round(performance.now() - started);
  assert.ok(ms < 2000, `1 MB of ${JSON.stringify(unit)} took ${ms} ms`);
}

console.log("resultnormalize-prose-words: ok");
