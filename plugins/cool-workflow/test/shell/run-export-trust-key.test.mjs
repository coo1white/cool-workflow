#!/usr/bin/env node
// run-export-trust-key — `cw report verify-bundle` fails closed on the key it
// is told to use. A named key that is not a key (a missing file, a blank
// value, broken PEM) must fail the check: before, the signatures were left
// unchecked and the bundle still "verified" with exit 0. The bundle's own key
// is PEM text, never a path on the reader's machine. No key at all stays a
// pass that says "unsigned" (docs/reference.md, "Verify a bundle"). And
// `cw report bundle` seals in the key it is told to, or stops.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { signTelemetry } from "../../dist/core/trust/telemetry-attestation.js";
import { appendTelemetryAttestation } from "../../dist/shell/telemetry-ledger-io.js";
import { exportRun, verifyReportBundle } from "../../dist/shell/run-export.js";
import { cw } from "../helpers/cw.mjs";
import { tmpDir } from "../helpers/workspace.mjs";

delete process.env.CW_AGENT_ATTEST_PUBKEY;
const work = tmpDir("cw-trust-key-");
const key = crypto.generateKeyPairSync("ed25519");
const pem = key.publicKey.export({ type: "spki", format: "pem" }).toString();
const pub = path.join(work, "key.pub");
fs.writeFileSync(pub, pem);

// A run folder with one signed usage record.
const run = { id: "r1", createdAt: "2026-01-02T03:04:05.000Z", workflow: { id: "w", title: "W" }, paths: { runDir: path.join(work, "run") } };
const usage = { input_tokens: 1 };
const ctx = { runId: run.id, taskId: "map:a", promptDigest: `sha256:${"0".repeat(64)}` };
const usageSignature = signTelemetry(usage, key.privateKey.export({ type: "pkcs8", format: "pem" }).toString(), ctx);
appendTelemetryAttestation(run, { workerId: "w1", taskId: ctx.taskId, promptDigest: ctx.promptDigest, reportedUsage: usage, usageSignature, attestation: "attested" });
const plain = path.join(work, "plain.json");
exportRun(run, plain);
const withKey = path.join(work, "with-key.json");
exportRun(run, withKey, { trustPublicKey: pub });

const codes = (result) => result.failedChecks.map((c) => c.code);

// The good cases stay good.
assert.deepEqual([verifyReportBundle(plain).ok, verifyReportBundle(plain).trustKeySource], [true, "none"], "no key at all is still a pass");
const good = verifyReportBundle(plain, { pubkey: pub });
assert.deepEqual([good.ok, good.signaturesReverified], [true, 1], JSON.stringify(good.failedChecks));
assert.equal(verifyReportBundle(withKey, { pubkey: ` ${pem.replace(/\n$/, "")}` }).ok, true, "white space does not make another key");

// A named key that cannot be read is a failure, with or without a key in the bundle.
for (const file of [plain, withKey]) {
  const missing = verifyReportBundle(file, { pubkey: path.join(work, "no-such.pem") });
  assert.equal(missing.ok, false, "a --pubkey that is not there must not verify");
  assert.deepEqual(codes(missing), ["trust-key-unreadable"]);
  assert.equal(missing.trustKeySource, "argument");
}
assert.ok(codes(verifyReportBundle(plain, { pubkey: work })).includes("trust-key-unreadable"), "a folder is no key");
const other = crypto.generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }).toString();
assert.ok(codes(verifyReportBundle(withKey, { pubkey: other })).includes("trust-key-mismatch"));

process.env.CW_AGENT_ATTEST_PUBKEY = path.join(work, "no-such.pem");
assert.deepEqual(codes(verifyReportBundle(plain)), ["trust-key-unreadable"], "the environment key too");
delete process.env.CW_AGENT_ATTEST_PUBKEY;

const spaced = path.join(work, "spaced.pub");
fs.writeFileSync(spaced, `\n  ${pem}`);
assert.equal(verifyReportBundle(withKey, { pubkey: spaced }).signaturesReverified, 1, "white space before the key in its file is no fault");
fs.writeFileSync(spaced, " \n");
assert.deepEqual(codes(verifyReportBundle(withKey, { pubkey: spaced })), ["trust-key-unreadable"], "a file with white space only is no key");

// The key inside the bundle: broken text fails, and a path is never followed.
const withEmbedded = (publicKeyPem) => {
  const bundle = JSON.parse(fs.readFileSync(withKey, "utf8"));
  bundle.trust.publicKeyPem = publicKeyPem;
  const file = path.join(work, "embedded.json");
  fs.writeFileSync(file, JSON.stringify(bundle));
  return file;
};
for (const value of ["garbage", pem.replace("MCow", "@@@@"), pub, 7, [pem], { key: pem, format: "pem" }]) {
  const r = verifyReportBundle(withEmbedded(value));
  assert.deepEqual(codes(r), ["trust-key-unreadable"], `${JSON.stringify(value)} is no key`);
  assert.deepEqual([r.ok, r.trustKeySource, r.signatureKeyProvided, r.trustLevel], [false, "bundle", false, "unsigned"]);
}
// A FIFO named there would hang a reader that opened it.
const fifo = path.join(work, "fifo");
if (process.platform !== "win32" && spawnSync("mkfifo", [fifo]).status === 0) {
  const r = cw(["report", "verify-bundle", withEmbedded(fifo), "--json"], { cwd: work, timeout: 20_000 });
  assert.equal(r.status, 1, "the command ends");
  assert.deepEqual(codes(JSON.parse(r.stdout)), ["trust-key-unreadable"]);
}

// The command line: `--pubkey "$KEY"` with KEY unset must not turn the check off.
for (const flag of [["--pubkey", ""], ["--pubkey="], ["--pubkey"]]) {
  const r = cw(["report", "verify-bundle", plain, "--json", ...flag], { cwd: work });
  assert.equal(r.status, 1, `${JSON.stringify(flag)} must fail`);
  assert.doesNotMatch(r.stdout, /"ok": true/);
}

// `cw report bundle --with-trust-key`: a key that cannot be read stops the
// bundle; before, the bundle was made with no key in it, exit 0.
assert.equal(JSON.parse(fs.readFileSync(withKey, "utf8")).trust.publicKeyPem, pem);
for (const bad of [path.join(work, "no-such.pem"), "", true]) {
  const file = path.join(work, "not-made.json");
  assert.throws(() => exportRun(run, file, { trustPublicKey: bad }), /No bundle was written: .* names no key CW can read/, `${JSON.stringify(bad)} must stop the bundle`);
  assert.equal(fs.existsSync(file), false);
}

console.log("run-export-trust-key: ok");
