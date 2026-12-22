#!/usr/bin/env node
// agent-attest-key-env-smoke — the usage signing key stops at the signing
// wrapper (docs/reference.md, "What an agent gets").
//
// The fault this guards: cw-attest-wrap.js started the inner agent with its
// own whole env, CW_AGENT_ATTEST_PRIVKEY in it, and the vendor wrappers
// passed it on to the vendor CLI. The agent whose usage is being signed held
// the key that signs, so it could sign made-up usage as `attested`.
// Checks: 1. through cw-attest-wrap.js the vendor CLI has no key, and the
// report is still signed and verifies; 2. with the key exported and no
// signing wrapper, a vendor wrapper does not pass it on either.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { verifyTelemetryAttestation } from "../dist/core/trust/telemetry-attestation.js";
import { parseAgentReport } from "../dist/shell/execution-backend/agent.js";
import { sha256 } from "../dist/core/hash.js";
import { tmpDir } from "./helpers/workspace.mjs";
import { writeProgram } from "./helpers/program.mjs";

const agents = path.resolve(import.meta.dirname, "..", "scripts", "agents");
const work = tmpDir("cw-attest-env-");
const inputPath = path.join(work, "input.md");
const resultPath = path.join(work, "result.md");
const manifest = path.join(work, "manifest.json");
const seen = path.join(work, "seen.json");
fs.writeFileSync(inputPath, "# Worker\n");
fs.writeFileSync(manifest, JSON.stringify({ runId: "r", taskId: "t", inputPath, resultPath }));
writeProgram(work, "claude", `
require("node:fs").writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ key: Object.keys(process.env).some((name) => name.startsWith("CW_AGENT_ATTEST_")), home: process.env.HOME }));
process.stdout.write(JSON.stringify({ type: "result", result: "done", usage: { input_tokens: 3, output_tokens: 4 } }) + "\\n");`);

const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const env = {
  ...process.env,
  PATH: `${work}${path.delimiter}${process.env.PATH}`,
  HOME: work,
  CW_AGENT_ATTEST_PRIVKEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  // cw-attest-keygen.js puts the pair in one folder, so this path would name where the key is.
  CW_AGENT_ATTEST_PUBKEY: path.join(work, "keys", "cw-attest.pub"),
};
delete env.CW_AGENT_STREAM;
delete env.CW_NO_STREAM;
const run = (args) => spawnSync(process.execPath, args, { env, encoding: "utf8", timeout: 30000 });
const inner = [path.join(agents, "claude-p-agent.js"), inputPath, resultPath];

const signed = run([path.join(agents, "cw-attest-wrap.js"), "--manifest", manifest, "--", process.execPath, ...inner]);
assert.equal(signed.status, 0, signed.stderr);
assert.deepEqual(JSON.parse(fs.readFileSync(seen, "utf8")), { key: false, home: work }, "the vendor CLI has its env, without the signing key");
const report = parseAgentReport(signed.stdout);
const bound = { runId: "r", taskId: "t", promptDigest: sha256(fs.readFileSync(inputPath, "utf8")), resultDigest: sha256(fs.readFileSync(resultPath, "utf8")) };
const pub = publicKey.export({ type: "spki", format: "pem" }).toString();
assert.equal(verifyTelemetryAttestation(report.usage, report.usageSignature, pub, bound).status, "attested", "the wrapper itself still signs");

// The signing wrapper's own child, whatever program it is.
const direct = run([path.join(agents, "cw-attest-wrap.js"), "--", process.execPath, "-e", 'process.stdout.write(JSON.stringify({ key: Object.keys(process.env).some((name) => name.startsWith("CW_AGENT_ATTEST_")) }))']);
assert.deepEqual(JSON.parse(direct.stdout), { key: false }, "cw-attest-wrap gives its inner command no key");

fs.rmSync(seen);
assert.equal(run(inner).status, 0);
assert.equal(JSON.parse(fs.readFileSync(seen, "utf8")).key, false, "a vendor wrapper on its own passes no key on");

// An inner command that cannot start: exit 1 used to be all there was.
const missing = run([path.join(agents, "cw-attest-wrap.js"), "--", "no-such-agent-cli"]);
assert.equal(missing.status, 1);
assert.equal(missing.stdout, "");
assert.match(missing.stderr, /^cw-attest-wrap: no-such-agent-cli: .*ENOENT/, "the wrapper names the program it could not start");

console.log("agent-attest-key-env-smoke: ok");
