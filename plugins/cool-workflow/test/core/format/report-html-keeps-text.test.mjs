#!/usr/bin/env node
// report-html-keeps-text — report.html shows all the text of an accepted
// result. Only the header's own "- Status: WORD" line is left out (it is the
// stamp), and only a table's second line can be its rule.

import assert from "node:assert/strict";
import { reportToHtml } from "../../../dist/core/format/report-html.js";

/** The page's part below the band, without the stamp's markup. */
const page = (markdown) => reportToHtml(markdown).split('<div class="prose')[1];

const html = page(["# T", "", "- Run: r1", "- Status: DONE", "", "## Results", "", "- Verdict: ship it after the fix", "- Verdict: FAILED", "- Status: FAILED", "  - Verdict: later", ""].join("\n"));
assert.match(html, /<li>Verdict: ship it after the fix<\/li>/, "a result's own verdict bullet is shown");
assert.match(html, /<li>Verdict: FAILED<\/li>/, "also a one-word one");
assert.match(html, /<li>Status: FAILED<\/li>/, "and one in the words of the header");
assert.match(html, /<li>Verdict: later<\/li>/, "and one a level down");
assert.match(html, /<b [^>]*>DONE<\/b>/, "the stamp is the header's");
assert.doesNotMatch(html, /<li>Status: DONE<\/li>/, "the header line is not shown twice");

const table = page(["| Check | Result |", "| --- | :---: |", "| - | - |", "| lint | ok |", "| --- | --- |"].join("\n"));
assert.equal(table.match(/<tr>/g).length, 4, "a head and three rows");
assert.match(table, /<tr><td>-<\/td><td>-<\/td><\/tr><tr><td>lint<\/td>/, "a row of dashes is a row");
assert.match(table, /<th>Check<\/th><th>Result<\/th><\/tr><\/thead><tbody><tr><td>-</, "the rule itself is not shown");

console.log("report-html-keeps-text: ok");
