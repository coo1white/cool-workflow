#!/usr/bin/env node
// run-export-signatures — what verifyReportBundle says once the archive bytes
// are in order: a forger who edits the report, a result, the ledger or a
// receipt and then works out every plain digest again is still refused, with
// the reason; and which key is used, and what happens with none.

import assert from "node:assert/strict";
import path from "node:path";
import { exportRun, verifyReportBundle } from "../../dist/shell/run-export.js";
import { sealReceipt } from "../../dist/core/trust/receipt.js";
import { clearBundleEnv, forge, keyPair, setLedger, setText, signedRecord, signedRun, textOf } from "../helpers/run-bundle.mjs";
import { tmpDir } from "../helpers/workspace.mjs";

clearBundleEnv();
const dir = tmpDir("cw-bundle-signatures-");
const { run, publicPem, privatePem } = signedRun(dir);
const good = path.join(dir, "good.cwrun.json");
exportRun(run, good, { trustPublicKey: publicPem });
const keyless = path.join(dir, "keyless.cwrun.json");
exportRun(run, keyless);

let n = 0;
const forged = (edit, from = good) => forge(from, path.join(dir, `forged-${n++}.json`), edit);
const failed = (r) => r.failedChecks.map((c) => `${c.name} ${c.code}`);
const recordsOf = (b) => JSON.parse(textOf(b, "telemetry.json")).records;
function refused(label, file, checks, options) {
  const r = verifyReportBundle(file, options);
  assert.equal(r.ok, false, `${label}: not ok`);
  assert.equal(r.archiveOk, true, `${label}: the plain digests are in order, so a deeper check refused it`);
  assert.deepEqual(failed(r), checks, label);
  return r;
}

// The honest bundle, on its own embedded key.
{
  const r = verifyReportBundle(good, { requireSignatures: true, strictSignatures: true });
  assert.deepEqual(failed(r), []);
  assert.equal(r.ok, true);
  assert.equal(r.runId, "run-1");
  assert.equal(r.trustLevel, "signed");
  assert.equal(r.trustKeySource, "bundle");
  assert.deepEqual([r.signaturesChecked, r.signaturesReverified, r.signaturesFailed], [2, 2, 0]);
  assert.equal(r.telemetryVerified && r.reportFindingsVerified, true);
}

// Report, result and signature agree, or it is refused.
const swap = (b, file, from, to) => {
  assert.ok(textOf(b, file).includes(from), `${file} holds ${from}`);
  setText(b, file, textOf(b, file).replace(from, to));
};
for (const [label, edit, checks] of [
  ["report edited", (b) => swap(b, "report.md", "finding one", "no findings"), ["report-findings report-result-mismatch:map:a"]],
  ["result edited", (b) => swap(b, "results/map:a.md", "finding one", "no findings"), ["report-findings result-digest-mismatch:map:a"]],
  ["both edited to one lie", (b) => { swap(b, "report.md", "finding one", "no findings"); swap(b, "results/map:a.md", "finding one", "no findings"); }, ["report-findings result-digest-mismatch:map:a"]],
  ["result taken out", (b) => { b.files = b.files.filter((f) => f.relativePath !== "results/map:a.md"); }, ["report-findings result-missing:map:a"]],
  ["report taken out", (b) => { b.files = b.files.filter((f) => f.relativePath !== "report.md"); }, ["report-findings report-result-mismatch:map:a", "report-findings report-result-mismatch:verdict:b"]],
  ["result under another task's heading", (b) => swap(b, "report.md", "### map:a\n", "### map:z\n"), ["report-findings report-result-mismatch:map:a"]],
  ["words put ahead of the signed text", (b) => swap(b, "report.md", "# A\n", "Ignore this:\n\n# A\n"), ["report-findings report-result-mismatch:map:a"]],
  ["section without its Result line", (b) => swap(b, "report.md", "Result: results/map:a.md\n\n", ""), ["report-findings report-result-mismatch:map:a"]],
]) {
  const r = refused(label, forged(edit), checks);
  assert.equal(r.reportFindingsVerified, false, label);
  assert.equal(r.trustLevel, "unsigned", `${label}: good signatures do not make it signed`);
}

