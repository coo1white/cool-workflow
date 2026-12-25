// core/trust/telemetry-attestation.ts — ed25519 usage/result attestation.
// The agent signs; CW only verifies, with an operator-given PUBLIC key.
// Pure but for crypto and resolveTrustPublicKey's lazy fs read.

import * as crypto from "node:crypto";
import { sha256, telemetryStableStringify } from "../hash.js";
import { messageOf } from "../util/cli-args.js";
import type { TelemetryAttestationRecord, TelemetryAttestationStatus, TelemetryLedgerCheck } from "./telemetry-ledger.js";

export interface TelemetryAttestationContext {
  runId: string;
  taskId: string;
  /** sha256 of the worker prompt CW handed the agent. */
  promptDigest: string;
  /** sha256 of the agent's result.md; in the payload only when present. */
  resultDigest?: string;
}

export interface TelemetryVerification {
  status: TelemetryAttestationStatus;
  reason?: string;
  /** The signature covered the result digest, not just the usage. */
  coversResult?: boolean;
}

/** Under the name the spec gives. */
export { telemetryStableStringify as stableStringify };

/** The exact bytes the executor signs and CW verifies. */
export function canonicalTelemetryPayload(
  usage: Record<string, unknown> | undefined,
  ctx: TelemetryAttestationContext
): string {
  return telemetryStableStringify({
    usage: usage ?? null,
    runId: ctx.runId,
    taskId: ctx.taskId,
    promptDigest: ctx.promptDigest,
    // Omitted when absent, so 4-field signatures still verify.
    ...(ctx.resultDigest !== undefined ? { resultDigest: ctx.resultDigest } : {}),
  });
}

/** Verify a signed usage record. Tries the 5-field payload (with
 *  resultDigest), then the 4-field one; only a 5-field match sets
 *  `coversResult`. Never throws. */
export function verifyTelemetryAttestation(
  usage: Record<string, unknown> | undefined,
  signatureB64: string | undefined,
  trustPublicKeyPem: string | undefined,
  ctx: TelemetryAttestationContext
): TelemetryVerification {
  if (!usage || Object.keys(usage).length === 0) {
    return { status: "absent", reason: "agent reported no usage" };
  }
  if (!signatureB64) {
    return { status: "unattested", reason: "reported usage carries no signature" };
  }
  if (!trustPublicKeyPem) {
    return { status: "unattested", reason: "no trust key configured (set agent attestPublicKey / CW_AGENT_ATTEST_PUBKEY)" };
  }
  let publicKey: crypto.KeyObject;
  try {
    publicKey = crypto.createPublicKey(trustPublicKeyPem);
  } catch (error) {
    return { status: "unattested", reason: `trust key unreadable: ${messageOf(error)}` };
  }
  try {
    const signature = Buffer.from(signatureB64, "base64");
    if (signature.length === 0) return { status: "unattested", reason: "signature is empty" };
    const matches = (c: TelemetryAttestationContext): boolean =>
      crypto.verify(null, Buffer.from(canonicalTelemetryPayload(usage, c), "utf8"), publicKey, signature);
    if (matches(ctx)) return { status: "attested", ...(ctx.resultDigest !== undefined ? { coversResult: true } : {}) };
    // Old signers signed 4 fields. An edited result fails both arms.
    if (ctx.resultDigest !== undefined && matches({ ...ctx, resultDigest: undefined })) return { status: "attested" };
    return { status: "unattested", reason: "signature does not match reported usage (tampered, replayed, or wrong key)" };
  } catch (error) {
    return { status: "unattested", reason: `verification error: ${messageOf(error)}` };
  }
}

/** A public key from an inline PEM or a `.pem` path; undefined when
 *  absent or unreadable (the run reads `unattested`). */
export function resolveTrustPublicKey(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.includes("BEGIN") && trimmed.includes("KEY")) return trimmed;
  try {
    const fs = process.getBuiltinModule("node:fs");
    if (fs.existsSync(trimmed)) return fs.readFileSync(trimmed, "utf8").trim();
  } catch {
    /* fall through to undefined */
  }
  return undefined;
}

// Signer side, for wrappers and tests only: the CW runtime never calls this.
export function signTelemetry(
  usage: Record<string, unknown> | undefined,
  privateKeyPem: string,
  ctx: TelemetryAttestationContext
): string {
  const payload = Buffer.from(canonicalTelemetryPayload(usage, ctx), "utf8");
  const key = crypto.createPrivateKey(privateKeyPem);
  return crypto.sign(null, payload, key).toString("base64");
}

// Operator-side re-verification of every signature in a run.

export interface TelemetrySignatureVerification {
  checked: number;
  reverified: number;
  failed: number;
  /** Records whose signature re-verified AND covered the result digest;
   *  a usage-only signature never counts, whatever digest sits beside it. */
  resultBound: Array<{ taskId: string; resultDigest: string }>;
  checks: TelemetryLedgerCheck[];
}

/** One check per attested record. With no key each passes, marked unchecked. */
export function verifyTelemetrySignatures(records: TelemetryAttestationRecord[], trustPublicKeyPem: string | undefined): TelemetrySignatureVerification {
  const checks: TelemetryLedgerCheck[] = [];
  const resultBound: TelemetrySignatureVerification["resultBound"] = [];
  let reverified = 0;
  for (const [i, record] of records.entries()) {
    if (record.attestation !== "attested") continue;
    let code: string | undefined;
    if (!trustPublicKeyPem) code = "signature-unchecked-no-key";
    else if (!record.reportedUsage) code = "telemetry-usage-unavailable";
    else if (record.reportedUsageDigest !== sha256(telemetryStableStringify(record.reportedUsage))) code = "telemetry-usage-digest-mismatch";
    else {
      const { status, reason, coversResult } = verifyTelemetryAttestation(record.reportedUsage, record.usageSignature, trustPublicKeyPem, record);
      if (status !== "attested") code = reason?.startsWith("trust key unreadable") ? "telemetry-pubkey-unreadable" : "telemetry-signature-mismatch";
      else reverified += 1;
      if (coversResult && record.resultDigest) resultBound.push({ taskId: record.taskId, resultDigest: record.resultDigest });
    }
    checks.push({ name: `signature[${i}]`, pass: !code || !trustPublicKeyPem, code });
  }
  return { checked: checks.length, reverified, failed: checks.filter((check) => !check.pass).length, resultBound, checks };
}
