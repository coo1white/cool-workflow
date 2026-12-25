#!/usr/bin/env node
// resultnormalize-severity-in-text — a finding given as a plain sentence
// gets a severity from the words it holds (P0-P3, critical, high, medium, low,
// ...), never from an everyday word that only holds the letters, nor from "the
// critical section" inside a sentence. How it is written does not matter: a
// real P1 must not lose its evidence check, so in doubt ("high CPU use",
// "non-critical") the severity stays, as in 0.5.0. A finding's own `severity`
// field is read as before.

import assert from "node:assert/strict";
import { normalizeResultEnvelope } from "../../../dist/core/pipeline/result-normalize.js";

const severity = (finding) => normalizeResultEnvelope("```cw:result\n" + JSON.stringify({ summary: "s", findings: [finding], evidence: ["a.ts:1"] }) + "\n```").findings[0].severity;

for (const text of [
  "Integer overflow in parser",
  "the data flow is hard to follow",
  "highlighting is slow on big pages",
  "the critical section is held too long",
  "two critical sections take the same lock",
  "the acceptance criteria are vague",
  "a critique of the critic, and a second criterion",
  "the highway code path",
  "the race is confirmed, and timed",
  "several unit tests are thin",
  "init() is called two times",
]) assert.equal(severity(text), "none", text);

for (const [text, want] of [
  ["P0 — secret in /tmp (core-boundary.ts:256)", "P0"],
  ["SQL injection in login, p1", "P1"],
  ["Critical: the key is logged", "P0"],
  ["[Blocker] no lock is taken", "P0"],
  ["**High** the token never ends", "P1"],
  ["HIGH - the token never ends", "P1"],
  ["High-severity: the token never ends", "P1"],
  ["Severe. The disk fills up", "P1"],
  ["the cache never shrinks (medium)", "P2"],
  ["the cache never shrinks, severity: medium", "P2"],
  ["low risk: a typo", "P3"],
  ["minor: no body cap", "P3"],
  ["nit: a typo", "P3"],
  ["High: but the owner calls it P2", "P2"],
  ["SQL injection in login, critical", "P0"],
  ["SQL injection in login - critical", "P0"],
  ["1. High: no lock is taken", "P1"],
  ["auth | high | no lock is taken", "P1"],
  ["real, high: no lock is taken", "P1"],
  ["🔴 critical：密钥泄露", "P0"],
  ["High risk of data loss", "P1"],
  ["**Severity:** High", "P1"],
  ["CRITICAL key is logged", "P0"],
  ["Critical SQL injection in login", "P0"],
  ["the leak of the key is critical", "P0"],
  ["Critical path traversal in the upload", "P0"],
  ["a release blocker: no lock", "P0"],
  ["severe data loss on restart", "P1"],
  ["HIGH no lock on the file", "P1"],
  ["1. High token leak", "P1"],
  ["#1 High - token leak", "P1"],
  ["real/high/no lock", "P1"],
  ["High/Critical: no lock", "P0"],
  ["High\nno lock", "P1"],
  ["the severity of this leak is high", "P1"],
  ["the risk is high", "P1"],
  ["`High` token leak", "P1"],
  ["high_severity token leak", "P1"],
  ["Critically unsafe eval", "P0"],
  ["MEDIUM no lock on the file", "P2"],
  // Other forms of the word, and other marks beside it.
  ["__High__ the token never ends", "P1"],
  ["HIGH_RISK leak of tokens", "P1"],
  ["HighRisk: the token never ends", "P1"],
  ["priorityHigh - the token never ends", "P1"],
  ["severity:MEDIUM_no body cap", "P2"],
  ["Highest priority: token leak", "P1"],
  ["Highly insecure default", "P1"],
  ["Blockers: no lock is taken", "P0"],
  ["Criticality: top", "P0"],
  ["CRIT the key is logged", "P0"],
  ["Critico: no auth", "P0"],
  ["Critique : no auth", "P0"],
  // "critical section" is the code term only inside a sentence.
  ["Critical section of the login has no check", "P0"],
  ["CRITICAL: the critical section is held too long", "P0"],
  // An everyday use of the word still counts, as before: it asks for evidence.
  ["High CPU use in the parser", "P1"],
  ["high-level design is sound", "P1"],
  ["a non-critical store", "P0"],
  ["unit tests are thin (see the medium one)", "P2"],
]) assert.equal(severity(text), want, text);

assert.equal(severity({ severity: "highly critical" }), "P0", "the field is still read by keyword");

console.log("resultnormalize-severity-in-text: ok");
