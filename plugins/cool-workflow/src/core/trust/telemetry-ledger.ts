// core/trust/telemetry-ledger.ts — the hash-chained telemetry ledger's pure
// half. Disk IO is in shell/telemetry-ledger-io.ts.

import { sha256, telemetryStableStringify } from "../hash.js";

export type TelemetryAttestationStatus = "attested" | "unattested" | "absent";

export interface TelemetryAttestationRecord {
  schemaVersion: 1;
  runId: string;
  recordId: string;
  recordedAt: string;
  workerId: string;
  taskId: string;
  promptDigest: string;
  reportedUsageDigest: string;
  reportedUsage?: Record<string, unknown>;
  usageSignature?: string;
  /** sha256 of the agent's result.md, when the signature covered it. */
  resultDigest?: string;
  attestation: TelemetryAttestationStatus;
  attestationReason?: string;
  prevHash: string;
  recordHash: string;
}

export interface TelemetryLedger {
  schemaVersion: 1;
  runId: string;
  records: TelemetryAttestationRecord[];
}

/** genesis prevHash for a run's chain (no prior record). */
export function genesisPrevHash(runId: string): string {
  return sha256(`cw-telemetry-ledger:${runId}`);
}

/** A recordHash binds every field but itself. Absent
 *  `reportedUsage`/`resultDigest` are omitted, not null, so old ledgers
 *  still verify. */
export function computeRecordHash(record: Omit<TelemetryAttestationRecord, "recordHash">): string {
  return sha256(telemetryStableStringify({
    schemaVersion: record.schemaVersion,
    runId: record.runId,
    recordId: record.recordId,
    recordedAt: record.recordedAt,
    workerId: record.workerId,
    taskId: record.taskId,
    promptDigest: record.promptDigest,
    reportedUsageDigest: record.reportedUsageDigest,
    ...(record.reportedUsage !== undefined ? { reportedUsage: record.reportedUsage } : {}),
    usageSignature: record.usageSignature || null,
    ...(record.resultDigest !== undefined ? { resultDigest: record.resultDigest } : {}),
    attestation: record.attestation,
    attestationReason: record.attestationReason || null,
    prevHash: record.prevHash,
  }));
}

/** sha256 of the canonical reported usage (compact, chainable). Absent
 *  usage gets the digest of `null`, so "the agent reported nothing" is
 *  itself bound. */
export function reportedUsageDigest(usage: Record<string, unknown> | undefined): string {
  return sha256(telemetryStableStringify(usage ?? null));
}

/** `tel-` + the chain position, zero-padded to 3. */
export function recordId(seq: number): string {
  return `tel-${String(seq).padStart(3, "0")}`;
}

export interface TelemetryLedgerCheck {
  name: string;
  pass: boolean;
  code?: string;
}

export interface TelemetryLedgerVerification {
  present: boolean;
  verified: boolean;
  records: TelemetryAttestationRecord[];
  checks: TelemetryLedgerCheck[];
  attested: number;
  unattested: number;
  absent: number;
}

/** Re-prove a run's chain: linkage, and every hash recomputed. An empty
 *  ledger is present:false, not a failure. */
export function verifyTelemetryLedgerRecords(runId: string, records: TelemetryAttestationRecord[]): TelemetryLedgerVerification {
  const checks: TelemetryLedgerCheck[] = [];
  const tally = { attested: 0, unattested: 0, absent: 0 };
  for (const record of records) tally[record.attestation] += 1;
  // (a) chain linkage.
  for (let i = 0; i < records.length; i++) {
    const expectedPrev = i === 0 ? genesisPrevHash(runId) : records[i - 1].recordHash;
    const pass = records[i].prevHash === expectedPrev;
    checks.push({ name: `chain-link[${i}]`, pass, code: pass ? undefined : "telemetry-chain-broken" });
  }
  // (b) per-record independent hash recompute (digest integrity).
  for (let i = 0; i < records.length; i++) {
    const { recordHash, ...rest } = records[i];
    const pass = computeRecordHash(rest) === recordHash;
    checks.push({ name: `record-hash[${i}]`, pass, code: pass ? undefined : "telemetry-digest-mismatch" });
  }
  return { present: records.length > 0, verified: checks.every((check) => check.pass), records, checks, ...tally };
}

/** What a corrupt ledger verifies as, the same for every caller. */
export function corruptTelemetryLedgerVerification(): TelemetryLedgerVerification {
  return {
    present: true,
    verified: false,
    records: [],
    checks: [{ name: "ledger-load", pass: false, code: "telemetry-ledger-corrupt" }],
    attested: 0,
    unattested: 0,
    absent: 0,
  };
}
