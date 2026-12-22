// shell/execution-backend/agent.ts — runs the operator's agent CLI for one
// worker. CW never calls a model itself: it spawns the configured command
// argv-style (shell: false), waits, and reads what the agent wrote.

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { agentCommandArgv, messageOf, NETWORK_ENV_NAMES, substituteAgentArg } from "../../core/util/cli-args.js";
import { CW_NEVER_FORWARD_ENV } from "./local.js";
import type { AssertTrue, IsOneWayData } from "../../core/types/boundary.js";

export interface AgentDelegationConfig {
  command?: string;
  args?: string[];
  model?: string;
  timeoutMs?: number;
  attestPublicKey?: string;
  source: "flag" | "env" | "file" | "auto" | "none";
}

const PROVIDER_KEY_ENV_RE = /^(CW_|ANTHROPIC_|CLAUDE_|OPENAI_|GEMINI_|DEEPSEEK_|CODEX_|GOOGLE_|COHERE_|MISTRAL_|OLLAMA_|AZURE_|AWS_)/i;
const PLAIN_ENV_RE = /^(PATH|HOME|USER|NO_COLOR|TERM|XDG_(CONFIG|DATA|STATE|CACHE)_HOME)$/;

/** PATH and HOME, provider-key and proxy env, where a vendor CLI finds its own
 *  login in headless mode (USER, the XDG folders), and what the agent's live
 *  view may draw (NO_COLOR, TERM). Never a CW secret. */
export function buildAgentChildEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const passes = (key: string): boolean => PLAIN_ENV_RE.test(key) || PROVIDER_KEY_ENV_RE.test(key) || NETWORK_ENV_NAMES.has(key);
  return Object.fromEntries(Object.entries(baseEnv).filter(([key]) => passes(key) && !CW_NEVER_FORWARD_ENV.has(key)));
}

/** The agent's own report on its last JSON stdout line: model, usage, and a
 *  usage signature. Only what the agent says; "unreported" is the caller's. */
export interface AgentReport {
  model?: string;
  usage?: Record<string, unknown>;
  usageSignature?: string;
}

/** Weld: the agent's report is plain data. */
export type AgentReportBoundaryWeld = AssertTrue<IsOneWayData<AgentReport>>;

export function parseAgentReport(stdout: string): AgentReport {
  const text = String(stdout || "").trim();
  if (!text) return {};
  const tryObj = (value: string): Record<string, unknown> | undefined => {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : undefined;
    } catch {
      return undefined;
    }
  };
  const lastLine = text.split(/\r?\n/).reverse().find((line) => line.trim().startsWith("{") && line.trim().endsWith("}"));
  const obj = tryObj(text) || (lastLine ? tryObj(lastLine.trim()) : undefined);
  if (!obj) return {};
  const usage = obj.usage && typeof obj.usage === "object" ? (obj.usage as Record<string, unknown>) : undefined;
  let model = typeof obj.model === "string" ? obj.model : usage && typeof usage.model === "string" ? usage.model : typeof obj.modelId === "string" ? obj.modelId : undefined;
  if (!model && obj.modelUsage && typeof obj.modelUsage === "object" && !Array.isArray(obj.modelUsage)) {
    const tokens = (value: unknown): number => {
      const r = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
      const n = Number(r.inputTokens ?? r.input_tokens ?? 0);
      return Number.isFinite(n) ? n : 0;
    };
    const entries = Object.entries(obj.modelUsage as Record<string, unknown>).sort((a, b) => tokens(b[1]) - tokens(a[1]));
    if (entries.length) model = entries[0][0];
  }
  const usageSignature = typeof obj.usageSignature === "string" ? obj.usageSignature : typeof obj.usage_signature === "string" ? obj.usage_signature : undefined;
  return { model, usage, usageSignature };
}

/** Kill the vendor process a shipped wrapper recorded (CW_AGENT_VENDOR_PIDFILE)
 *  after the wrapper was killed, by CW or by the system. Best effort. */
export function reapRecordedVendor(pidFile: string): boolean {
  let raw: string;
  try {
    raw = fs.readFileSync(pidFile, "utf8");
  } catch {
    return false;
  }
  fs.rmSync(pidFile, { force: true });
  const pid = Number(raw.trim());
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return false;
  try {
    process.kill(pid, "SIGKILL");
    return true;
  } catch {
    return false;
  }
}

