// shell/report.ts — writes report.md (and report.html beside it) for a run.
// Section headers and fallback lines are part of the report's shape:
// verify-bundle relies on each result rendering as
// `### <taskId>\n\nResult: <path>\n\n<body>`.

import * as fs from "node:fs";
import * as path from "node:path";
import { createRequire } from "node:module";
import { WorkflowRun } from "../core/state/types.js";
import { tasksOf, updatePhaseStatuses } from "../core/pipeline/drive-decide.js";
import { normalizeResultEnvelope } from "../core/pipeline/result-normalize.js";
import { oneLine, optionalArg, pathFrom } from "../core/util/cli-args.js";
import { isVerdictTaskId, receiptIdsIn } from "../core/trust/evidence-grounding.js";
import { fenceAfter, reportToHtml } from "../core/format/report-html.js";
import { readInside, replaceFile } from "./fs-atomic.js";
import { verifyTelemetryLedger } from "./telemetry-ledger-io.js";

/** The run's one lifecycle word: running, failed, completed, or queued. */
export function runVerdict(run: WorkflowRun): string {
  const tasks = run.tasks;
  if (tasks.some((t) => t.status === "running")) return "RUNNING";
  if (tasks.some((t) => t.status === "failed")) return "FAILED";
  if (tasks.length > 0 && tasks.every((t) => t.status === "completed")) return "PASS";
  return tasks.some((t) => t.status === "completed") ? "RUNNING" : "QUEUED";
}

function renderCommits(run: WorkflowRun): string[] {
  if (!run.commits.length) return ["No state commits yet."];
  return run.commits.map((commit) => {
    const kind = commit.verifierGated ? "verifier-gated commit" : "checkpoint";
    const gate = commit.verifierGated ? `verifier=${commit.verifierTaskId || "unknown"}, evidence=${commit.evidence?.length || 0}` : "verifierGated=false";
    return `- ${commit.id}: ${commit.reason} [${commit.loopStage}; ${kind}; ${gate}] (${pathFrom(run.paths.runDir, commit.snapshotPath).split(path.sep).join("/")})`;
  });
}

/** `## Telemetry`: who reported usage, whether it was signed, and whether the
 *  attestation ledger's chain still verifies. */
function renderTelemetry(run: WorkflowRun): string[] {
  const hops = run.tasks.filter((t) => t.usageAttestation);
  if (!hops.length) return ["No agent telemetry recorded."];
  const by = (s: string) => hops.filter((t) => t.usageAttestation === s);
  const unattested = by("unattested");
  const lines = [
    `- Telemetry attestation: ${by("attested").length}/${hops.length} attested` + (unattested.length ? `, ${unattested.length} UNATTESTED` : "") + (by("absent").length ? `, ${by("absent").length} absent` : ""),
    `- Models (agent-self-reported, never CW-verified): ${Array.from(new Set(hops.map((t) => t.model || "unreported"))).join(", ")}`,
  ];
  for (const t of unattested) lines.push(`  - ⚠️  UNATTESTED usage — task=${t.id}`);
  const ledger = verifyTelemetryLedger(run);
  if (ledger.present) {
    lines.push(
      ledger.verified
        ? `- Attestation ledger: ${ledger.records.length} records, chain verified (tamper-evident)`
        : `  - ⚠️  ATTESTATION LEDGER CHAIN BROKEN — a recorded verdict/usage was edited after the fact (${ledger.checks.filter((c) => !c.pass).map((c) => c.name).join(", ")})`
    );
  }
  return lines;
}

function loadReceiptIo(): typeof import("./receipt-io.js") {
  return createRequire(import.meta.url)("./receipt-io.js") as typeof import("./receipt-io.js");
}

/** One evidence entry, and under it CW's own word on each receipt it cites. An entry is one line that
 *  opens no list of its own, so it cannot write such a line itself. */
function evidenceLines(run: WorkflowRun, ref: string): string[] {
  const notes = receiptIdsIn([ref]).map((id) => `  - CW: ${oneLine(loadReceiptIo().pinnedReceiptNote(run.paths.runDir, id))}`);
  return [closeFence(`- ${oneLine(ref).replace(/^\s*(?=[-*+]\s)/, "\\")}`), ...notes];
}

/** The answer as data: the completed verdict/synthesis task's id, summary
 *  and evidence, or null when there is none. */
export function reportAnswer(run: WorkflowRun): { taskId: string; summary: string; evidence: string[] } | null {
  const verdict = run.tasks.find((task) => isVerdictTaskId(task.id) && task.status === "completed");
  const text = verdict?.resultPath && readInside(verdict.resultPath, run.paths.runDir);
  if (!verdict || !text) return null;
  // An older cw could accept a file this one does not read (it took the first
  // block, not the last); state.json keeps the answer it accepted.
  let answer = verdict.result;
  try {
    const read = normalizeResultEnvelope(text);
    if (read.summary.trim()) answer = read;
  } catch {
    // a block that does not read; the body still shows under ## Results
  }
  const summary = optionalArg(answer?.summary);
  return summary ? { taskId: verdict.id, summary, evidence: [answer?.evidence ?? []].flat().filter((ref) => typeof ref === "string") } : null;
}