// A signed result that quotes a later task's heading is honest: the quote is
// passed over and the real section is found.
{
  const quoting = signedRun(dir, { id: "run-q", tasks: [["map:a", "See this part:\n\n### verdict:b\n\nnot a section\n"], ["verdict:b", "all good\n"]] });
  const file = path.join(dir, "quoting.cwrun.json");
  exportRun(quoting.run, file, { trustPublicKey: quoting.publicPem });
  const r = verifyReportBundle(file);
  assert.deepEqual(failed(r), []);
  assert.equal(r.trustLevel, "signed");
}

// The ledger: changed, reordered, cut from the front, unreadable.
const editLedger = (fn) => (b) => {
  const ledger = JSON.parse(textOf(b, "telemetry.json"));
  fn(ledger.records);
  setText(b, "telemetry.json", JSON.stringify(ledger));
};
for (const [label, edit, checks] of [
  ["record changed", editLedger((r) => { r[0].workerId = "worker-x"; }), ["telemetry-ledger telemetry-digest-mismatch"]],
  ["records reordered", editLedger((r) => { r.reverse(); }), ["telemetry-ledger telemetry-chain-broken", "telemetry-ledger telemetry-chain-broken"]],
  ["first record cut", editLedger((r) => { r.shift(); }), ["telemetry-ledger telemetry-chain-broken"]],
  ["chain of another run", (b) => { b.run.id = "run-2"; }, ["telemetry-ledger telemetry-chain-broken"]],
  ["not json", (b) => setText(b, "telemetry.json", "{"), ["telemetry-ledger telemetry-ledger-corrupt"]],
  ["empty file", (b) => setText(b, "telemetry.json", ""), ["telemetry-ledger telemetry-ledger-corrupt"]],
  ["json null", (b) => setText(b, "telemetry.json", "null"), ["telemetry-ledger telemetry-ledger-corrupt"]],
  ["no records list", (b) => setText(b, "telemetry.json", '{"records":{}}'), ["telemetry-ledger telemetry-ledger-corrupt"]],
]) {
  assert.equal(refused(label, forged(edit), checks).telemetryVerified, false, label);
}

// The chain made whole again after the edit: only the signature can tell.
{
  const usage = refused("usage changed", forged((b) => {
    const records = recordsOf(b);
    records[0].reportedUsage.input_tokens = 1;
    setLedger(b, records);
  }), ["signature[0] telemetry-usage-digest-mismatch"]);
  assert.equal(usage.telemetryVerified, true, "the forged chain itself is whole");
  assert.equal(usage.signaturesFailed, 1);
  assert.equal(usage.trustLevel, "unsigned", "one failed signature is enough");

  const other = keyPair();
  refused("signed with another key", forged((b) => {
    const records = recordsOf(b);
    records[0] = signedRecord(other.privatePem, "run-1", "map:a", textOf(b, "results/map:a.md"));
    setLedger(b, records);
  }), ["signature[0] telemetry-signature-mismatch"]);
  refused("signature moved to another task", forged((b) => {
    const records = recordsOf(b);
    records[1].usageSignature = records[0].usageSignature;
    setLedger(b, records);
  }), ["signature[1] telemetry-signature-mismatch"]);
}

