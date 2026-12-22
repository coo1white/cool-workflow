#!/usr/bin/env node
// resultnormalize-bracket-paths — locators found in plain text: a path with a
// bracketed folder is taken whole, never as the piece after the bracket.
//
// The fault this guards: in `app/blog/[slug]/page.tsx:2` or
// `app/(auth)/login.tsx:1` (the folder names Next.js uses) only
// `/page.tsx:2` was found. That names no file, so a right verdict written in
// plain Markdown was refused three times and parked. The same regex took time
// that grew with the square of a long word: 80 KB of base64 took 4 seconds,
// a megabyte many minutes.

import assert from "node:assert/strict";
import { normalizeResultEnvelope } from "../../../dist/core/pipeline/result-normalize.js";

const found = (text) => normalizeResultEnvelope(text).evidence;

assert.deepEqual(found("See app/blog/[slug]/page.tsx:2 and app/(auth)/login.tsx:1."), ["app/(auth)/login.tsx:1", "app/blog/[slug]/page.tsx:2"]);
assert.deepEqual(found("The page is pages/post/[...id].tsx:4-9"), ["pages/post/[...id].tsx:4-9"]);
assert.deepEqual(found("The page is app/docs/[[...slug]]/page.tsx:2"), ["app/docs/[[...slug]]/page.tsx:2"]);

// The line stays with its path in each form the gate reads, so it is checked.
assert.deepEqual(found("See a.ts#L3, b.ts#L3-L5, c.ts:3–5, d.ts:L3, f.ts:3,5 and e.md#setup"), ["a.ts#L3", "b.ts#L3-L5", "c.ts:3–5", "d.ts:L3", "f.ts:3,5"]);

// Brackets round a locator, or after it, are not part of it.
assert.deepEqual(found("It is open (src/a.ts:3), see [src/b.ts:1](src/c.ts:2) and [here](docs/d.md)."), ["docs/d.md", "src/a.ts:3", "src/b.ts:1", "src/c.ts:2"]);
assert.deepEqual(found("As noted [1]README.md:1, or 见README.md:2。"), ["README.md:1", "README.md:2"]);

assert.deepEqual(found("As noted [1].github/workflows/ci.yml:3, or (2).env.d/x.sh."), [".env.d/x.sh", ".github/workflows/ci.yml:3"]);
// A folder in brackets that cannot be read whole leaves a tail that is not found: refused, not passed over.
assert.deepEqual(found("See app/[my slug]/gone.ts:3 and README.md:1."), ["/gone.ts:3", "README.md:1"]);
// Code in the text is not a path: `.name.map` is no file.
assert.deepEqual(found("It reads rows[0].name.map and get(x).name.map, see README.md:1"), ["README.md:1"]);

// A long word is read once, not once from each of its letters or brackets.
const started = Date.now();
assert.deepEqual(found(`data:image/png;base64,${"iVBORw0KGgo/".repeat(20000)}\n\nREADME.md:1`), ["README.md:1"]);
for (const unit of ["/[a].", "/(a)/", "/[[a]].", "[a]/", "a/[", "a].", "[a].b/", "[a].b/c.d", "].b/", "]/a", ")/a.b"]) found(`${unit.repeat(300000 / unit.length)} README.md:1`);
assert.ok(Date.now() - started < 5000, "240 KB of base64, or 300 KB of brackets, is read in no time");

console.log("resultnormalize-bracket-paths: ok");
