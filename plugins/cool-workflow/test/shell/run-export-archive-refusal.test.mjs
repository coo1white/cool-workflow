#!/usr/bin/env node
// run-export-archive-refusal — verifyReportBundle refuses a bundle that is
// missing, cut short, malformed, over a size cap, or whose file table was
// changed, and says which of these it was. Each case names the exact failed
// checks, so a refusal for the wrong reason is red too.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { exportRun, verifyReportBundle } from "../../dist/shell/run-export.js";
import { clearBundleEnv, fileOf, forge, setText, signedRun, textOf } from "../helpers/run-bundle.mjs";
import { tmpDir } from "../helpers/workspace.mjs";

clearBundleEnv();
const dir = tmpDir("cw-bundle-refusal-");
const { run, publicPem } = signedRun(dir);
const good = path.join(dir, "good.cwrun.json");
exportRun(run, good, { trustPublicKey: publicPem });

const failed = (r) => r.failedChecks.map((c) => `${c.name} ${c.code}`);
function refused(label, file, checks) {
  const r = verifyReportBundle(file);
  assert.equal(r.ok, false, `${label}: not ok`);
  assert.equal(r.archiveOk, false, `${label}: archive not intact`);
  assert.deepEqual(failed(r), checks, label);
  return r;
}
let n = 0;
const raw = (text) => {
  const file = path.join(dir, `raw-${n++}.json`);
  fs.writeFileSync(file, text);
  return file;
};
const forged = (edit, opts) => forge(good, path.join(dir, `forged-${n++}.json`), edit, opts);
const stale = (edit) => forged(edit, { reseal: false });

// The base every case is cut from verifies, so each refusal is the edit's.
assert.deepEqual(failed(verifyReportBundle(good)), []);
assert.equal(verifyReportBundle(good).ok, true);
assert.equal(verifyReportBundle(forged(() => {})).ok, true, "resealing alone changes nothing");

// Not a readable bundle at all. Nothing in it is trusted: no run id, no key.
{
  const text = fs.readFileSync(good, "utf8");
  for (const [label, file, checks] of [
    ["missing file", path.join(dir, "nowhere.json"), ["archive archive-unreadable"]],
    ["a folder", dir, ["archive archive-unreadable"]],
    ["empty file", raw(""), ["archive archive-invalid-json"]],
    ["cut short", raw(text.slice(0, Math.floor(text.length / 2))), ["archive archive-invalid-json"]],
    ["json null", raw("null"), ["archive-schema archive-schema-unsupported"]],
    ["json array", raw("[]"), ["archive-schema archive-schema-unsupported"]],
    ["old schema", stale((b) => { b.schemaVersion = 1; }), ["archive-schema archive-schema-unsupported"]],
    ["no file table", stale((b) => { delete b.files; }), ["archive-schema archive-schema-unsupported"]],
    ["file table not a list", stale((b) => { b.files = {}; }), ["archive-schema archive-schema-unsupported"]],
    ["no run", stale((b) => { delete b.run; }), ["archive-schema archive-schema-unsupported"]],
    ["run id not text", stale((b) => { b.run.id = 7; }), ["archive-schema archive-schema-unsupported"]],
    ["run id climbs out", stale((b) => { b.run.id = "../../etc"; }), ["archive-schema archive-run-id-unsafe"]],
    ["run id is ..", stale((b) => { b.run.id = ".."; }), ["archive-schema archive-run-id-unsafe"]],
  ]) {
    const r = refused(label, file, checks);
    assert.equal(r.runId, null, `${label}: no run id is reported`);
    assert.equal(r.telemetryVerified, false, `${label}: the chain is not called good`);
    assert.equal(r.reportFindingsVerified, false, `${label}: the report is not called good`);
    assert.equal(r.trustLevel, "unsigned", label);
  }
}