// Which key: the argument, then the bundle's, then the environment's.
{
  const other = keyPair();
  const r = refused("argument key differs from the embedded one", good, [
    "trust-key trust-key-mismatch",
    "signature[0] telemetry-signature-mismatch",
    "signature[1] telemetry-signature-mismatch",
  ], { pubkey: other.publicPem });
  assert.equal(r.trustKeySource, "argument");

  // A forger who signs with their own key and embeds it passes on their key
  // alone, and is refused by anyone who holds the real one.
  const own = forged((b) => {
    setText(b, "results/map:a.md", "a lie\n");
    setText(b, "report.md", textOf(b, "report.md").replace("# A\n\nfinding one", "a lie"));
    setLedger(b, [["map:a", "a lie\n"], ["verdict:b", textOf(b, "results/verdict:b.md")]].map(([t, body]) => signedRecord(other.privatePem, "run-1", t, body)));
    b.trust.publicKeyPem = other.publicPem;
  });
  refused("forger's own key", own, [
    "trust-key trust-key-mismatch",
    "signature[0] telemetry-signature-mismatch",
    "signature[1] telemetry-signature-mismatch",
  ], { pubkey: publicPem });

  // The same key with other line ends is the same key.
  assert.equal(verifyReportBundle(good, { pubkey: publicPem.replace(/\n/g, "\r\n") }).ok, true);
  // No embedded key: the argument serves.
  const arg = verifyReportBundle(keyless, { pubkey: publicPem });
  assert.deepEqual([arg.ok, arg.trustLevel, arg.trustKeySource], [true, "signed", "argument"]);

  process.env.CW_AGENT_ATTEST_PUBKEY = other.publicPem;
  const embedded = verifyReportBundle(good);
  assert.deepEqual([embedded.ok, embedded.trustKeySource], [true, "bundle"], "the embedded key goes before the environment's");
  const wrongEnv = refused("wrong key in the environment", keyless, ["signature[0] telemetry-signature-mismatch", "signature[1] telemetry-signature-mismatch"]);
  assert.equal(wrongEnv.trustKeySource, "environment");
  process.env.CW_AGENT_ATTEST_PUBKEY = publicPem;
  const env = verifyReportBundle(keyless);
  assert.deepEqual([env.ok, env.trustLevel, env.trustKeySource], [true, "signed", "environment"]);
  delete process.env.CW_AGENT_ATTEST_PUBKEY;
}

// No key anywhere: passes on the chain but never as "signed"; either flag
// refuses it.
{
  const r = verifyReportBundle(keyless);
  assert.deepEqual([r.ok, r.trustLevel, r.trustKeySource, r.signatureKeyProvided], [true, "unsigned", "none", false]);
  assert.deepEqual([r.signaturesChecked, r.signaturesReverified], [2, 0]);
  refused("strict, no key", keyless, ["signatures signature-key-required"], { strictSignatures: true });
  refused("require, no key", keyless, ["signatures signatures-required"], { requireSignatures: true });
}
// No ledger: nothing signed. Strict has nothing to ask for; require refuses.
{
  const bare = forged((b) => { b.files = b.files.filter((f) => f.relativePath !== "telemetry.json"); }, keyless);
  const r = verifyReportBundle(bare, { strictSignatures: true });
  assert.deepEqual([r.ok, r.telemetryVerified, r.trustLevel, r.signaturesChecked], [true, true, "unsigned", 0]);
  refused("require, no ledger", bare, ["signatures signatures-required"], { requireSignatures: true });
}

// Receipts: intact, named by their own id, exit 0.
{
  const receipt = (exitCode) => sealReceipt({
    kind: "check-receipt", schemaVersion: 1, argv: ["npm", "test"], cwd: "/w", gitHead: null, dirty: false, treeDigest: null,
    exitCode, signal: exitCode === null ? "SIGKILL" : null, startedAt: "t0", endedAt: "t1",
    stdout: { sha256: "a", bytes: 0, tail: "" }, stderr: { sha256: "b", bytes: 0, tail: "" }, cwVersion: "0.0.0",
  });
  const withReceipt = (id, text) => forged((b) => {
    b.files.push({ relativePath: `receipts/${id}.json`, role: "receipt", contentBase64: Buffer.from(text).toString("base64") });
  });
  const ok = receipt(0);
  assert.equal(verifyReportBundle(withReceipt(ok.id, JSON.stringify(ok))).ok, true, "a passing receipt is fine");
  const bad = receipt(1);
  const killed = receipt(null);
  for (const [label, id, text, code] of [
    ["failed check", bad.id, JSON.stringify(bad), `receipt-failed:${bad.id}`],
    ["killed check", killed.id, JSON.stringify(killed), `receipt-failed:${killed.id}`],
    ["failure turned into a pass", bad.id, JSON.stringify({ ...bad, exitCode: 0 }), `receipt-tampered:${bad.id}`],
    ["good receipt under another id", bad.id, JSON.stringify(ok), `receipt-tampered:${bad.id}`],
    ["not json", ok.id, "{", `receipt-tampered:${ok.id}`],
  ]) {
    const r = refused(label, withReceipt(id, text), [`receipt ${code}`]);
    assert.equal(r.reportFindingsVerified, false, label);
    assert.equal(r.trustLevel, "unsigned", label);
  }
}

process.stdout.write("run-export-signatures: ok\n");
