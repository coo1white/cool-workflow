#!/usr/bin/env node
// hash-sha256-stablehash (milestone 0) — pins sha256/sha256Bytes, per
// the byte-compat rule "Hash dedup — three shapes, not one edge
// case" and SPEC/ledger-trust.md "Hash form", SPEC/state-core.md
// "Fingerprint / hash formats".

import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  sha256,
  sha256Bytes,
} from "../../dist/core/hash.js";

// sha256: prefixed "sha256:" + all 64 hex chars.
{
  const h = sha256("hello");
  assert.ok(h.startsWith("sha256:"), "sha256() must have sha256: prefix");
  assert.equal(h.length, "sha256:".length + 64, "sha256() must be 64 hex chars after the prefix");
  // Golden value: crypto.createHash("sha256").update("hello","utf8").digest("hex")
  const expectedHex = crypto.createHash("sha256").update("hello", "utf8").digest("hex");
  assert.equal(h, `sha256:${expectedHex}`, "sha256() must match a direct node:crypto sha256 of the utf8 bytes");
}

// sha256Bytes: BARE hex, no prefix — archive digests only. Never mixed with
// the other three spellings.
{
  const buf = Buffer.from("archive-bytes", "utf8");
  const h = sha256Bytes(buf);
  assert.equal(h.length, 64, "sha256Bytes() must be exactly 64 hex chars");
  assert.ok(!h.startsWith("sha256:"), "sha256Bytes() must NOT carry the sha256: prefix");
  const expectedHex = crypto.createHash("sha256").update(buf).digest("hex");
  assert.equal(h, expectedHex, "sha256Bytes() must match a direct node:crypto sha256 of the raw bytes");
}

process.stdout.write("hash-sha256-stablehash: ok\n");
