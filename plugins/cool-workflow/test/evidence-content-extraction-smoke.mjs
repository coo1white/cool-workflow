#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { resolveEvidenceLocator } from "../dist/core/trust/evidence-grounding.js";
import { tmpDir } from "./helpers/workspace.mjs";

// v2 made core/trust/evidence-grounding pure: it never imports fs/path itself.
// resolveEvidenceLocator/unresolvedFileEvidence take injected (exists, isAbsolute,
// resolve) predicates; we pass the same ones src/shell/commit.ts does.
const pathOps = {
  exists: fs.existsSync,
  isAbsolute: path.isAbsolute,
  resolve: (base, rel) => path.resolve(base, rel)
};
const tmp = tmpDir("cw-evidence-content-");
const testFile = path.join(tmp, "test.ts");
fs.writeFileSync(testFile, "line one\nline two\nline three has evidence\nline four\n", "utf8");

// --- Evidence resolution in default strict mode ---
// This test runs in the smoke runner sandbox with CW_REQUIRE_RESOLVABLE_EVIDENCE=0,
// so unresolvedFileEvidence returns [] (shape-only check). We verify the resolution
// primitives directly instead, which are pure functions unaffected by the env var.
const resolvedR = resolveEvidenceLocator(testFile, [tmp], pathOps.exists, pathOps.isAbsolute, pathOps.resolve);
assert.equal(resolvedR, "resolved", "existing file locator must resolve");

const unresolvedR = resolveEvidenceLocator("/no/such/file.ts:42", [tmp], pathOps.exists, pathOps.isAbsolute, pathOps.resolve);
assert.equal(unresolvedR, "unresolved", "missing file locator must be unresolved");

// unresolvedFileEvidence is gated by requireResolvableEvidence(). In the smoke
// sandbox (CW_REQUIRE_RESOLVABLE_EVIDENCE=0) it always returns []. In production
// (default) it would return the unresolved entries. Verify the primitive instead.
const file = path.join(tmp, "real.txt");
fs.writeFileSync(file, "evidence content\n", "utf8");
const locators = [`${file}:1`, `https://example.com`, `exitCode:0`];
for (const loc of locators) {
  const r = resolveEvidenceLocator(loc, [tmp], pathOps.exists, pathOps.isAbsolute, pathOps.resolve);
  if (loc === `${file}:1`) assert.equal(r, "resolved", `"${loc}" must resolve`);
  else assert.notEqual(r, "unresolved", `"${loc}" must not be flagged unresolved`);
}

// --- Strict mode (default production path) verification ---
// Spawn a child with CW_REQUIRE_RESOLVABLE_EVIDENCE=1 to verify the production
// gate rejects unresolvable file-style evidence.
const strictProbe = [
  'const assert = require("node:assert/strict");',
  'const fs = require("node:fs");',
  'const path = require("node:path");',
  // v2 dist path + pure signature: unresolvedFileEvidence(evidence, baseDirs, ops, env)
  // where ops = { exists, isAbsolute, resolve }. Real callers pass real fs/path
  // (see src/shell/commit.ts); we do the same to keep the on-disk check intact.
  `const { unresolvedFileEvidence } = require(${JSON.stringify(path.join(import.meta.dirname, "..", "dist", "core", "trust", "evidence-grounding.js"))});`,
  "const ops = { exists: fs.existsSync, isAbsolute: path.isAbsolute, resolve: (base, rel) => path.resolve(base, rel) };",
  "const file = process.env.CW_EVIDENCE_FILE;",
  "const unresolved = unresolvedFileEvidence([file + ':1', '/no/such/path.ts:42', 'https://example.com', 'exitCode:0'], [process.env.CW_EVIDENCE_DIR], ops);",
  "assert.deepEqual(unresolved, ['/no/such/path.ts:42'], 'only the non-existent file must be flagged');",
  'process.stdout.write("evidence-strict-probe: ok\\n");',
  ""
].join("\n");
const probeFile = path.join(tmp, "probe.js");
fs.writeFileSync(probeFile, strictProbe, "utf8");
execFileSync(process.execPath, [probeFile], {
  env: { ...process.env, CW_REQUIRE_RESOLVABLE_EVIDENCE: "1", CW_EVIDENCE_FILE: file, CW_EVIDENCE_DIR: tmp },
  encoding: "utf8"
});

process.stdout.write("evidence-content-extraction-smoke: ok\n");
