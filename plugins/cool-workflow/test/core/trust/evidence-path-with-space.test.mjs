#!/usr/bin/env node
// evidence-path-with-space — `my docs/a.md:9` is looked up on disk as any other
// `path:line` is.
//
// The fault this guards: an entry with a space before its file name was free
// text to the gate. A verdict that cited `my docs/gone.md:9`, or line 99 of a
// file of nine lines, was committed.

import assert from "node:assert/strict";
import { evidenceFilePath, lineCitedPastEnd, unresolvedFileEvidence } from "../../../dist/core/trust/evidence-grounding.js";

const files = { "/repo/my docs/a.md": "one\ntwo\n", "/repo/src/a.ts": "one\ntwo\nthree\n", "/repo/src/my page.ts": "one\n", "/my home/b.md": "one\n" };
const ops = { exists: (p) => Object.hasOwn(files, p), isAbsolute: (p) => p.startsWith("/"), resolve: (base, rel) => `${base}/${rel}` };
const unresolved = (evidence) => unresolvedFileEvidence(evidence, ["/repo"], ops, {});
const pastEnd = (entry) => lineCitedPastEnd([entry], ["/repo"], ops, (p) => files[p]);

const there = ["my docs/a.md:2", "`my docs/a.md:2`", "src/my page.ts:1", "/my home/b.md:1", "the page in src/a.ts:3", "The words my docs/a.md:1-2", "one two three four five six seven eight nine src/a.ts:1"];
assert.deepEqual(unresolved(there), []);
for (const entry of there) assert.equal(pastEnd(entry), null, entry);
const gone = ["my docs/gone.md:9", "`my docs/gone.md:9`", "src/my gone.ts:1", "the page in src/gone.ts:3", "/my home/gone.md:1-2"];
assert.deepEqual(unresolved(gone), gone);
assert.deepEqual(pastEnd("my docs/a.md:99"), { path: "my docs/a.md", line: 99, lines: 2 });
assert.equal(pastEnd("the page in src/a.ts:4").lines, 3);

// With no line, no folder or no file ending, words are still words.
for (const text of ["some/path with spaces.ts", "I read a.ts:3", "the image library/node:20", "GET /api/users:200", "it answers at http://localhost/a.js:3", "either/or, at 12:30", "tests in unit/all:46", "git show HEAD:src/a.ts:3"]) assert.equal(evidenceFilePath(text), null, text);

// The time grows with the size of the entry.
for (const unit of ["a ", "/", "/a.b", ".a", " /a.b:1", "a", ":/"]) {
  const started = Date.now();
  unresolved([`${unit.repeat(1_000_000 / unit.length)} x/a.b:1`, `x ${unit.repeat(1_000_000 / unit.length)}:1`]);
  assert.ok(Date.now() - started < 2000, `1 MB of ${JSON.stringify(unit)} took ${Date.now() - started} ms`);
}

console.log("evidence-path-with-space: ok");
