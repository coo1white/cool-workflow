#!/usr/bin/env node
// redact-secrets — what looks like a credential does not reach a saved log.
//
// The fault this guards: the old pattern knew sk-, ghp_, xox and `token=`.
// `Authorization: Bearer <key>` lost only the word Bearer and kept the key;
// OPENAI_API_KEY=..., JSON "api_key": "...", password=, and the AWS, Google,
// xAI, Groq, GitLab and newer GitHub shapes were saved as they were.
//
// Two copies hold the pattern (the shipped wrappers are self-contained), so
// each case runs on both. Every key here is made up, and put together when
// the test runs, so that no scanner takes this file for a leak.

import assert from "node:assert/strict";
import { redactSecrets as inCw } from "../../../dist/shell/execution-backend/agent.js";
import { redactSecrets as inWrappers } from "../../../scripts/agents/agent-adapter-core.mjs";

const fill = (n, from = "Qx7Lm2Vw9Rk4Tz6Hd8") => from.repeat(Math.ceil(n / from.length)).slice(0, n);
const V = fill(40);
const UP = fill(16, "QX7LMVW3RKTZ");
const key = (...parts) => parts.join("");

// [text with the secret, the secret]
const HIDDEN = [
  [key("s", "k-", V), V], [key("s", "k-ant-api03-", V), V], [key("s", "k_live_", V), V],
  [key("gh", "p_", V), V], [key("gh", "o_", V), V], [key("gh", "s_", V), V], [key("github", "_pat_", V), V], [key("gl", "pat-", fill(20)), fill(20)],
  [key("xo", "xb-", V), V], [key("xa", "i-", V), V], [key("gs", "k_", V), V], [key("AI", "za", fill(35)), fill(35)], [key("AK", "IA", UP), UP],
  [key("np", "m_", V), V], [key("h", "f_", V), V], [key("ey", "J", V, ".", V, ".", V), V],
  [`-----BEGIN ${"PRIVATE"} KEY-----\n${V}\n-----END ${"PRIVATE"} KEY-----`, V],
  [`-----BEGIN ${"PGP PRIVATE"} KEY BLOCK-----\n\n${V}\n-----END ${"PGP PRIVATE"} KEY BLOCK-----`, V], [`"-----BEGIN ${"RSA PRIVATE"} KEY-----\\nProc-Type: 4,ENCRYPTED\\n\\n${V}\\n${V}`, V], [`-----BEGIN ${"PRIVATE"} KEY-----\n  | ${V}\n  | ${V}`, V],
  [`token:\n${V}`, V], [`api key: ${V}`, V], [`Authorization: Bearer ${V}`, V], [`Authorization: Basic ${V}`, V], [`-H "authorization: token ${V}"`, V], [`{"authorization": "Bearer ${V}"}`, V], [`Bearer ${V}`, V],
  [`OPENAI_API_KEY=${V}`, V], [`AWS_SECRET_ACCESS_KEY=${V}`, V], [`x-api-key: ${V}`, V], [`api_key = "${V}"`, V], [`auth_token = ${V}`, V], [`token=${V}`, V], [`token: Bearer ${V}`, V],
  ["password=pa55word", "pa55word"], ["PASSWD: pa55word", "pa55word"], ['"password": "two words"', "words"],
  [`{\\"api_key\\":\\"${V}\\"}`, V], [`ran: tool --token ${V}`, V], ["https://bob:pa55word@db.example.test/x", "pa55word"],
  [`Authorization: Token token="${V}"`, V], [`X-Client-Secret: Bearer ${V}`, V], [`AUTH_SECRET=Bearer ${V}`, V], [`--token Bearer ${V}`, V], [`Authorization: Bearer "${V}"`, V],
  // One more name between `token:` and the key, any header scheme, a config file's spaces, more than one level of escapes.
  [`token:\n  api_key: ${V}\n`, V], [`secret:\n  password: ${V}\n`, V], [`token: api_key: ${V}`, V], [`Authorization: ApiKey ${V}`, V], [`token = "${V}"`, V], [`{\\\\\\"password\\\\\\":\\\\\\"${V}\\\\\\"}`, V],
];
for (const [text, secret] of HIDDEN) {
  for (const redact of [inCw, inWrappers]) {
    const out = redact(`before ${text} after`);
    assert.ok(!out.includes(secret), `the secret is gone: ${out}`);
    assert.match(out, /^before .*\*\*\*\[REDACTED\].* after$/s, "the text around it stays");
  }
}

// The words next to a secret stay readable.
assert.equal(inCw(`{"api_key":"${V}","error":"expired"}`), '{"api_***[REDACTED],"error":"expired"}');
assert.equal(inCw(`{"authorization":"Bearer ${V}","error":"expired"}`), '{"auth***[REDACTED]","error":"expired"}');
assert.equal(inCw("https://bob:pa55word@db.example.test/x"), "https://b***[REDACTED]@db.example.test/x");

// Ordinary text in a failure is not touched.
const PLAIN = [
  "commit 5a4725b4f0e1d2c3b4a5968778695a4b3c2d1e0f", `sha256:${"ab12".repeat(16)}`, "1f0c2d3e-4b5a-6978-8796-a5b4c3d2e1f0",
  "src/token/parse-api-key.ts:42:7 - error TS2345", "node_modules/.pnpm/secret-lookup@1.0.0/index.js:3", "disk-usage-report-generator-for-tasks",
  "SyntaxError: Unexpected token = in JSON at position 5", `Unexpected token '=', "a=b" is not valid JSON`,
  "input_tokens: 512, output_tokens: 7, max_tokens=4096", "password is wrong", "401 invalid x-api-key",
  "token: count", "cached token: 3, max token: 4096", '{"token": null}', "Unexpected token: } in x.json", "export function login(token: string): void",
  "Invalid token:\nError: quota used up", "invalid api key: please run /login", "src/auth/token:12:5 docs/api-key:12",
  '{"max_token":4096,"token":null,"secret":true,"password":null,"error":"quota used up"}', "max_token=4096 done", "Missing API key: OPENAI_API_KEY", "Password:\nlogin failed", "xai-grok-code-fast-1-preview",
  "http://localhost:8080/a@b https://example.test:443/x git@example.test:o/r.git ssh://git@example.test/r",
];
for (const text of PLAIN) for (const redact of [inCw, inWrappers]) assert.equal(redact(text), text);

// A header someone only talks about is not a key: what comes after it stays,
// for one the reason on the last line, or the rest of an agent's transcript.
const HEADER = `-----BEGIN ${"RSA PRIVATE"} KEY-----`;
for (const redact of [inCw, inWrappers]) assert.equal(redact(`${HEADER} is in certs/dev.pem:1.\nNext: src/a.ts:4\nlast line`), `----***[REDACTED] is in certs/dev.pem:1.\nNext: src/a.ts:4\nlast line`);

// Both copies give the same text, and a long hostile text does not slow them down.
for (const unit of [`${HEADER} `, `${HEADER}${V}\n`, "token: ", "api key: Bearer ", "-", 'token="', "-eyJ", "-----BEGIN ", "://a:", "api_access_", "secret  "]) {
  const text = unit.repeat(Math.floor((1 << 19) / unit.length));
  const started = Date.now();
  assert.equal(inCw(text), inWrappers(text));
  assert.ok(Date.now() - started < 5000, `${JSON.stringify(unit)} repeated is quick`);
}

console.log("redact-secrets: ok");
