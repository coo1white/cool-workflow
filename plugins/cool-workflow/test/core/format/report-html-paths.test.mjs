#!/usr/bin/env node
// report-html-paths — a path in a code span and a link's target come through
// report.html as the result wrote them. `src/**/a.ts` is not a bold mark,
// `rows[i](x)` is not a link, and no tag ever lands inside an href.

import assert from "node:assert/strict";
import { reportToHtml } from "../../../dist/core/format/report-html.js";

/** What a browser shows for one line of a result: tags off, entities read. */
const page = (line) => /<p>(.*)<\/p>/.exec(reportToHtml(line))[1];
const read = (html) => html.replace(/<[^>]*>/g, "").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&lt;/g, "<").replace(/&amp;/g, "&");

const paths = "Look at `src/**/a.ts` and `test/**/b.ts`, then `rows[i](x)`.";
assert.equal(read(page(paths)), paths, "code spans keep every character");

assert.equal(page("**P1** see [the **bold** doc](docs/a.md) and **[b](docs/b.md)**"), '<strong>P1</strong> see <a href="docs/a.md">the <strong>bold</strong> doc</a> and <strong><a href="docs/b.md">b</a></strong>', "bold and links still work, also together");

const href = (line) => read(/<a href="([^"]*)">/.exec(page(line))[1]);
const starred = page("[a](https://example.com/**x**/y)");
assert.equal(href("[a](https://example.com/**x**/y)"), "https://example.com/**x**/y", "the stars stay in the target");
assert.doesNotMatch(starred, /strong/);
assert.equal(href("[w](https://example.com/A_(b))"), "https://example.com/A_(b)", "a target may hold a pair of brackets");
assert.equal(page("[x](javascript:alert(1))"), "[x](javascript:alert(1))", "an unsafe target stays text");
assert.equal(page("[see [b](docs/b.md)"), '[see <a href="docs/b.md">b</a>', "a bracket left open does not break the link after it");

// No open bracket starts a search to the end of the line.
const started = Date.now();
page("[".repeat(200000));
assert.ok(Date.now() - started < 5000, "200 KB of brackets is read in no time");

console.log("report-html-paths: ok");
