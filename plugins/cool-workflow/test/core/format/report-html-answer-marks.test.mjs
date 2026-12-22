#!/usr/bin/env node
// report-html-answer-marks — report.md writes a heading or list mark in the
// agent's answer as `\#` or `\-`, so that it makes no heading or list. A
// Markdown viewer does not show that backslash, and report.html must not either.

import assert from "node:assert/strict";
import { reportToHtml } from "../../../dist/core/format/report-html.js";

/** The page's part below the band. */
const page = (markdown) => reportToHtml(markdown).split('<div class="prose')[1];

const answer = page(["## Answer", "", "\\# Verdict", "Yes.", "\\---", "  \\## Why", "\\===", "- one", "  \\# two", "- \\- a.ts:1", "- \\* b.ts:2", ""].join("\n"));
assert.match(answer, /<p># Verdict<\/p>/, "the mark is shown as the agent wrote it");
assert.match(answer, /<p>---<\/p>/, "also the line under a heading");
assert.match(answer, /<p>## Why<\/p>/, "also one set in by some spaces");
assert.match(answer, /<p>===<\/p>/);
assert.match(answer, /<li>one\s# two<\/li>/, "also in a bullet that goes on");
assert.match(answer, /<li>- a\.ts:1<\/li>\s*<li>\* b\.ts:2<\/li>/, "also a list mark in an evidence entry");
assert.equal(answer.match(/<h[1-6]>/g).length, 1, "none of them is a heading");

// Any other backslash is the text's own.
const rest = page(["C:\\#tmp", "\\d+ is a pattern", "```", "\\# in code", "```", "a \\# b", ""].join("\n"));
for (const kept of ["C:\\#tmp", "\\d+ is a pattern", "\\# in code", "a \\# b"]) assert.ok(rest.includes(kept), kept);

console.log("report-html-answer-marks: ok");
