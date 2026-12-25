#!/usr/bin/env node
// run-export-verify — verifyReportBundle on bundles a person may be handed.
// Offline: every bundle is made here and sealed with right digests, so only
// the thing under test can fail it.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { computeRecordHash, genesisPrevHash, reportedUsageDigest } from "../../dist/core/trust/telemetry-ledger.js";
import { verifyReportBundle } from "../../dist/shell/run-export.js";
import { tmpDir } from "../helpers/workspace.mjs";

const work = tmpDir("cw-run-export-verify-");
const hex = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

function entry(relativePath, content) {
  const bytes = Buffer.from(content);
  return { relativePath, role: "run-file", contentBase64: bytes.toString("base64"), sha256: hex(bytes), sizeBytes: bytes.length };
}

function sealed(files, extra = {}) {
  const rows = files.map((f) => ({ relativePath: f?.relativePath, role: f?.role, sha256: f?.sha256, sizeBytes: f?.sizeBytes }));
  return { schemaVersion: 2, run: { id: "run-1" }, files, integrity: { fileCount: files.length, manifestSha256: hex(JSON.stringify(rows)) }, ...extra };
}

function verify(bundle, options) {
  const file = path.join(work, "b.cwrun.json");
  fs.writeFileSync(file, JSON.stringify(bundle));
  return verifyReportBundle(file, options);
}

// A run file of some MB (a long log or result) must not break the base64 check.
{
  const r = verify(sealed([entry("workers/w1/agent.log", crypto.randomBytes(6 * 1024 * 1024))]));
  assert.equal(r.ok, true, JSON.stringify(r.failedChecks));
}
// The base64 check stays strict: length, padding, alphabet, spare bits.
for (const text of ["QQ", "QQ=", "Q===", "QR==", "QQ==QQ==", "Q-_=", "QQ==!", 7, null]) {
  const r = verify(sealed([{ ...entry("a", "A"), contentBase64: text }]));
  assert.deepEqual(r.failedChecks, [{ name: "archive-file", code: "archive-bad-base64" }], String(text));
}
assert.equal(verify(sealed([{ ...entry("a", "A"), contentBase64: " Q Q=\n= " }])).ok, true, "white space is passed over");

// Malformed input is a failed check, never a throw (cw would print no JSON).
const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const publicKeyPem = publicKey.export({ type: "spki", format: "pem" });
const refused = (name, bundle, expected, options) => {
  const r = verify(bundle, options);
  assert.equal(r.ok, false, name);
  assert.ok(r.failedChecks.some((c) => c.name === expected), `${name}: ${JSON.stringify(r.failedChecks)}`);
  return r;
};
const telemetry = (records, extra) => sealed([entry("telemetry.json", JSON.stringify({ records }))], extra);
refused("records: [null]", telemetry([null]), "telemetry-ledger");
refused("records: [1]", telemetry([1]), "telemetry-ledger");
refused("files: [null]", sealed([null]), "bundle");
refused("a relativePath with no text form", sealed([{ ...entry("a", "A"), relativePath: { toString: 1, valueOf: 1 } }, entry("b", "B")]), "bundle");
{
  const file = path.join(work, "deep.json");
  fs.writeFileSync(file, JSON.stringify(sealed([{ ...entry("a", "A"), sha256: "@" }])).replace('"@"', "[".repeat(50000) + "]".repeat(50000)));
  assert.equal(verifyReportBundle(file).failedChecks.at(-1).name, "bundle", "nesting past the stack");
}
{
  // Signed by the bundle's own key, over a taskId that has no text form.
  const usage = { input_tokens: 1 };
  const signed = { usage, runId: "run-1", taskId: { toString: 1, valueOf: 1 }, promptDigest: "p", resultDigest: "d" };
  const canonical = `{"promptDigest":"p","resultDigest":"d","runId":"run-1","taskId":{"toString":1,"valueOf":1},"usage":{"input_tokens":1}}`;
  const record = { ...signed, usage: undefined, schemaVersion: 1, reportedUsage: usage, reportedUsageDigest: reportedUsageDigest(usage), attestation: "attested", prevHash: genesisPrevHash("run-1") };
  record.usageSignature = crypto.sign(null, Buffer.from(canonical), privateKey).toString("base64");
  record.recordHash = computeRecordHash(record);
  const r = refused("a signed taskId with no text form", telemetry([record], { trust: { publicKeyPem } }), "bundle");
  assert.equal(r.signaturesReverified, 1, "the checks that ran keep their results");
  assert.equal(r.trustLevel, "unsigned");
}
refused("a report file that cannot be written", sealed([entry("report.md", "# R\n")]), "bundle", { extractReportTo: path.join(work, "no", "such", "folder.md") });

process.stdout.write("run-export-verify: ok\n");
