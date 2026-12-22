#!/usr/bin/env node
// resultnormalize-block-choice — which text is the cw:result block. A ```
// inside a JSON string does not end it; one that is cut short is refused;
// with more than one block the last counts, since a worker ends its result
// with it; a block that holds null, a number or a text is refused with the
// same prefix as bad JSON.

import assert from "node:assert/strict";
import { normalizeResultEnvelope } from "../../../dist/core/pipeline/result-normalize.js";

const F = "```";
const block = (obj, space) => `${F}cw:result\n${JSON.stringify(obj, null, space)}\n${F}\n`;
const quoted = (detail) => ({ summary: "real", findings: [{ id: "f", severity: "P3", detail }], evidence: ["a.ts:1"] });

// A finding that quotes a code fence, or a whole cw:result block.
for (const detail of [`the docs show ${F}js\nx()\n${F} here`, `it prints ${F}`, `the prompt holds ${block({ summary: "inner", evidence: ["no.ts:1"] })}`]) {
  for (const space of [0, 2]) {
    const env = normalizeResultEnvelope(`# R\n\n${block(quoted(detail), space)}`);
    assert.equal(env.summary, "real", detail);
    assert.deepEqual(env.findings.map((f) => f.id), ["f"]);
  }
}

// The schema quoted first, then the real block. Text after it is allowed.
{
  const example = block({ summary: "EXAMPLE", findings: [], evidence: ["path/to/file.ts:12"] });
  assert.equal(normalizeResultEnvelope(`The schema is:\n\n${example}\nMine:\n\n${block(quoted("x"))}\nThat is "all".\n`).summary, "real");
  assert.equal(normalizeResultEnvelope(`${F}cw:result\n{ "summary": ..., }\n${F}\n${block(quoted("x"))}`).summary, "real", "an example that is not JSON");
  assert.throws(() => normalizeResultEnvelope(`${example}\n${F}cw:result\n{ bad\n${F}\n`), /^Error: Invalid cw:result JSON: /, "a bad last block is refused, never swapped for an earlier one");
}

// A block behind a quote mark, a list mark or a label is a block too, and is
// refused when it does not read: its findings are never dropped in silence.
for (const text of [`> ${F}cw:result\n> {"summary":"q"}\n> ${F}`, `> ${F}cw:result json\n> {"summary":"q"}\n> ${F}`, `1. ${F}cw:result\n   foo\n   ${F}`, `1. ${F}cw:result json\n{"summary":"q"}\n${F}`, `Mine: ${F}cw:result json {"summary":"q"}\n${F}`, `Mine: ${F}cw:result JSON\n{"summary":"q"}\n${F}`, `Mine: ${F}cw:result\n> {"summary":"q"}\n> ${F}`]) {
  assert.throws(() => normalizeResultEnvelope(`${text}\n`), /^Error: Invalid cw:result JSON: /, text);
  assert.throws(() => normalizeResultEnvelope(`${block(quoted("x"))}\n${text}\n`), /^Error: Invalid cw:result JSON: /, `after a good one: ${text}`);
}
assert.equal(normalizeResultEnvelope(`Mine: ${F}cw:result\n{"summary":"behind a label"}\n${F}`).summary, "behind a label");
assert.equal(normalizeResultEnvelope(`> ${F}cw:result\n> {"summary":"EXAMPLE"}\n> ${F}\n\n${block(quoted("x"))}`).summary, "real", "a quoted example before the real block");

// The words "cw:result" in a sentence do not open a block, but where there is no
// other, what stands behind them may be the result: refused, not read as text.
assert.equal(normalizeResultEnvelope(`I end with a ${F}cw:result block:\n\n${block(quoted("x"))}`).summary, "real");
for (const text of [`1. ${F}cw:result yaml\n{"findings":["P0 no auth"]}\n${F}`, `mid ${F}cw:result foo ${F}`]) {
  assert.throws(() => normalizeResultEnvelope(`See a.ts:1.\n${text}`), { message: "Invalid cw:result JSON: the block must start on its own line" });
}

// Shapes taken before are still taken: one line, CRLF, an indented block.
assert.equal(normalizeResultEnvelope(`${F}cw:result {"summary":"one line"}${F}`).summary, "one line");
assert.equal(normalizeResultEnvelope(`${F}cw:result\n{"summary":"C:\\\\dir \\"q\\""}\n${F} "after"`).summary, 'C:\\dir "q"');
assert.equal(normalizeResultEnvelope(block(quoted("x"), 2).replace(/\n/g, "\r\n")).summary, "real");
assert.equal(normalizeResultEnvelope(`- ${F}cw:result\n  {"summary":"in a list"}\n  ${F}\n`).summary, "in a list");

// A block that is never closed is read to the end; cut short, it is refused,
// so its findings are never dropped in silence.
assert.equal(normalizeResultEnvelope(`# R\n\n${F}cw:result\n${JSON.stringify(quoted("x"))}\n`).findings.length, 1);
assert.throws(() => normalizeResultEnvelope(`See a.ts:1.\n\n${F}cw:result\n{"summary":"s","findings":[{"id":"x","severity":"P0`), /^Error: Invalid cw:result JSON: /);

// A block inside a quote or a list mark is no JSON: refused, so that its
// findings are not dropped and the text round it taken in its place.
for (const mark of ["> ", ">", "* "]) {
  assert.throws(() => normalizeResultEnvelope(`See a.ts:1.\n\n${block(quoted("x"), 2).replace(/^(?=.)/gm, mark)}`), /^Error: Invalid cw:result JSON: /, mark);
}

for (const text of ["null", "7", '"text"']) {
  assert.throws(() => normalizeResultEnvelope(`${F}cw:result\n${text}\n${F}`), { message: "Invalid cw:result JSON: not a JSON object" });
}

// The time grows with the size of the text, not its square: 100 KB of the
// first text took seconds, 400 KB minutes.
for (const [what, text] of [
  ["a string cut short", `${F}cw:result\n{"summary":"${'\\"a'.repeat(350_000)}`],
  ["a string of backslashes cut short", `${F}cw:result\n{"summary":"${"\\\\".repeat(500_000)}`],
  ["open blocks", `x ${F}cw:result\n`.repeat(70_000)],
  ["spaces after an open block", `x ${F}cw:result${" ".repeat(1_000_000)}{`],
  ["spaces round the word json", `x ${F}cw:result${" ".repeat(500_000)}json${" ".repeat(500_000)}{`],
]) {
  const started = performance.now();
  assert.throws(() => normalizeResultEnvelope(text), /^Error: Invalid cw:result JSON: /, what);
  const ms = Math.round(performance.now() - started);
  assert.ok(ms < 2000, `1 MB of ${what} took ${ms} ms`);
}
{
  const start = performance.now();
  assert.equal(normalizeResultEnvelope("a".repeat(1_000_000)).evidence.length, 0);
  assert.ok(performance.now() - start < 2000, "one long unbroken word is read once");
}

console.log("resultnormalize-block-choice: ok");