// A path that leaves the run folder, or is no path. The forger reseals every
// digest, so only the path rule can refuse it.
for (const bad of ["../evil", "a/../../evil", "results/..", "/etc/passwd", "..\\evil", "\\\\host\\share", "C:\\evil", "c:/evil", "a\u0000b", "a\nb", "", ".", 5, null]) {
  refused(`path ${JSON.stringify(bad)}`, forged((b) => {
    b.files.push({ relativePath: bad, role: "run-file", contentBase64: "eA==" });
  }), ["archive-file path-escape"]);
}
// Dots inside a name are not a climb.
assert.deepEqual(failed(verifyReportBundle(forged((b) => {
  b.files.push({ relativePath: "notes/a..b.txt", role: "run-file", contentBase64: "eA==" });
}))), []);

// A second report.md under any spelling (the reader could show one and check
// the other), a state.json or a lock file, none of which export ever writes.
for (const [label, relativePath] of [["same path", "report.md"], ["dot spelling", "./report.md"], ["double slash", "results//map:a.md"], ["state", "state.json"], ["lock", "telemetry.json.lock"]]) {
  refused(label, forged((b) => {
    b.files.push({ relativePath, role: "run-file", contentBase64: "eA==" });
  }), ["archive-file archive-reserved-or-duplicate-path"]);
}

// Bytes that are not strict base64: no content, junk Buffer.from would skip,
// missing padding, and stray bits past the padding ("eB==" decodes to "x" too).
for (const contentBase64 of [undefined, 5, "e*A=", "eA=", "eA", "eB=="]) {
  refused(`base64 ${contentBase64}`, stale((b) => { fileOf(b, "report.md").contentBase64 = contentBase64; }), [
    "archive-file archive-bad-base64",
    "report-findings report-result-mismatch:map:a",
    "report-findings report-result-mismatch:verdict:b",
  ]);
}
// Line-wrapped base64 is the same bytes, so it still verifies.
assert.equal(verifyReportBundle(stale((b) => {
  const f = fileOf(b, "report.md");
  f.contentBase64 = f.contentBase64.replace(/(.{20})/g, "$1\r\n");
})).ok, true);

// One edit each, with the digests left as they were.
refused("same-length edit", stale((b) => setText(b, "report.md", textOf(b, "report.md").replace("# Report", "# Rep0rt"))), ["archive-file digest-mismatch"]);
refused("size changed", stale((b) => { fileOf(b, "report.md").sizeBytes += 1; }), ["archive-file size-mismatch", "archive-manifest manifest-digest-mismatch"]);
refused("role changed", stale((b) => { fileOf(b, "report.md").role = "run-file"; }), ["archive-manifest manifest-digest-mismatch"]);
refused("file taken out", stale((b) => { b.files = b.files.filter((f) => f.relativePath !== "results/map:a.md"); }), [
  "archive-file-count file-count-mismatch",
  "archive-manifest manifest-digest-mismatch",
  "report-findings result-missing:map:a",
]);
refused("count changed", stale((b) => { b.integrity.fileCount += 1; }), ["archive-file-count file-count-mismatch"]);
refused("no integrity block", stale((b) => { delete b.integrity; }), ["archive-file-count file-count-mismatch", "archive-manifest manifest-digest-mismatch"]);
// The order of the table is not part of the promise.
assert.equal(verifyReportBundle(stale((b) => { b.files.reverse(); })).ok, true);

// The size caps: at the cap passes, one over is refused, before any later check.
{
  const bundle = JSON.parse(fs.readFileSync(good, "utf8"));
  const contentBytes = bundle.files.reduce((sum, f) => sum + f.sizeBytes, 0);
  for (const [name, size, code] of [
    ["CW_MAX_RUN_ARCHIVE_BYTES", fs.statSync(good).size, "archive-limit-raw-bytes"],
    ["CW_MAX_RUN_ARCHIVE_FILES", bundle.files.length, "archive-limit-file-count"],
    ["CW_MAX_RUN_ARCHIVE_CONTENT_BYTES", contentBytes, "archive-limit-content-bytes"],
  ]) {
    process.env[name] = String(size);
    assert.equal(verifyReportBundle(good).ok, true, `${name} at the size`);
    process.env[name] = String(size - 1);
    const r = refused(`${name} one under`, good, [`archive-limit ${code}`]);
    assert.equal(r.trustLevel, "unsigned", name);
    delete process.env[name];
  }
}

process.stdout.write("run-export-archive-refusal: ok\n");
