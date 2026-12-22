#!/usr/bin/env node
// report-html-lines — report.html reads a result's lines whatever ends them,
// and in one pass. With CRLF ends its headings and bullets came out as plain
// text with their marks. A bullet that goes on over many lines was copied
// whole for each line: 1 MB took half a minute.

import assert from "node:assert/strict";
import { reportToHtml } from "../../../dist/core/format/report-html.js";

const page = (markdown) => reportToHtml(markdown).split('<div class="prose')[1];

const result = "## Found\n\n- one\n- two\n  goes on\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n```sh\nls\n```\nend";
assert.equal(page(result.replaceAll("\n", "\r\n")), page(result), "CRLF gives the same page as LF");
assert.match(page(result), /<li>two\s+goes on<\/li>/, "a bullet's next line stays in the bullet");

const started = Date.now();
const long = page(`- one${"\n  a".repeat(250_000)}\n- two`);
assert.equal(long.match(/<li>/g).length, 2);
assert.ok(Date.now() - started < 5000, "1 MB in one bullet is read in one pass");

console.log("report-html-lines: ok");
