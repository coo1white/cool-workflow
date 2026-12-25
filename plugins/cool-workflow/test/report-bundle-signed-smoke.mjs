#!/usr/bin/env node
// report-bundle-signed-smoke — the README's promise, end to end through the
// built CLI: a run whose agent signs (scripts/agents/cw-attest-wrap.js round a
// local stub) is bundled with the public key, and `cw report verify-bundle`
//   - exits 0 and says "signed" in a folder with no .cw and no key handed over;
//   - exits 1 and names the reason for a forged, cut, missing, over-size or
//     wrong-key bundle, in --json and in the human text;
//   - exits 1 for a size cap that is not a number, never "no cap".
// This also holds report.md's real layout to what verify-bundle looks for.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CLI, cw } from "./helpers/cw.mjs";
import { clearAgentEnv } from "./helpers/env.mjs";
import { clearBundleEnv, forge, keyPair, setText, textOf } from "./helpers/run-bundle.mjs";
import { writeStubAgent } from "./helpers/stub-agent.mjs";
import { tmpDir, tmpWorkspace } from "./helpers/workspace.mjs";

clearAgentEnv({ also: ["CW_AGENT_STREAM", "CW_AGENT_ATTEST_PRIVKEY"], noAutoAgent: true });
clearBundleEnv();

const work = tmpWorkspace("cw-bundle-signed-");
spawnSync("git", ["init", "-q"], { cwd: work });
const keys = tmpDir("cw-bundle-keys-");
const away = tmpDir("cw-bundle-away-");
const { publicPem, privatePem } = keyPair();
const pub = path.join(keys, "attest.pub");
const priv = path.join(keys, "attest.key");
fs.writeFileSync(pub, publicPem);
fs.writeFileSync(priv, privatePem, { mode: 0o600 });
const stub = writeStubAgent(path.join(keys, "agent.cjs"), { summary: "nothing wrong found" });
const wrap = path.resolve(CLI, "..", "..", "scripts", "agents", "cw-attest-wrap.js");

const env = { ...process.env, CW_NO_OPEN: "1", CW_DRIVE_PROGRESS: "0", NO_COLOR: "1" };
const signing = {
  ...env,
  CW_AGENT_COMMAND: `${process.execPath} ${wrap} --manifest {{manifest}} -- ${process.execPath} ${stub} {{result}}`,
  CW_AGENT_ATTEST_PRIVKEY: priv,
  CW_AGENT_ATTEST_PUBKEY: pub,
};
const ask = cw(["-q", "what is wrong here", "--json"], { cwd: work, env: signing });
assert.equal(ask.status, 0, ask.stderr);
const run = JSON.parse(ask.stdout);
assert.equal(run.status, "complete");

const good = path.join(away, "good.cwrun.json");
const bundled = cw(["report", "bundle", run.runId, "--output", good, "--with-trust-key", pub, "--json"], { cwd: work, env });
assert.equal(bundled.status, 0, bundled.stdout + bundled.stderr);
assert.equal(JSON.parse(bundled.stdout).trustKeyEmbedded, true);
assert.ok(!fs.readFileSync(good, "utf8").includes("PRIVATE KEY"), "no private key travels");

const verify = (args, extra = {}) => cw(["report", "verify-bundle", ...args], { cwd: away, env: { ...env, ...extra } });

// Away from the repo, with the bundle alone.
{
  const r = verify([good, "--require-signatures", "--extract-report", "taken.md", "--json"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual([out.ok, out.runId, out.trustLevel, out.trustKeySource], [true, run.runId, "signed", "bundle"]);
  assert.ok(out.signaturesChecked >= run.completedWorkers && run.completedWorkers > 0, "every hop was signed");
  assert.equal(out.signaturesReverified, out.signaturesChecked);
  assert.deepEqual(fs.readFileSync(path.join(away, "taken.md")), fs.readFileSync(run.reportPath));
  const text = verify([good]);
  assert.equal(text.status, 0);
  assert.match(text.stdout, /bundle verifies/);
}

// Refusals: exit 1 and the reason, both ways it is printed.
const at = (name) => path.join(away, name);
const bytes = fs.readFileSync(good);
fs.writeFileSync(at("cut.json"), bytes.subarray(0, bytes.length - 40));
forge(good, at("lie.json"), (b) => {
  // One matching lie in the report and every result, all digests made again.
  for (const { relativePath } of b.files.filter((f) => f.role === "result" || f.relativePath === "report.md")) {
    assert.match(textOf(b, relativePath), /nothing wrong found/);
    setText(b, relativePath, textOf(b, relativePath).replaceAll("nothing wrong found", "all is perfect"));
  }
});
forge(good, at("escape.json"), (b) => { b.files.push({ relativePath: "../../evil.sh", role: "run-file", contentBase64: "eA==" }); });
forge(good, at("nokey.json"), (b) => { delete b.trust; });
const other = path.join(keys, "other.pub");
fs.writeFileSync(other, keyPair().publicPem);
for (const [label, args, code, extra] of [
  ["missing", [at("nowhere.json")], "archive-unreadable"],
  ["cut short", [at("cut.json")], "archive-invalid-json"],
  ["resealed lie", [at("lie.json")], /^result-digest-mismatch:/],
  ["path escape", [at("escape.json")], "path-escape"],
  ["another key", [good, "--pubkey", other], "trust-key-mismatch"],
  ["strict, no key", [at("nokey.json"), "--strict-signatures"], "signature-key-required"],
  ["require, no key", [at("nokey.json"), "--require-signatures"], "signatures-required"],
  ["over the cap", [good], "archive-limit-raw-bytes", { CW_MAX_RUN_ARCHIVE_BYTES: "100" }],
]) {
  const r = verify([...args, "--json"], extra);
  assert.equal(r.status, 1, `${label}: exit 1`);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, false, label);
  const hit = out.failedChecks.find((c) => (typeof code === "string" ? c.code === code : code.test(c.code)));
  assert.ok(hit, `${label}: ${r.stdout}`);
  const text = verify(args, extra);
  assert.equal(text.status, 1, `${label}: exit 1 without --json`);
  assert.match(text.stdout, /bundle verification FAILED/, label);
  assert.ok(text.stdout.includes(hit.code), `${label}: the text names ${hit.code}`);
}

// A cap that is not a positive whole number stops the check; it never means "no cap".
for (const name of ["CW_MAX_RUN_ARCHIVE_BYTES", "CW_MAX_RUN_ARCHIVE_FILES", "CW_MAX_RUN_ARCHIVE_CONTENT_BYTES"]) {
  for (const value of ["", "0", "10MB"]) {
    assert.equal(verify([good, "--json"], { [name]: value }).status, 1, `${name}=${JSON.stringify(value)}`);
  }
}

process.stdout.write("report-bundle-signed-smoke: ok\n");