function renderAnswer(run: WorkflowRun): string[] {
  const answer = reportAnswer(run);
  if (!answer) return [];
  // The agent's words: a heading in them must not pass for one of CW's own sections, such as Check Receipts.
  // In code a "# note" is no heading, but viewers agree on what is code only when each fence starts its line.
  const sure = !/\r(?!\n)|^ {0,3}<|[^`~\n](?:```|~~~)/m.test(answer.summary);
  let fence = "";
  const summary = answer.summary.split("\n").map((line) => ((fence = fenceAfter(line, fence)) && sure ? line : line.replace(/^( {0,3})(#{1,6}\s|[-=]+\s*$)/gm, "$1\\$2"))).join("\n");
  const lines = ["## Answer", "", closeFence(summary), ""];
  if (answer.evidence.length) lines.push("Evidence:", "", ...answer.evidence.flatMap((ref) => evidenceLines(run, ref)), "");
  lines.push(`Full result: ## Results, ### ${answer.taskId}`, "");
  return lines;
}

/** An agent's text, plus the closing mark of a code fence it left open, so what CW writes next is not code. */
function closeFence(text: string): string {
  const open = text.split("\n").reduce((fence, line) => fenceAfter(line, fence), "");
  return open ? `${text}\n${open}` : text;
}

function renderResults(run: WorkflowRun): string[] {
  const completed = run.tasks.filter((t) => t.status === "completed");
  if (!completed.length) return ["No completed results yet."];
  const lines: string[] = [];
  for (const task of completed) {
    const text = task.resultPath ? readInside(task.resultPath, run.paths.runDir) : undefined;
    lines.push(`### ${task.id}`, "", `Result: ${task.resultPath}`, "", closeFence(text?.trim() ?? "_Result file is not present on this host; state metadata remains inspectable._"), "");
  }
  return lines;
}

function renderPending(run: WorkflowRun): string[] {
  const open = run.tasks.filter((t) => t.status !== "completed");
  if (!open.length) return ["No pending tasks."];
  return open.map((t) => {
    const last = t.errors?.length ? t.errors[t.errors.length - 1].message : "";
    return `- ${t.id} (${t.phase}, ${t.status})${last ? `: ${oneLine(last)}` : ""}`;
  });
}

export function renderReport(run: WorkflowRun): string {
  const receipts = fs.lstatSync(path.join(run.paths.runDir, "receipts"), { throwIfNoEntry: false });
  updatePhaseStatuses(run);
  const invariants = [run.inputs.invariant || ""].flat().join("; ").trim();
  return [
    `# ${oneLine(run.workflow.title)}`,
    "",
    `- Run: ${run.id}`,
    `- Workflow: ${oneLine(run.workflow.id)}`,
    `- Created: ${run.createdAt}`,
    `- Updated: ${run.updatedAt}`,
    `- Repository: ${oneLine(String(run.inputs.repo || run.cwd))}`,
    `- Question: ${oneLine(String(run.inputs.question || ""))}`,
    ...(invariants ? [`- Invariants: ${oneLine(invariants)}`] : []),
    `- Loop Stage: ${run.loopStage}`,
    `- Verdict: ${runVerdict(run)}`,
    "",
    ...renderAnswer(run),
    ...(receipts ? ["## Check Receipts", "", ...(receipts.isDirectory() ? loadReceiptIo().pinnedReceiptLines(run.paths.runDir).map(oneLine) : ["- NOT verified: receipts/ is not a plain folder of this run, so CW did not read it"]), ""] : []),
    "## Phase Status",
    "",
    "| Phase | Status | Completed | Total |",
    "| --- | --- | ---: | ---: |",
    ...run.phases.map((phase) => {
      const tasks = tasksOf(run, phase);
      return `| ${phase.name} | ${phase.status} | ${tasks.filter((t) => t.status === "completed").length} | ${tasks.length} |`;
    }),
    "",
    "## Results",
    "",
    ...renderResults(run),
    "",
    "## Pending Tasks",
    "",
    ...renderPending(run),
    "",
    "## Telemetry",
    "",
    ...renderTelemetry(run),
    "",
    "## State Commits",
    "",
    ...renderCommits(run),
    "",
  ].join("\n");
}

/** Writes report.md and report.html. Returns the report.md path. */
export function writeReport(run: WorkflowRun): string {
  const markdown = renderReport(run);
  replaceFile(run.paths.report, markdown);
  replaceFile(path.join(path.dirname(run.paths.report), "report.html"), reportToHtml(markdown, run.workflow.title));
  return run.paths.report;
}
