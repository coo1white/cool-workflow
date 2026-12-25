#!/usr/bin/env node
// report-cli-extract — where `cw report verify-bundle --extract-report` may
// write. docs/reference.md: the file "must be under the current folder".

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { reportVerifyBundleCli } from "../../../dist/shell/commands/report-cli.js";
import { tmpDir } from "../../helpers/workspace.mjs";

const root = tmpDir("cw-report-cli-extract-");
const cwd = path.join(root, "here");
const outside = path.join(root, "outside");
fs.mkdirSync(cwd);
fs.mkdirSync(outside);

const hex = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const row = { relativePath: "report.md", role: "report", sha256: hex("# R\n"), sizeBytes: 4 };
const bundle = {
  schemaVersion: 2,
  run: { id: "run-1" },
  files: [{ ...row, contentBase64: Buffer.from("# R\n").toString("base64") }],
  integrity: { fileCount: 1, manifestSha256: hex(JSON.stringify([row])) },
};
const archive = path.join(cwd, "b.cwrun.json");
fs.writeFileSync(archive, JSON.stringify(bundle));
const extract = (to) => reportVerifyBundleCli({ cwd, archive, "extract-report": to });
const refused = (to, code) => {
  const r = extract(to);
  assert.equal(r.ok, false, to);
  assert.equal(r.reportExtractedTo, undefined, to);
  assert.deepEqual(r.failedChecks, [{ name: "extract-report", code }], to);
};

// Under the folder, a link that stays under it included: written.
fs.writeFileSync(path.join(cwd, "real.md"), "old");
fs.symlinkSync("real.md", path.join(cwd, "link.md"));
for (const to of ["report.md", path.join(cwd, "abs.md"), "link.md"]) {
  const r = extract(to);
  assert.equal(r.ok, true, JSON.stringify(r.failedChecks));
  assert.equal(r.reportExtractedTo, path.resolve(cwd, to));
  assert.equal(fs.readFileSync(path.resolve(cwd, to), "utf8"), "# R\n");
}

// The root folder is a current folder too (a container often starts there).
{
  const r = reportVerifyBundleCli({ cwd: path.parse(cwd).root, archive, "extract-report": path.join(cwd, "from-root.md") });
  assert.equal(r.ok, true, JSON.stringify(r.failedChecks));
  assert.equal(fs.readFileSync(path.join(cwd, "from-root.md"), "utf8"), "# R\n");
}

// Outside it, straight or through a link: refused, nothing written.
fs.writeFileSync(path.join(outside, "kept.md"), "kept");
fs.symlinkSync(path.join(outside, "kept.md"), path.join(cwd, "to-file.md"));
fs.symlinkSync(path.join(outside, "new.md"), path.join(cwd, "to-nothing.md"));
fs.symlinkSync(outside, path.join(cwd, "to-folder"));
for (const to of [path.join(outside, "a.md"), "../outside/a.md", "to-file.md", "to-nothing.md", "to-folder/a.md"]) {
  refused(to, "path-outside-working-directory");
}
assert.deepEqual(fs.readdirSync(outside), ["kept.md"]);
assert.equal(fs.readFileSync(path.join(outside, "kept.md"), "utf8"), "kept");

// Never over the bundle: that would destroy what was just checked.
fs.symlinkSync("b.cwrun.json", path.join(cwd, "to-bundle.md"));
for (const to of ["b.cwrun.json", "to-bundle.md"]) refused(to, "path-is-the-bundle");
assert.equal(fs.readFileSync(archive, "utf8"), JSON.stringify(bundle));

// The flag writes "the verified report.md": one from a bundle that failed a
// check is not written, and a file already there stays as it is.
{
  const forged = structuredClone(bundle);
  forged.files[0].contentBase64 = Buffer.from("# F\n").toString("base64");
  const file = path.join(cwd, "forged.cwrun.json");
  fs.writeFileSync(file, JSON.stringify(forged));
  for (const [args, first] of [[{ archive: file }, "archive-file"], [{ archive, "require-signatures": true }, "signatures"]]) {
    const r = reportVerifyBundleCli({ cwd, ...args, "extract-report": "report.md" });
    assert.equal(r.failedChecks[0].name, first);
    assert.deepEqual(r.failedChecks.at(-1), { name: "extract-report", code: "bundle-not-verified" });
    assert.equal(r.reportExtractedTo, undefined);
    assert.equal(fs.readFileSync(path.join(cwd, "report.md"), "utf8"), "# R\n");
  }
}

process.stdout.write("report-cli-extract: ok\n");
