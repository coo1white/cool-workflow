// core/hash.ts — the one hash/stringify module. Pure.
//
// Stored hashes depend on these exact bytes, so each spelling and each
// stringify behavior keeps its own name; never fold them into one flagged
// helper. Spec: SPEC/ledger-trust.md "Hash form".

import { createHash } from "node:crypto";

/** `sha256:` + 64 hex. Hash chains and every digest field. */
export function sha256(value: string): string {
  return `sha256:${createHash("sha256").update(value, "utf8").digest("hex")}`;
}

/** Bare hex, no prefix: archive file digests only (run-export.ts). */
export function sha256Bytes(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** JSON with recursively sorted keys. A top-level `undefined` gives
 *  `undefined`, as plain JSON.stringify does. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) as string;
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const keys = Object.keys(value as Record<string, unknown>).sort();
  const body = keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`)
    .join(",");
  return `{${body}}`;
}

/** The handoff ledger's form: same bytes as `stableStringify`, kept
 *  separately named because it is separately tested. */
export function ledgerStableStringify(value: unknown): string {
  return stableStringify(value);
}

/** The telemetry form: like `stableStringify`, but `undefined` becomes
 *  the string "null". */
export function telemetryStableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return (JSON.stringify(value) as string | undefined) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(telemetryStableStringify).join(",")}]`;
  }
  const entries = Object.keys(value as Record<string, unknown>)
    .sort()
    .map(
      (key) =>
        `${JSON.stringify(key)}:${telemetryStableStringify((value as Record<string, unknown>)[key])}`
    );
  return `{${entries.join(",")}}`;
}
