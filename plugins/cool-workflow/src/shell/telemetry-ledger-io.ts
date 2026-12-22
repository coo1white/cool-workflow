// shell/telemetry-ledger-io.ts — telemetry ledger disk IO.
// An ABSENT telemetry.json is an empty chain; a PRESENT unparseable one is
// corrupt: reads report it and append throws, never re-starting the chain.

import * as fs from "node:fs";
import * as path from "node:path";
import { readInside, withFileLock, writeJson } from "./fs-atomic.js";
import { WorkflowRun } from "../core/state/types.js";
import {
  computeRecordHash,
  corruptTelemetryLedgerVerification,
  genesisPrevHash,
  recordId,
  reportedUsageDigest,
  TelemetryAttestationRecord,
  TelemetryAttestationStatus,
  TelemetryLedger,
  TelemetryLedgerVerification,
  verifyTelemetryLedgerRecords,
} from "../core/trust/telemetry-ledger.js";

export function telemetryLedgerPath(run: WorkflowRun): string {
  return path.join(run.paths.runDir, "telemetry.json");
}

/** The records on disk: none when there is no file, undefined when it is corrupt. */
function readRecords(run: WorkflowRun): TelemetryAttestationRecord[] | undefined {
  const file = telemetryLedgerPath(run);
  if (!fs.existsSync(file)) return [];
  try {
    const { records } = JSON.parse(readInside(file, run.paths.runDir) ?? "") as TelemetryLedger;
    return Array.isArray(records) ? records : undefined;
  } catch {
    return undefined;
  }
}

export interface AppendTelemetryAttestationInput {
  workerId: string;
  taskId: string;
  promptDigest: string;
  reportedUsage?: Record<string, unknown>;
  usageSignature?: string;
  resultDigest?: string;
  attestation: TelemetryAttestationStatus;
  attestationReason?: string;
  now?: string;
}

/** Append one record, linked to the tail. Throws on a corrupt ledger.
 *  Load, append and write run under one file lock: without it two
 *  appenders read the same tail and the last rename silently drops the
 *  other's record, a loss the chain itself cannot show. */
export function appendTelemetryAttestation(run: WorkflowRun, input: AppendTelemetryAttestationInput): TelemetryAttestationRecord {
  const file = telemetryLedgerPath(run);
  return withFileLock(file, () => {
    const records = readRecords(run);
    if (!records) throw new Error(`Telemetry ledger exists but is corrupt (unparseable): ${file}`);
    const now = input.now || new Date().toISOString();
    const prevHash = records.length ? records[records.length - 1].recordHash : genesisPrevHash(run.id);
    const base: Omit<TelemetryAttestationRecord, "recordHash"> = {
      schemaVersion: 1,
      runId: run.id,
      recordId: recordId(records.length + 1),
      recordedAt: now,
      workerId: input.workerId,
      taskId: input.taskId,
      promptDigest: input.promptDigest,
      reportedUsageDigest: reportedUsageDigest(input.reportedUsage),
      ...(input.reportedUsage ? { reportedUsage: input.reportedUsage } : {}),
      usageSignature: input.usageSignature,
      ...(input.resultDigest ? { resultDigest: input.resultDigest } : {}),
      attestation: input.attestation,
      attestationReason: input.attestationReason,
      prevHash,
    };
    const record: TelemetryAttestationRecord = { ...base, recordHash: computeRecordHash(base) };
    const ledger: TelemetryLedger = { schemaVersion: 1, runId: run.id, records: [...records, record] };
    writeJson(file, ledger, { durable: true });
    return record;
  });
}

/** Re-prove a run's chain from disk; a corrupt file is reported, not thrown. */
export function verifyTelemetryLedger(run: WorkflowRun): TelemetryLedgerVerification {
  const records = readRecords(run);
  return records ? verifyTelemetryLedgerRecords(run.id, records) : corruptTelemetryLedgerVerification();
}
