#!/usr/bin/env node
// evidence-locator-with-note — `src/a.ts:3 - the handler` is still a file
// citation: the file and the line are checked. Before, any space made the
// entry free text, so a verdict could cite a file that is not there by
// adding a note. Backticks round a true locator do not make it a file that
// is missing.

import assert from "node:assert/strict";
import { evidenceFilePath, isGroundedEvidence, lineCitedPastEnd, receiptIdsIn, resolveEvidenceLocator, unresolvedFileEvidence } from "../../../dist/core/trust/evidence-grounding.js";

const files = { "/repo/src/a.ts": "one\ntwo\nthree\n" };
const ops = { exists: (p) => Object.hasOwn(files, p), isAbsolute: (p) => p.startsWith("/"), resolve: (base, rel) => `${base}/${rel}` };
const unresolved = (evidence) => unresolvedFileEvidence(evidence, ["/repo"], ops, {});

const gone = ["src/gone.ts:3 - the handler", "src/gone.ts:3 (why)", "src/gone.ts:3: why", "src/gone.ts:3-5, and more", "`src/gone.ts:3` the handler", "src/gone.ts:3\nmore text", "src/gone.ts:3. Why", "src/gone.ts#L3 the handler", "src/gone.ts:3:5 error TS2322", "app/(gone)/x.ts:3 the page", "docker/Gonefile:3 - runs as root", "docker/Gonefile:3: runs as root", ".gone.yaml:3 the key", "app/(auth)/[id]/gone.tsx:3 - the form", "src/gone.d.ts:3:9 - why"];
assert.deepEqual(unresolved(gone), gone, "each names a file that is not there");
assert.deepEqual(unresolved(gone.slice(0, 9).map((entry) => entry.replace("gone", "a"))), [], "the same forms on a file that is there");
assert.deepEqual(unresolved(["`src/a.ts:3`", "`src/a.ts`"]), []);
assert.deepEqual(lineCitedPastEnd(["src/a.ts:3 - in the file", "src/a.ts:9 (not in it)"], ["/repo"], ops, (p) => files[p]), { path: "src/a.ts", line: 9, lines: 3 });
assert.equal(isGroundedEvidence("`a.ts:3`"), true);
assert.deepEqual(receiptIdsIn(["`receipt:rc-0123456789abcdef`"]), ["rc-0123456789abcdef"]);
for (const text of ["`receipt:ID` tests pass", "receipt:ID - why", "receipt:ID, all pass", "receipt:ID\nmore text", "`receipt:ID`: why", "receipt:ID."]) {
  assert.deepEqual(receiptIdsIn([text.replace("ID", "rc-0123456789abcdef")]), ["rc-0123456789abcdef"], `a note is no part of the id: ${text}`);
}
assert.deepEqual(receiptIdsIn(["receipt:rc-0123456789abcdef and receipt:rc-0000000000000000", "receipt:", "receipt:rc-0123456789abcdef/../x - why"]), ["rc-0123456789abcdef", "rc-0000000000000000", "", "rc-0123456789abcdef/../x"], "each one is cited, so each one is checked");

// A receipt with a second place behind it: that place would go unread, so the entry is no receipt id.
for (const more of ["src/gone.ts:3", "gone.ts:3", "`src/a.ts#L99`", "conf/gone.yaml"]) assert.deepEqual(receiptIdsIn([`receipt:rc-0123456789abcdef and ${more}`]), [`rc-0123456789abcdef and ${more}`], more);
for (const note of ["npm test", "12/12 passed", "(exit 0 at 1a2b3c4)", "in 3.5 s, no and/or"]) assert.deepEqual(receiptIdsIn([`receipt:rc-0123456789abcdef ${note}`]), ["rc-0123456789abcdef"], note);

// Ticks round the start of a word are not round a locator: free text, as before.
for (const text of ["`gone.ts:3`(the handler)", "``gone.ts:3`"]) assert.equal(isGroundedEvidence(text), false, text);
assert.deepEqual(unresolved(["``src/gone.ts:3``", "``src/a.ts:3``"]), ["``src/gone.ts:3``"]);

// Free text, and a path with spaces and no line, are still not file checks.
for (const text of ["see src/gone.ts:3 for it", "some/path with spaces.ts", "GET /api/users", "12:30 - the log ends", "localhost:3000 answers", "127.0.0.1:8080 answers", "api.example.com:443 answered 200", "db.internal:5432 is open", "tests/unit:46 passed", "docker.io/library/node:20 is used", "v1.2:3 is out", "(src/gone.ts:3 the handler)", "[src/gone.ts:3 the handler]", '"src/gone.ts:3 the handler"', "'src/gone.ts:3 the handler'", "test:npm test"]) {
  assert.equal(evidenceFilePath(text), null, text);
}
assert.equal(resolveEvidenceLocator("https://x.y/z:3 - a page", ["/repo"], ops.exists, ops.isAbsolute, ops.resolve), "external");

// The time grows with the size of the entry.
for (const unit of [".a", ".a:1", "a", "1", ".a1:1-1:1", "`", " receipt:"]) {
  const started = performance.now();
  receiptIdsIn([`receipt:${unit.repeat(1_000_000 / unit.length)}`]);
  evidenceFilePath(unit.repeat(1_000_000 / unit.length));
  evidenceFilePath(`a.b:${unit.repeat(1_000_000 / unit.length)} x`);
  const ms = Math.round(performance.now() - started);
  assert.ok(ms < 2000, `1 MB of ${JSON.stringify(unit)} took ${ms} ms`);
}

console.log("evidence-locator-with-note: ok");
