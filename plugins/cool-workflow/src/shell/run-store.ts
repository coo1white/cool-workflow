// shell/run-store.ts — a run's folder on disk: .cw/runs/<id>/state.json and
// its siblings. Only direct path lookup: there is no run registry.

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { RUN_STATE_SCHEMA_VERSION, RunPaths, WorkflowRun } from "../core/state/types.js";
import { assertSafeRunId, lockHolder, readInside, safeFileName, tryLock, unlock, writeJson } from "./fs-atomic.js";

export function runsDir(cwd: string): string {
  return path.join(path.resolve(cwd), ".cw", "runs");
}

export function runPaths(runDir: string): RunPaths {
  return {
    runDir,
    state: path.join(runDir, "state.json"),
    report: path.join(runDir, "report.md"),
    resultsDir: path.join(runDir, "results"),
    commitsDir: path.join(runDir, "commits"),
    workersDir: path.join(runDir, "workers"),
  };
}

export function newRunId(workflowId: string, now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\..+/, "Z");
  const suffix = crypto.randomBytes(3).toString("hex");
  return `${workflowId}-${stamp}-${suffix}`;
}

export function saveRun(run: WorkflowRun): void {
  run.updatedAt = new Date().toISOString();
  writeJson(run.paths.state, run, { durable: true });
}

export const OLD_RUN_REFUSAL = "was made by an older cw and cannot be read by this one; start a new run: cw -q \"<question>\"";

const strings = (value: unknown, ...keys: string[]): boolean => Boolean(value) && keys.every((key) => typeof (value as Record<string, unknown>)[key] === "string");
const every = (list: unknown, ok: (item: Record<string, unknown>) => boolean): boolean => Array.isArray(list) && list.every(ok);
/** The fields every reader of a run counts on, each with its type. */
const isRunState = (raw: Record<string, unknown>): boolean =>
  strings(raw, "id", "cwd") && strings(raw.workflow, "id", "title") && Boolean(raw.inputs) && typeof raw.inputs === "object" &&
  every(raw.tasks, (t) => strings(t, "id", "phase", "status", "prompt") && every(t.errors ?? [], (e) => strings(e, "code", "message"))) &&
  every(raw.phases, (p) => strings(p, "id", "name") && every(p.taskIds, (id) => typeof id === "string")) && every(raw.commits, (c) => strings(c, "id", "reason"));

/** Load .cw/runs/<id>/state.json under `cwd`. Paths come from where the run
 *  sits on disk, never from the file. Any other state format is refused. */
export function loadRun(runId: string, cwd: string): WorkflowRun {
  assertSafeRunId(runId);
  const runDir = path.join(runsDir(cwd), runId);
  const file = path.join(runDir, "state.json");
  if (!fs.existsSync(file)) throw new Error(`Run not found: ${runId} (no ${path.join(".cw", "runs", runId, "state.json")} under ${path.resolve(cwd)})`);
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(readInside(file, runDir) ?? ""); // a pipe there would block the read for good
  } catch (error) {
    throw new Error(`Run ${runId} has a state.json that is not valid JSON (${(error as Error).message}); refusing to use it`);
  }
  if (Number(raw?.schemaVersion) > RUN_STATE_SCHEMA_VERSION) throw new Error(`Run ${runId} was made by a newer cw and cannot be read by this one; update cw: npm install -g cool-workflow@latest`);
  if (!raw || typeof raw !== "object" || raw.schemaVersion !== RUN_STATE_SCHEMA_VERSION) throw new Error(`Run ${runId} ${OLD_RUN_REFUSAL}`);
  if (raw.id !== runId || !isRunState(raw)) throw new Error(`Run ${runId} has a state.json for a different or broken run; refusing to use it`);
  const run = raw as unknown as WorkflowRun;
  // Keep the spelling the run was made under (macOS /var vs /private/var) when
  // it names this same folder; anything else is ignored.
  const made = path.join(runsDir(run.cwd), runId);
  run.paths = runPaths(sameFolder(made, runDir) ? made : runDir);
  for (const task of run.tasks) if (task.resultPath) task.resultPath = path.join(run.paths.resultsDir, `${safeFileName(task.id)}.md`);
  for (const commit of run.commits) commit.snapshotPath = path.join(run.paths.commitsDir, `${commit.id}.json`);
  return run;
}

/** True when both paths name one folder that is there, after symlinks. */
export function sameFolder(a: string, b: string): boolean {
  try {
    return fs.realpathSync(a) === fs.realpathSync(b);
  } catch {
    return false;
  }
}

/** The run under `cwd` whose state.json was saved last. */
export function latestRunId(cwd: string): string | undefined {
  const dir = runsDir(cwd);
  if (!fs.existsSync(dir)) return undefined;
  const ids = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(dir, entry.name, "state.json")))
    .map((entry) => entry.name)
    .sort((a, b) => fs.statSync(path.join(dir, a, "state.json")).mtimeMs - fs.statSync(path.join(dir, b, "state.json")).mtimeMs || (a < b ? -1 : 1));
  return ids.pop();
}

/** One drive per run at a time; a lock left by a dead process is taken over. */
export function acquireDriveLock(run: WorkflowRun): () => void {
  const lock = path.join(run.paths.runDir, "drive.lock");
  if (!tryLock(lock)) {
    throw new Error(`Run ${run.id} is being driven by another cw process (pid ${lockHolder(lock) ?? "unknown"}); wait for it to finish`);
  }
  return () => unlock(lock);
}
