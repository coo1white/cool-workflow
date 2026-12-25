#!/usr/bin/env node
// evidence-line-col — a `path:line:col` locator, as compilers and grep
// print it, names the file and the line; the column is not checked. Before,
// `src/a.ts:10:5` was read as a file named `src/a.ts:10`, and `a.ts:10:5`
// (no folder) was not checked at all. `#L10`, the form of a GitHub link, and
// a range with a long dash (`:10–20`) are read the same way.

import assert from "node:assert/strict";
import { evidenceFilePath, isGroundedEvidence, lineCitedPastEnd, unresolvedFileEvidence } from "../../../dist/core/trust/evidence-grounding.js";

const files = { "/repo/src/a.ts": "one\ntwo\nthree\n", "/repo/b.md": "only\n" };
const ops = { exists: (p) => Object.hasOwn(files, p), isAbsolute: (p) => p.startsWith("/"), resolve: (base, rel) => `${base}/${rel}` };
const unresolved = (evidence) => unresolvedFileEvidence(evidence, ["/repo"], ops, {});
const pastEnd = (evidence) => lineCitedPastEnd(evidence, ["/repo"], ops, (p) => files[p]);

assert.deepEqual(["src/a.ts:2:5", "b.md:1:3", "src/a.ts:1-2:4", "/repo/b.md:1:1"].map(evidenceFilePath), ["src/a.ts", "b.md", "src/a.ts", "/repo/b.md"]);
assert.deepEqual(unresolved(["src/a.ts:2:5", "b.md:1:3"]), [], "a true citation is found");
assert.deepEqual(unresolved(["src/gone.ts:2:5", "gone.md:1:3"]), ["src/gone.ts:2:5", "gone.md:1:3"]);
assert.deepEqual(pastEnd(["src/a.ts:3:99", "src/a.ts:9:1"]), { path: "src/a.ts", line: 9, lines: 3 }, "the line is checked, the column is not");
assert.deepEqual(pastEnd(["b.md:4:1"]), { path: "b.md", line: 4, lines: 1 });
assert.equal(isGroundedEvidence("_a.ts:2:5"), true);
{
  const forms = ["#L2", "#L1-L3", "#L1-3", ":L2", ":1–3", ":1,3", "#L2:4"];
  assert.deepEqual(forms.map((f) => evidenceFilePath(`src/a.ts${f}`)), forms.map(() => "src/a.ts"));
  assert.deepEqual(unresolved(forms.flatMap((f) => [`src/a.ts${f}`, `src/gone.ts${f}`])), forms.map((f) => `src/gone.ts${f}`));
  assert.ok(forms.every((f) => isGroundedEvidence(`_a.md${f}`)), "grounded with no folder");
  assert.deepEqual(["src/a.ts#L9", "src/a.ts#L1-L9", "src/a.ts:1–9", "src/a.ts:1,9", "b.md#L9"].map((e) => pastEnd([e])?.line), [9, 9, 9, 9, 9], "a line past the end is refused in every form");
}
assert.deepEqual(unresolved(["gone.md:1,3"]), ["gone.md:1,3"], "two lines do not make it free text");
assert.equal(evidenceFilePath("12:30:45"), null, "a time is no file");
assert.equal(evidenceFilePath("exitCode:0"), null);

console.log("evidence-line-col: ok");
