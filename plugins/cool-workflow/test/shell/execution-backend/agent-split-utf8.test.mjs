#!/usr/bin/env node
// agent-split-utf8 — a character that the pipe splits over two chunks reaches
// CW whole.
//
// The fault this guards: runAgent turned each chunk of the agent's stdout and
// stderr into text by itself, so a multi-byte character with its bytes in two
// chunks became U+FFFD signs. In the report line that changed the model name
// and the usage, and a good usage signature no longer matched; in
// logs/agent-stderr.log it broke the error text.
//
// The stub agent writes a signed report and an error text with a pause in the
// middle of a character, so the bytes come in two chunks.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { canonicalTelemetryPayload, verifyTelemetryAttestation } from "../../../dist/core/trust/telemetry-attestation.js";
import { parseAgentReport, runAgent } from "../../../dist/shell/execution-backend/agent.js";
import { tmpWorkspace } from "../../helpers/workspace.mjs";

const work = tmpWorkspace("cw-agent-split-utf8-");
const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const bind = { runId: "r", taskId: "t" };
const usage = { input_tokens: 1, plan: "专业版🙂" };
const usageSignature = crypto.sign(null, Buffer.from(canonicalTelemetryPayload(usage, bind)), privateKey).toString("base64");
const report = Buffer.from(JSON.stringify({ model: "模型-é", usage, usageSignature }));
const errorText = Buffer.from("登录失败");

const agent = path.join(work, "agent.cjs");
fs.writeFileSync(
  agent,
  [
    "const [report, errorText] = process.argv.slice(2).map((hex) => Buffer.from(hex, 'hex'));",
    // One byte into the first multi-byte character, and one into the last.
    "const cuts = [report.findIndex((b) => b > 127) + 1, report.findLastIndex((b) => b > 127)];",
    "const parts = [report.subarray(0, cuts[0]), report.subarray(cuts[0], cuts[1]), report.subarray(cuts[1])];",
    "process.stderr.write(errorText.subarray(0, 4));",
    "parts.forEach((part, i) => setTimeout(() => process.stdout.write(part), i * 200));",
    "setTimeout(() => process.stderr.write(errorText.subarray(4)), 400);",
    "process.exitCode = 1;",
  ].join("\n")
);

const outcome = await runAgent(
  { command: process.execPath, args: [agent, report.toString("hex"), errorText.toString("hex")], timeoutMs: 15000, source: "flag" },
  { ...bind, phase: "p", workerId: "w", workerDir: work, inputPath: "in.md", resultPath: path.join(work, "result.md"), prompt: "", cwd: work, priorResults: [], streamStderr: false }
);
assert.equal(outcome.stdout, report.toString("utf8"), "the report line comes through byte for byte");
const got = parseAgentReport(outcome.stdout);
assert.equal(got.model, "模型-é");
assert.deepEqual(got.usage, usage);
const pem = publicKey.export({ type: "spki", format: "pem" });
assert.equal(verifyTelemetryAttestation(got.usage, got.usageSignature, pem, bind).status, "attested", "the signature still matches");
assert.equal(fs.readFileSync(path.join(work, "logs", "agent-stderr.log"), "utf8"), "登录失败\n", "the kept error text is whole");

console.log("agent-split-utf8: ok");
