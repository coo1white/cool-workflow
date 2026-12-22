// shell/commands/check-cli.ts — `cw check -- <command>`, `check list`, `check show <id>` (docs/reference.md, "Check: cw check").

import * as os from "node:os";
import * as path from "node:path";
import type { CommandResult } from "../../core/command.js";
import { CheckReceipt, judgeReceipt, receiptIntact, receiptOutcome } from "../../core/trust/receipt.js";
import { messageOf, oneLine } from "../../core/util/cli-args.js";
import { repoFolder } from "../fs-atomic.js";
import { checkPublicKey, judgeStoredReceipt, listReceipts, loadReceipt, readCodeState, ReceiptListEntry, runCheck, saveReceipt } from "../receipt-io.js";
import { checkGlyph, forTerminal, green, red, yellow } from "../term.js";

export interface CheckRunResult {
  schemaVersion: 1;
  ok: boolean;
  id: string;
  cite: string;
  path: string;
  argv: string[];
  exitCode: number | null;
  signal: string | null;
  gitHead: string | null;
  dirty: boolean;
  signed: boolean;
  usable: boolean;
  code: string | null;
  reason: string;
  next: string;
}

const USAGE = "Usage: cw check -- <command> [args...]  (for one: cw check -- npm test)";

export async function checkRunCli(positionals: string[], options: Record<string, unknown>): Promise<CommandResult> {
  if (!positionals.length) throw new Error(USAGE);
  const repo = repoFolder(options);
  const tee = Boolean(options.tee);
  const receipt = await runCheck(positionals, { repo, tee, echo: !tee && !options.quiet && Boolean(process.stderr.isTTY) });
  // --tee: the command's own exit code comes back unchanged (a signal: 128+n).
  const own = receipt.exitCode ?? (receipt.signal ? 128 + (os.constants.signals[receipt.signal as NodeJS.Signals] || 0) : 1);
  let file: string;
  try {
    file = saveReceipt(repo, receipt);
  } catch (error) {
    if (!tee) throw error;
    process.stderr.write(forTerminal(`cw: no receipt was kept: ${messageOf(error)}\n`, process.stderr));
    return { exitCode: own };
  }
  const verdict = judgeReceipt(receipt.id, receipt, readCodeState(repo), checkPublicKey());
  const passed = receipt.exitCode === 0;
  const result: CheckRunResult = {
    schemaVersion: 1,
    ok: passed,
    id: receipt.id,
    cite: `receipt:${receipt.id}`,
    path: file,
    argv: receipt.argv,
    exitCode: receipt.exitCode,
    signal: receipt.signal,
    gitHead: receipt.gitHead,
    dirty: receipt.dirty,
    signed: Boolean(receipt.signature),
    usable: verdict.ok,
    code: verdict.code || null,
    reason: verdict.reason,
    next: passed && verdict.ok ? `cw check show ${receipt.id}` : verdict.next,
  };
  if (!tee) return { json: result, exitCode: passed ? undefined : 1 };
  process.stderr.write(forTerminal(`${formatCheckRun(result, process.stderr)}\n`, process.stderr)); // stdout held the command's own output
  return { exitCode: own };
}

/** The one TTY line for `cw check` (piped output stays JSON), styled for `stream`. */
export function formatCheckRun(json: unknown, stream: NodeJS.WriteStream = process.stdout): string {
  const r = json as CheckRunResult;
  const what = `${r.argv.join(" ")} (${receiptOutcome(r as unknown as CheckReceipt)})`;
  if (!r.ok) return `${red("✗", stream)} failed: ${what} — receipt ${r.id} records it. Fix the failure, then run: ${r.next}`;
  if (!r.usable) return `${yellow("!", stream)} passed: ${what}, but receipt ${r.id} cannot be cited: ${r.reason}. Next: ${r.next}`;
  return `${green("✓", stream)} passed: ${what} — receipt ${r.id}. Cite it as ${r.cite}. Next: ${r.next}`;
}

export function checkListCli(options: Record<string, unknown>): ReceiptListEntry[] {
  return listReceipts(repoFolder(options));
}

export function formatCheckList(json: unknown): string {
  const entries = json as ReceiptListEntry[];
  if (!entries.length) return "No receipts yet. Next: cw check -- npm test";
  return entries
    .map((e) => `${checkGlyph(e.usable)} ${oneLine(`${e.id}  ${(e.argv || ["?"]).join(" ")}  ${e.usable ? "usable" : e.reason}${e.startedAt ? `  ${e.startedAt}` : ""}`)}`)
    .join("\n");
}

export interface CheckShowResult {
  id: string;
  cite: string;
  usable: boolean;
  code: string | null;
  reason: string;
  next: string;
  receipt: CheckReceipt | null;
}

export function checkShowCli(id: string | undefined, options: Record<string, unknown>): CommandResult & { json: CheckShowResult } {
  if (!id) throw new Error("Usage: cw check show <receipt-id>  (see the ids with: cw check list)");
  const clean = id.replace(/^receipt:/, "");
  const repo = repoFolder(options);
  const verdict = judgeStoredReceipt(repo, clean);
  const raw = loadReceipt(repo, clean);
  const json: CheckShowResult = { id: clean, cite: `receipt:${clean}`, usable: verdict.ok, code: verdict.code || null, reason: verdict.reason, next: verdict.next, receipt: verdict.code === "receipt-not-found" ? null : (raw as CheckReceipt) };
  return { json, exitCode: verdict.ok ? undefined : 1 };
}

export function formatCheckShow(json: unknown): string {
  const r = json as CheckShowResult;
  const lines = [`${checkGlyph(r.usable)} ${oneLine(r.reason)}`];
  if (receiptIntact(r.receipt)) {
    lines.push(`  command: ${oneLine(r.receipt.argv.join(" "))}`, `  folder:  ${oneLine(path.basename(String(r.receipt.cwd)))}`, `  ran:     ${oneLine(`${r.receipt.startedAt} to ${r.receipt.endedAt}`)}`, `  signed:  ${r.receipt.signature ? "yes (ed25519)" : "no"}`);
    if (r.receipt.stdout.tail) lines.push("  last output:", ...r.receipt.stdout.tail.split("\n").slice(-5).map((l) => `    ${l}`));
  }
  lines.push(r.usable ? `  Cite it in a result's evidence as: ${r.cite}` : `  Next: ${r.next.replace(/\n/g, "\\u000a")}`); // a space would make another command of it
  return lines.join("\n");
}
