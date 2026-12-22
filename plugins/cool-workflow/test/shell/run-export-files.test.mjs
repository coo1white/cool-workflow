#!/usr/bin/env node
// run-export-files — what exportRun puts in a bundle, and where
// verifyReportBundle may write the report it takes out of one.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { exportRun, verifyReportBundle } from "../../dist/shell/run-export.js";
import { clearBundleEnv, fileOf, forge, signedRun } from "../helpers/run-bundle.mjs";
import { tmpDir } from "../helpers/workspace.mjs";

clearBundleEnv();
const dir = tmpDir("cw-bundle-files-");
const { run, publicPem } = signedRun(dir);
const { runDir } = run.paths;
const failed = (r) => r.failedChecks.map((c) => `${c.name} ${c.code}`);

// Private or passing state, and links to files outside the run, stay behind.
const outside = path.join(dir, "outside");
fs.mkdirSync(outside);
fs.writeFileSync(path.join(outside, "secret.txt"), "TOP-SECRET");
fs.symlinkSync(path.join(outside, "secret.txt"), path.join(runDir, "results", "link.md"));
fs.symlinkSync(outside, path.join(runDir, "linked-folder"));
fs.writeFileSync(path.join(runDir, "state.json"), "{}");
fs.writeFileSync(path.join(runDir, "telemetry.json.lock"), "1\n");
fs.writeFileSync(path.join(runDir, "results", "half.md.tmp"), "half");
fs.writeFileSync(path.join(runDir, "report.html"), "<p>r</p>");
const binary = Buffer.from([0, 255, 254, 13, 10, 128]);
fs.mkdirSync(path.join(runDir, "workers", "w1"), { recursive: true });
fs.writeFileSync(path.join(runDir, "workers", "w1", "blob.bin"), binary);
fs.writeFileSync(path.join(runDir, "workers", "w1", "state.json"), "{}");

const file = path.join(dir, "new", "folder", "run.cwrun.json");
assert.deepEqual(exportRun(run, file, { trustPublicKey: publicPem }), { path: file, trustKeyEmbedded: true });
const text = fs.readFileSync(file, "utf8");
const bundle = JSON.parse(text);
assert.deepEqual(bundle.files.map((f) => `${f.relativePath} ${f.role}`), [
  "report.html report",
  "report.md report",
  "results/map:a.md result",
  "results/verdict:b.md result",
  "telemetry.json telemetry",
  "workers/w1/blob.bin run-file",
  "workers/w1/state.json run-file",
]);
assert.ok(!text.includes(Buffer.from("TOP-SECRET").toString("base64")), "a linked file's text is not in the bundle");
assert.deepEqual(Buffer.from(fileOf(bundle, "workers/w1/blob.bin").contentBase64, "base64"), binary, "bytes are kept as they are");
assert.deepEqual(bundle.run, { id: "run-1", workflowId: "wf", title: "A run", createdAt: "2026-01-01T00:00:00.000Z" });
assert.deepEqual(bundle.trust, { publicKeyPem: publicPem, algorithm: "ed25519" });
assert.deepEqual(failed(verifyReportBundle(file)), []);

// The key may be a file; with none asked for, none is called embedded. (A key
// that cannot be read, or a private one: run-export-trust-key, -private-key.)
fs.writeFileSync(path.join(dir, "key.pem"), publicPem);
const byPath = path.join(dir, "by-path.json");
assert.equal(exportRun(run, byPath, { trustPublicKey: path.join(dir, "key.pem") }).trustKeyEmbedded, true);
assert.equal(JSON.parse(fs.readFileSync(byPath, "utf8")).trust.publicKeyPem, publicPem);
const noKey = path.join(dir, "no-key.json");
assert.equal(exportRun(run, noKey).trustKeyEmbedded, false);
assert.ok(!("trust" in JSON.parse(fs.readFileSync(noKey, "utf8"))));

// Taking the report out: inside cwd it is written byte for byte.
const cwd = path.join(dir, "cwd");
fs.mkdirSync(cwd);
const out = path.join(cwd, "report.md");
const taken = verifyReportBundle(file, { cwd, extractReportTo: out });
assert.equal(taken.ok, true);
assert.equal(taken.reportExtractedTo, out);
assert.deepEqual(fs.readFileSync(out), fs.readFileSync(path.join(runDir, "report.md")));

// Outside cwd, by path or through a linked folder, it is refused and the file
// that is there is left alone.
fs.symlinkSync(outside, path.join(cwd, "way-out"));
for (const target of [path.join(outside, "secret.txt"), path.join(cwd, "..", "outside", "secret.txt"), path.join(cwd, "way-out", "secret.txt"), `${cwd}-next.md`]) {
  const r = verifyReportBundle(file, { cwd, extractReportTo: target });
  assert.equal(r.ok, false, target);
  assert.deepEqual(failed(r), ["extract-report path-outside-working-directory"], target);
  assert.ok(!("reportExtractedTo" in r), target);
}
assert.equal(fs.readFileSync(path.join(outside, "secret.txt"), "utf8"), "TOP-SECRET");
assert.ok(!fs.existsSync(`${cwd}-next.md`));

// No report.md to take out: said, not passed over, and no empty file is left.
{
  const bare = forge(noKey, path.join(dir, "bare.json"), (b) => { b.files = b.files.filter((f) => f.relativePath !== "report.md"); });
  assert.equal(verifyReportBundle(bare).ok, true, "without the ask, an unsigned bundle with no report passes");
  const r = verifyReportBundle(bare, { cwd, extractReportTo: path.join(cwd, "none.md") });
  assert.equal(r.ok, false);
  assert.deepEqual(failed(r), ["extract-report report-md-unavailable"]);
  assert.ok(!fs.existsSync(path.join(cwd, "none.md")));
}

process.stdout.write("run-export-files: ok\n");
