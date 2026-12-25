#!/usr/bin/env node
// resultnormalize-evidence-entries — the envelope's `evidence` holds only
// strings. A `{file, line}` entry becomes `file:line`, and the code or note
// beside it is not a citation, but a receipt is; any other entry that is not
// text gives the locators it holds, or nothing. A finding that names its place
// as `path` + `line` keeps the line.

import assert from "node:assert/strict";
import { normalizeResultEnvelope } from "../../../dist/core/pipeline/result-normalize.js";

const envelope = (obj) => normalizeResultEnvelope("```cw:result\n" + JSON.stringify({ summary: "s", ...obj }) + "\n```");
const evidence = (list) => envelope({ findings: [], evidence: list }).evidence;

assert.deepEqual(evidence(["z.ts:9", { file: "src/a.ts", line: 3 }]), ["z.ts:9", "src/a.ts:3"], "an object entry reads as file:line, in its place");
assert.deepEqual(evidence([{ path: "src/a.ts", line: "3-5" }, { file: "src/b.ts" }]), ["src/a.ts:3-5", "src/b.ts"]);
assert.deepEqual(evidence([{ path: "src/a.ts", lines: "3-5" }, { file: "Makefile", line: 2 }]), ["src/a.ts:3-5", "Makefile:2"]);
assert.deepEqual(evidence([{ file: "src/a.ts", line: null }, { file: "src/a.ts", line: "top" }]), ["src/a.ts", "src/a.ts"], "a line that is no number is left out");
// Every way to give the line is read, so that a line past the end is found out.
for (const [entry, want] of [
  [{ line: "L99" }, "a.ts:99"], [{ line: "10:5" }, "a.ts:10"], [{ lines: [2, 99] }, "a.ts:2-99"], [{ line: 3, endLine: 99 }, "a.ts:3-99"],
  [{ start_line: 9, end_line: 12 }, "a.ts:9-12"], [{ line_number: 99 }, "a.ts:99"], [{ startLine: 99 }, "a.ts:99"], [{ range: { start: 1, end: 99 } }, "a.ts:1-99"], [{ line: "lines 3 to 5" }, "a.ts:3-5"],
  [{ range: { start: { line: 3 }, end: { line: 99 } } }, "a.ts:0"],
]) assert.deepEqual(evidence([{ file: "a.ts", ...entry }]), [want], JSON.stringify(entry));
assert.deepEqual(evidence([["a.ts", 99], ["b.ts", 1, 9], ["c.ts", "9-11"]]), ["a.ts:99", "b.ts:1-9", "c.ts:9-11"], "a file and its line as a list");
assert.deepEqual(evidence([{ filePath: "a.ts", line: 2 }]), ["a.ts:2"]);
// What stands beside the place under any other key is cited too, so it is checked.
for (const [beside, want] of [
  [{ proof: "src/gone.ts:3" }, "src/gone.ts:3"], [{ source: "conf/gone.yaml" }, "conf/gone.yaml"], [{ path: "conf/gone.yaml" }, "conf/gone.yaml"], [{ related: ["src/gone.ts:3"] }, "src/gone.ts:3"],
  [{ also: { file: "src/gone.ts", line: 3 } }, "src/gone.ts:3"], [{ receipts: ["rc-0123456789abcdef"] }, "receipt:rc-0123456789abcdef"], [{ check: "see `receipt:rc-0123456789abcdef`" }, "receipt:rc-0123456789abcdef"],
]) assert.deepEqual(evidence([{ file: "README.md", line: 1, ...beside }]), ["README.md:1", want], JSON.stringify(beside));
assert.deepEqual(evidence([{ file: "my docs/gone.md" }]), ["docs/gone.md"], "with a space and no line it cannot be looked up whole: not taken for good");
assert.deepEqual(evidence([{ file: "src/a.ts", line: 3, symbol: "app.listen", code: 'import x from "./gone.js";', note: "see `x.y`" }]), ["src/a.ts:3"], "what the entry quotes is not a second file to look for");
assert.deepEqual(evidence([{ file_path: "src/a.ts", line: 3, code: "x from './gone.js'" }, { filename: "src/b.ts", start_line: 5, snippet: "./gone.js" }]), ["src/a.ts:3", "src/b.ts:5"]);
assert.deepEqual(evidence([{ locator: "src/a.ts:3", quote: "x from './gone.js'" }, { location: "src/b.ts:4", note: "see gone.js" }]), ["src/a.ts:3", "src/b.ts:4"], "a key that holds the place comes before a quote");
for (const text of [{ quote: "import x from './utils/b.js'" }, { snippet: "see lib/c.ts" }, { note: "same as src/b.ts:4" }]) {
  assert.deepEqual(evidence([{ file: "src/a.ts", line: 1, ...text }, { ref: "src/a.ts:2", ...text }]), ["src/a.ts:1", "src/a.ts:2"], "a quote or a note beside the place is no citation");
}
for (const receipt of ["receipt:rc-0123456789abcdef", "rc-0123456789abcdef", "receipt:rc-0123456789abcdef, the tests pass"]) {
  assert.deepEqual(evidence([{ file: "a.ts", line: 1, receipt }]), ["a.ts:1", "receipt:rc-0123456789abcdef"], "a receipt beside a place is still cited, so it is still checked");
}
assert.deepEqual(evidence([{ path: "the login/logout flow", line: 3 }]), [], "prose with a slash in it names no file");
assert.deepEqual(evidence([{ path: "src/my file.ts", line: 3 }]), ["src/my file.ts:3"]);
assert.deepEqual(evidence([{ file: "docs/My File.md", line: 2 }, { path: "docs/My File.md", line: "2-3" }]), ["docs/My File.md:2", "docs/My File.md:2-3"], "a space in the path does not cut it");
assert.deepEqual(evidence([{ file: "the docs", line: 2 }]), [], "words that name no file are no evidence");
assert.deepEqual(evidence([["src/b.ts:3", "src/a.ts:4 (why)"], [{ file: "a.ts", line: 1 }]]), ["src/b.ts:3", "src/a.ts:4 (why)", "a.ts:1"], "a list in the list is read entry by entry");
assert.deepEqual(evidence([{ path: "the login flow", note: "in src/b.ts:4" }]), ["src/b.ts:4"], "a path that is prose names no file");
assert.deepEqual(evidence(["a.ts:1", 42, 3.14, null, true, {}, { note: "looks fine" }]), ["a.ts:1"], "an entry with no locator is not evidence");
assert.deepEqual(evidence([{ receipt: "receipt:rc-0123456789abcdef" }, ["b.ts:2"]]), ["receipt:rc-0123456789abcdef", "b.ts:2"]);
assert.deepEqual(evidence([null]), [], "no usable entry reads as an empty list");
assert.deepEqual(evidence(["free text", "a.ts:1", "a.ts:1"]), ["free text", "a.ts:1", "a.ts:1"], "text entries stay as written");