/** What a credential looks like. agent-adapter-core.mjs holds the same list, with notes; a test compares the two. */
const SECRET_RE = new RegExp([
  /\b(?:sk-[\w-]{20,}|[sr]k_(?:live|test)_\w{16,}|gh[opsur]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{20,}|xox[a-z]-[\w-]{20,}|xai-\w{20,}|gsk_\w{20,}|AIza[\w-]{30,}|(?:npm|hf)_[a-z0-9]{30,}|(?:AKIA|ASIA)[A-Z0-9]{16}\b|eyJ[\w-]{10,}(?:\.[\w-]+)*)/,
  /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----(?:(?:-{0,4}[^-]){0,8000}?-----END|(?:(?:[\s>|"',]|\\[nr])*(?:(?:Proc-Type|DEK-Info):[^\n\\]*|[\w+/=]{16,}))*)/,
  /\bBearer\s+\S+|--(?:api-?key|token|secret|password)\s+(?:["']?bearer\s+)?\S+|:\/\/[^\s/@:]*:[^\s/@]+(?=@)|authorization\\*["']?[ \t]*[=:][ \t]*\\*["']?(?:[a-z][\w-]{0,15}[ \t]+(?:\w+=)?\\*["']?)?[^\s"'\\]+/,
  /(?:(?:secret|passw(?:or)?d|passphrase)[ \t]*(?:\\*["'][ \t]*)?[=:][ \t]*(?!(?:null|true|false)\b)|(?:(?:(?:api|secret|private|access|signing)[_ -]?(?:access[_-]?)?key|[_-]token)[ \t]*|token(?:[ \t]+(?==[ \t]*["']))?)(?:\\*["']\s*)?(?::\s*(?!(?:[a-z]{1,12}|[a-z]+(?:_[a-z]+)+|[^\x00-\x7f]\S*|[\w-]+[:=]|[.,;:!?)}\]])[.,;:!?)}\]]*(?:[\s"']|$))|=\s*)(?!\d{1,5}(?::\d+)*[.,;:!?)}\]]*(?:[\s"']|$)))(?:\\*"[^"\n]*"|\\*'[^'\n]*'|(?:bearer\s+)?\S+)/,
].map((re) => re.source).join("|"), "gi");
export const redactSecrets = (text: string): string => text.replace(SECRET_RE, (m) => m.slice(0, 4) + "***[REDACTED]");

/** The agent left a link in place of its worker folder or of logs/: CW touches nothing behind it. */
const linked = (workerDir: string): boolean => [workerDir, path.join(workerDir, "logs")].some((dir) => fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink());

/** Keep a failed agent's stderr at <workerDir>/logs/agent-stderr.log
 *  (redacted, last 4096 bytes). A log the wrapper wrote itself wins. */
function persistAgentStderr(workerDir: string, stderr: string): void {
  let text = stderr.trim();
  if (!text) return;
  try {
    const file = path.join(workerDir, "logs", "agent-stderr.log");
    if (linked(workerDir) || fs.existsSync(file)) return;
    text = redactSecrets(text);
    const cap = 4096;
    if (text.length > cap) text = `[cut to the last ${cap} of ${text.length} characters]\n${text.slice(-cap)}`; // the reason is at the end, and stays the last line
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${text}\n`, { flag: "wx" }); // fails on a link the agent left there, never writes through it
  } catch {
    /* diagnostics never break the run */
  }
}

export interface AgentJob {
  runId: string;
  taskId: string;
  phase: string;
  workerId: string;
  workerDir: string;
  inputPath: string;
  resultPath: string;
  prompt: string;
  cwd: string;
  priorResults: Array<{ taskId: string; phase: string; resultPath: string }>;
  streamStderr: boolean;
  /** Called on each chunk the agent writes (the still-working note). */
  onOutput?: () => void;
}

export interface AgentOutcome {
  ok: boolean;
  reason?: string;
  timedOutMs?: number;
  exitCode: number | null;
  stdout: string;
}

/** Weld: what CW gets back from the agent process is plain data. */
export type AgentOutcomeBoundaryWeld = AssertTrue<IsOneWayData<AgentOutcome>>;

const STDOUT_CAP = 8 * 1024 * 1024;
/** Node's longest timer (24 days); a longer one would fire after 1 ms. */
export const MAX_TIMER_MS = 2 ** 31 - 1;

/** A wrapper that streams its agent's live view to the terminal holds this
 *  file (CW_DRIVE_TTY_CLAIM); the drive's still-working line keeps quiet then. */
export const DRIVE_TTY_CLAIM = path.join(os.tmpdir(), `cw-drive-tty-${process.pid}-${Date.now()}.claim`);

/** Agents still at work. CW kills them when it exits itself (a second Ctrl-C, a closed stderr). */
const running = new Map<string, ReturnType<typeof spawn>>();
process.on("exit", () => running.forEach((child, pidFile) => { child.kill("SIGKILL"); reapRecordedVendor(pidFile); }));
process.on("SIGHUP", () => process.exit(129)); // a closed terminal; with no handler the exit above is skipped

export function runAgent(config: AgentDelegationConfig, job: AgentJob): Promise<AgentOutcome> {
  const { binary, args: rawArgs } = agentCommandArgv(String(config.command), config.args);
  const subst: Record<string, string> = {
    manifest: path.join(job.workerDir, "manifest.json"),
    input: job.inputPath,
    result: job.resultPath,
    workerDir: job.workerDir,
    model: config.model || "",
    prompt: job.prompt,
    phase: job.phase,
    taskId: job.taskId,
    workerId: job.workerId,
  };
  if (rawArgs.some((arg) => arg.includes("{{priorResults}}"))) {
    subst.priorResults = path.join(job.workerDir, "prior-results.json");
    fs.writeFileSync(subst.priorResults, `${JSON.stringify({ schemaVersion: 1, taskId: job.taskId, phase: job.phase, priorResults: job.priorResults }, null, 2)}\n`);
  }
  try { if (!linked(job.workerDir)) fs.rmSync(path.join(job.workerDir, "logs", "agent-stderr.log"), { force: true }); } catch { /* an earlier try's; diagnostics never break the run */ }
  const args = rawArgs.map((arg) => substituteAgentArg(arg, subst));
  const timeoutMs = Math.min(config.timeoutMs && config.timeoutMs > 0 ? config.timeoutMs : 600000, MAX_TIMER_MS);
  const pidFile = path.join(os.tmpdir(), `cw-agent-vendor-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.pid`);
  const env = { ...buildAgentChildEnv(), CW_AGENT_VENDOR_PIDFILE: pidFile, ...(job.streamStderr ? { CW_DRIVE_TTY_CLAIM: DRIVE_TTY_CLAIM } : {}) };
  const done = (fields: Partial<AgentOutcome> & { ok: boolean; stdout?: string }): AgentOutcome => ({ exitCode: null, stdout: "", ...fields });

  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(binary, args, { cwd: job.cwd, env, shell: false, stdio: ["ignore", "pipe", job.streamStderr ? "inherit" : "pipe"] });
    } catch (error) {
      resolve(done({ ok: false, reason: `agent process failed to spawn: ${messageOf(error)}` }));
      return;
    }
    running.set(pidFile, child);
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    // setEncoding holds back a character that is split over two chunks.
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
      job.onOutput?.();
      stdout = (stdout.length > STDOUT_CAP ? stdout.slice(-STDOUT_CAP / 2) : stdout) + chunk; // the report is the last line: keep the end
    });
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      job.onOutput?.();
      stderr = (stderr + chunk).slice(-65536);
    });
    let timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve(done({ ok: false, reason: `agent process failed to spawn: ${messageOf(error)}` }));
    });
    // The agent is done at "exit". A process it left behind may still hold the
    // pipes: read one second more (setImmediate: what came in while cw was busy
    // or asleep, too), then close them, so "close" always comes.
    child.on("exit", (code) => {
      // After exit 0 a pid left here may be another process by now. A failed wrapper that left its record
      // (cw-attest-wrap.js, when the wrapper inside it was killed) has a vendor at work.
      if (code === 0) fs.rmSync(pidFile, { force: true });
      else reapRecordedVendor(pidFile);
      if (job.streamStderr) fs.rmSync(DRIVE_TTY_CLAIM, { force: true }); // a killed wrapper leaves it
      clearTimeout(timer);
      timer = setTimeout(() => setImmediate(() => [child.stdout, child.stderr].forEach((pipe) => pipe?.destroy())), 1000);
    });
    child.on("close", (code) => {
      running.delete(pidFile);
      clearTimeout(timer);
      if (timedOut) {
        persistAgentStderr(job.workerDir, stderr);
        resolve(done({ ok: false, reason: `agent process timed out after ${timeoutMs}ms and was killed (SIGKILL)`, timedOutMs: timeoutMs, stdout }));
        return;
      }
      if (code !== 0) {
        persistAgentStderr(job.workerDir, stderr);
        resolve(done({ ok: false, exitCode: code, stdout, reason: code === null ? "agent process returned no exit code (killed)" : `${job.taskId}: failed (exit ${code})` }));
        return;
      }
      resolve(done({ ok: true, exitCode: 0, stdout }));
    });
  });
}
