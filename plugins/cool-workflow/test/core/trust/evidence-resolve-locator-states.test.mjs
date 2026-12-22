#!/usr/bin/env node
// trustcore-evidence-resolve-locator-states — pins which locators
// unresolvedFileEvidence reports as missing on disk: a file-shaped one that
// is found nowhere, and never a URL, a token or prose.

import assert from "node:assert/strict";
import { unresolvedFileEvidence } from "../../../dist/core/trust/evidence-grounding.js";

const missing = (locator, baseDirs, o) => unresolvedFileEvidence([locator], baseDirs, o, {}).length === 1;

function ops({ existsSet = new Set(), isAbsolutePrefix = "/" } = {}) {
  return {
    exists: (p) => existsSet.has(p),
    isAbsolute: (p) => p.startsWith(isAbsolutePrefix),
    resolve: (base, rel) => `${base}/${rel}`,
  };
}

// A URL locator is no file check, regardless of baseDirs/exists.
{
  const o = ops();
  const result = missing("https://example.com/x", ["/repo"], o);
  assert.equal(result, false);
}

// Bare prose (no shape at all) is no file check.
{
  const o = ops();
  const result = missing("just some prose here", ["/repo"], o);
  assert.equal(result, false);
}

// A namespace:value token (grounded, but not file/URL shaped) is no file check.
{
  const o = ops();
  const result = missing("commit:abc123", ["/repo"], o);
  assert.equal(result, false);
}

// A relative file-style path that DOES exist under one of the baseDirs is
// found.
{
  const o = ops({ existsSet: new Set(["/repo/src/net.ts"]) });
  const result = missing("src/net.ts", ["/repo"], o);
  assert.equal(result, false);
}

// A relative file-style path that does NOT exist under any baseDir is
// missing.
{
  const o = ops({ existsSet: new Set() });
  const result = missing("src/missing.ts", ["/repo"], o);
  assert.equal(result, true);
}

// Multiple baseDirs: resolves against the FIRST one that has the file —
// order matters, first match wins.
{
  const o = ops({ existsSet: new Set(["/second/src/net.ts"]) });
  const result = missing("src/net.ts", ["/first", "/second"], o);
  assert.equal(result, false, "must check every baseDir, not just the first");
}

// An absolute path locator bypasses baseDirs entirely — checked directly.
{
  const o = ops({ existsSet: new Set(["/abs/path/file.ts"]) });
  const result = missing("/abs/path/file.ts", ["/repo"], o);
  assert.equal(result, false);
}

// An absolute path that does not exist -> missing (still checked
// directly, baseDirs never consulted).
{
  const o = ops({ existsSet: new Set() });
  const result = missing("/abs/missing.ts", ["/repo"], o);
  assert.equal(result, true);
}

// A locator with a :line suffix strips the suffix before resolving the
// path part against disk.
{
  const o = ops({ existsSet: new Set(["/repo/src/net.ts"]) });
  const result = missing("src/net.ts:42", ["/repo"], o);
  assert.equal(result, false, "the :line suffix must be stripped before checking existence");
}

// A locator with a :line-line RANGE suffix also strips correctly.
{
  const o = ops({ existsSet: new Set(["/repo/src/net.ts"]) });
  const result = missing("src/net.ts:10-20", ["/repo"], o);
  assert.equal(result, false);
}

// A path containing whitespace is no file check even
// if it superficially has a slash — the "no whitespace in pathPart" guard.
{
  const o = ops({ existsSet: new Set() });
  const result = missing("some/path with spaces.ts", ["/repo"], o);
  assert.equal(result, false, "a path containing whitespace must not be treated as a resolvable file locator");
}

// Empty baseDirs array with a relative file-style locator -> missing
// (nothing to resolve against, never throws).
{
  const o = ops({ existsSet: new Set() });
  const result = missing("src/net.ts", [], o);
  assert.equal(result, true);
}

// Falsy entries in baseDirs are filtered out before resolving (guards
// against a stray empty-string/undefined base dir crashing resolve()).
{
  const o = ops({ existsSet: new Set(["/repo/src/net.ts"]) });
  const result = missing("src/net.ts", ["", "/repo", null], o);
  assert.equal(result, false, "falsy baseDirs entries must be filtered, not passed to resolve()");
}

process.stdout.write("trustcore-evidence-resolve-locator-states: ok\n");