const findings = envelope({ findings: [{ id: "a", path: "src/a.ts", line: 10 }, { id: "b", evidence: [{ file: "src/b.ts", line: 2 }] }, { id: "c", line: "src/c.ts:7" }, { id: "d", file: "src/d.ts", line: 5, refs: ["src/e.ts:1"] }, { id: "e", path: "src/f.ts", line: 6, evidence: ["src/g.ts:2"] }, { id: "f", file: "src/h.ts", line: 4, detail: "it imports './e.js'" }], evidence: ["a.ts:1"] }).findings;
assert.deepEqual(findings.map((f) => f.evidence), [["src/a.ts:10"], ["src/b.ts:2"], ["src/c.ts:7"], ["src/d.ts:5", "src/e.ts:1"], ["src/f.ts:6", "src/g.ts:2"], ["src/h.ts:4"]]);

// A deep value is not read again at each depth. The call stack on macOS is smaller
// than on Linux and ends before 2,500; a result nested deeper than that is refused.
const started = performance.now();
evidence([JSON.parse(`${'{"file":"a.ts","range":'.repeat(1000)}1${"}".repeat(1000)}`)]);
assert.ok(performance.now() - started < 500, "1,000 ranges in one another are read in no time");

console.log("resultnormalize-evidence-entries: ok");
