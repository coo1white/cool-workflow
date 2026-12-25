// test/helpers/run-bundle.mjs — a signed run folder, and forged bundles.
//
// Consumers: every test that imports it (grep for helpers/run-bundle.mjs).
//
// clearBundleEnv() drops the key and size-cap vars verify-bundle reads, so
// the operator's own never reach the code under test.
// signedRun(dir, { id, tasks }) writes a finished run's folder under dir: one
// result per [taskId, body], a report.md that holds each, and a telemetry.json
// whose records are signed over the result. Gives back { run, publicPem,
// privatePem }; `run` is what exportRun takes.
// forge(from, to, edit, { reseal }) copies a bundle with `edit(bundle)` made.
// reseal (default true) then works out every digest, size and count again, the
// way a forger who knows the format would, so only the deeper checks are left
// to catch the edit. reseal: false leaves the stale digests in place.
// fileOf / textOf / setText read and write one file inside a parsed bundle.
// setLedger(bundle, records) stores records with a freshly made hash chain.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { signTelemetry } from "../../dist/core/trust/telemetry-attestation.js";
import { computeRecordHash, genesisPrevHash, recordId, reportedUsageDigest } from "../../dist/core/trust/telemetry-ledger.js";

// The file table holds bare hex; the ledger's digests carry a "sha256:" tag.
const hex = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const digest = (text) => `sha256:${hex(text)}`;

export function clearBundleEnv() {
  for (const v of ["CW_AGENT_ATTEST_PUBKEY", "CW_MAX_RUN_ARCHIVE_BYTES", "CW_MAX_RUN_ARCHIVE_FILES", "CW_MAX_RUN_ARCHIVE_CONTENT_BYTES"]) delete process.env[v];
}

export function keyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return { publicPem: publicKey.export({ type: "spki", format: "pem" }), privatePem: privateKey.export({ type: "pkcs8", format: "pem" }) };
}

export function signedRecord(privatePem, runId, taskId, body) {
  const reportedUsage = { input_tokens: 11, output_tokens: 7 };
  const bound = { runId, taskId, promptDigest: digest(`prompt for ${taskId}`), resultDigest: digest(body) };
  return {
    schemaVersion: 1,
    ...bound,
    recordedAt: "2026-01-01T00:00:00.000Z",
    workerId: `worker-${taskId}`,
    reportedUsage,
    reportedUsageDigest: reportedUsageDigest(reportedUsage),
    usageSignature: signTelemetry(reportedUsage, privatePem, bound),
    attestation: "attested",
  };
}

function chain(runId, records) {
  let prevHash = genesisPrevHash(runId);
  return records.map((record, i) => {
    const { recordHash: _old, ...rest } = { ...record, recordId: recordId(i + 1), prevHash };
    prevHash = computeRecordHash(rest);
    return { ...rest, recordHash: prevHash };
  });
}

export function signedRun(dir, { id = "run-1", tasks = [["map:a", "# A\n\nfinding one\n"], ["verdict:b", "# B\n\nall good\n"]] } = {}) {
  const { publicPem, privatePem } = keyPair();
  const runDir = path.join(dir, id);
  fs.mkdirSync(path.join(runDir, "results"), { recursive: true });
  const sections = tasks.map(([taskId, body]) => {
    fs.writeFileSync(path.join(runDir, "results", `${taskId}.md`), body);
    return `### ${taskId}\n\nResult: results/${taskId}.md\n\n${body.trim()}\n`;
  });
  fs.writeFileSync(path.join(runDir, "report.md"), `# Report\n\n## Results\n\n${sections.join("\n")}`);
  const records = chain(id, tasks.map(([taskId, body]) => signedRecord(privatePem, id, taskId, body)));
  fs.writeFileSync(path.join(runDir, "telemetry.json"), JSON.stringify({ schemaVersion: 1, runId: id, records }));
  const run = { id, workflow: { id: "wf", title: "A run" }, createdAt: "2026-01-01T00:00:00.000Z", paths: { runDir } };
  return { run, publicPem, privatePem };
}

export function fileOf(bundle, relativePath) {
  const file = bundle.files.find((f) => f.relativePath === relativePath);
  if (!file) throw new Error(`no ${relativePath} in the bundle`);
  return file;
}

export const textOf = (bundle, relativePath) => Buffer.from(fileOf(bundle, relativePath).contentBase64, "base64").toString("utf8");

export function setText(bundle, relativePath, text) {
  fileOf(bundle, relativePath).contentBase64 = Buffer.from(text, "utf8").toString("base64");
}

export function setLedger(bundle, records) {
  setText(bundle, "telemetry.json", JSON.stringify({ schemaVersion: 1, runId: bundle.run.id, records: chain(bundle.run.id, records) }));
}

export function forge(from, to, edit, { reseal = true } = {}) {
  const bundle = JSON.parse(fs.readFileSync(from, "utf8"));
  edit(bundle);
  if (reseal) {
    for (const file of bundle.files) {
      const bytes = Buffer.from(file.contentBase64, "base64");
      file.sha256 = hex(bytes);
      file.sizeBytes = bytes.length;
    }
    const rows = bundle.files.map(({ relativePath, role, sha256, sizeBytes }) => ({ relativePath, role, sha256, sizeBytes }));
    rows.sort((a, b) => (a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0));
    bundle.integrity = { fileCount: rows.length, manifestSha256: hex(JSON.stringify(rows)) };
  }
  fs.writeFileSync(to, JSON.stringify(bundle));
  return to;
}
