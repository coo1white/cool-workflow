#!/usr/bin/env node
// hash-stringify-divergence (milestone 0) — pins the two named, divergent
// stringify-before-hash behaviors that the byte-compat hash rule
// requires to stay separately named and separately tested: this is the
// single biggest named judge risk in the whole rebuild (Open risk #1). A
// naive "collapse to one function with a flag" implementation would pass
// the easy cases.

import assert from "node:assert/strict";
import {
  stableStringify,
  ledgerStableStringify,
  telemetryStableStringify,
} from "../../dist/core/hash.js";

// --- Shared behavior: all three sort object keys recursively -------------
{
  const a = { b: 1, a: { z: 1, y: 2 } };
  const b = { a: { y: 2, z: 1 }, b: 1 };
  assert.equal(stableStringify(a), stableStringify(b), "stableStringify sorts keys recursively");
  assert.equal(
    ledgerStableStringify(a),
    ledgerStableStringify(b),
    "ledgerStableStringify sorts keys recursively"
  );
  assert.equal(
    telemetryStableStringify(a),
    telemetryStableStringify(b),
    "telemetryStableStringify sorts keys recursively"
  );
}

// --- ledgerStableStringify: NO special-casing of top-level undefined -----
// (src/core/hash.ts's ledgerStableStringify — a top-level undefined is not a real
// call site in practice, but must not silently behave like the telemetry
// variant.)
{
  assert.equal(
    ledgerStableStringify(undefined),
    stableStringify(undefined),
    "ledgerStableStringify must behave exactly like the shared primitive at the top level"
  );
  assert.equal(
    typeof ledgerStableStringify(undefined),
    "undefined",
    "ledgerStableStringify(undefined) must be JS undefined, not the string \"null\""
  );
}

// --- telemetryStableStringify: top-level undefined -> the literal string
// "null" (src/core/trust/telemetry-attestation.ts's stableStringify). This is the exact
// point of divergence from ledgerStableStringify.
{
  assert.equal(
    telemetryStableStringify(undefined),
    "null",
    'telemetryStableStringify(undefined) must be the literal string "null"'
  );
  assert.notEqual(
    telemetryStableStringify(undefined),
    ledgerStableStringify(undefined),
    "the two variants must genuinely diverge at top-level undefined"
  );
}

// --- telemetryStableStringify matches ledgerStableStringify/stableStringify
// on every NON-undefined-top-level input (the two are identical except at
// that one edge). -----------------------------------------------------------
{
  const value = { usage: { input_tokens: 10 }, runId: "r1", taskId: "t1", promptDigest: "sha256:ab" };
  assert.equal(
    telemetryStableStringify(value),
    stableStringify(value),
    "telemetryStableStringify must match the shared primitive on ordinary object input"
  );
}

process.stdout.write("hash-stringify-divergence: ok\n");
