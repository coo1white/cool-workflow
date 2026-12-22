// shell/receipt-io.ts — `cw check`'s impure half: run the user's command (argv, shell:false),
// read git, keep receipts in <repo>/.cw/receipts/. It records output (digests, a tail), never
// parses it. Loaded lazily: only `cw check` and a result citing `receipt:<id>` pay for it.

import * as fs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { CheckReceipt, CodeState, judgeReceipt, ReceiptJudgement, RECEIPT_ID_RE, sealReceipt, signReceipt, StreamRecord } from "../core/trust/receipt.js";
import { resolveTrustPublicKey } from "../core/trust/telemetry-attestation.js";
import { CURRENT_COOL_WORKFLOW_VERSION } from "../core/version.js";
import { WorkflowRun } from "../core/state/types.js";
import { writeJson } from "./fs-atomic.js";

const TAIL_BYTES = 4096;
const TAIL_LINES = 20;
// The whole repo, also from a subfolder, minus each .cw/ in it.
const ALL_CODE = ["--", ":/", ":(top,exclude).cw", ":(top,exclude,glob)**/.cw/**"];
// Not left to the repo's config: programs to run (no read needs one), and a diff cut down to a subfolder.
const GIT_CONFIG = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "diff.relative=false"];
// A git hook or a wrapper sets these for its own repo; a folder with its own .git is read as itself.
const NOT_OUTER = { GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined, GIT_COMMON_DIR: undefined };

function receiptsDir(repo: string): string {
  return path.join(path.resolve(repo), ".cw", "receipts");
}

function git(repo: string, args: string[]): string | undefined {
  try {
    // No lock: others may be at work here. With GIT_LITERAL_PATHSPECS=1 ALL_CODE would name no file.
    return execFileSync("git", [...GIT_CONFIG, ...args], { cwd: repo, env: { ...process.env, ...(fs.existsSync(path.join(repo, ".git")) && NOT_OUTER), GIT_OPTIONAL_LOCKS: "0", GIT_LITERAL_PATHSPECS: "0" }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 512 * 1024 * 1024 });
  } catch {
    return undefined;
  }
}

/** What readCodeState reads with; a test passes its own to make a read fail. */
export interface CodeStateIo {
  git(repo: string, args: string[]): string | undefined;
  fileDigest(file: string): string | undefined;
}

const NO_CHANGES = createHash("sha256").digest("hex");
const REAL_IO: CodeStateIo = { git, fileDigest: pathDigest };

/** Whether a receipt's cwd is `repo`, `cdup` below its git top. Another folder of this repo is
 *  not; one elsewhere is a moved or cloned repo when it ends the same way. */
function sameFolder(repo: string, cdup: string): (cwd: string) => boolean {
  const real = (dir: string) => { try { return fs.realpathSync.native(dir); } catch { return undefined; } };
  const here = real(repo) ?? path.resolve(repo);
  const top = path.resolve(here, cdup);
  const prefix = path.relative(top, here);
  return (cwd) => {
    const there = real(cwd);
    if ((there ?? cwd) === here) return true;
    if ([cwd, there ?? cwd].some((dir) => dir === top || dir.startsWith(top + path.sep))) return false;
    return prefix ? cwd.endsWith(path.sep + prefix) : !there || fs.existsSync(path.join(there, ".git"));
  };
}

/** HEAD plus a digest of uncommitted changes (minus .cw/); a failed read
 *  gives treeDigest null, never a made-up one. */
export function readCodeState(repo: string, io: CodeStateIo = REAL_IO): CodeState & { dirty: boolean } {
  const git = io.git;
  const head = git(repo, ["rev-parse", "--verify", "-q", "HEAD"])?.trim();
  if (!head) return { gitHead: null, treeDigest: null, dirty: false };
  // Outside the work tree (a copied submodule, core.worktree, GIT_WORK_TREE) git prints its full path, and would read that other folder.
  const cdup = (git(repo, ["rev-parse", "--show-cdup"]) ?? "/").trim();
  const status = path.isAbsolute(cdup) ? undefined : git(repo, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none", ...ALL_CODE]);
  if (status === undefined) return { gitHead: head, treeDigest: null, dirty: false };
  const hash = createHash("sha256");
  const parts = status.split("\0").filter(Boolean);
  if (parts.length) {
    const diff = git(repo, ["diff", "HEAD", "--binary", "--no-ext-diff", "--no-textconv", "--no-color", "--ignore-submodules=untracked", ...ALL_CODE]);
    const top = git(repo, ["rev-parse", "--show-toplevel"])?.replace(/\n$/, ""); // status names paths from here, also when `repo` is a link to a subfolder
    if (diff === undefined || top === undefined) return { gitHead: head, treeDigest: null, dirty: true };
    hash.update(diff);
    for (let i = 0; i < parts.length; i += 1) {
      const entry = parts[i];
      if (/[RC]/.test(entry.slice(0, 2))) i += 1; // the old name comes next, also for a rename seen only through `git add -N`
      const tracked = !entry.startsWith("?? ");
      const rel = entry.slice(3);
      const file = path.join(top, rel);
      // Of tracked paths the diff leaves out one thing: what changed inside a submodule.
      if (tracked && !(fs.existsSync(path.join(file, ".git")) && fs.lstatSync(file, { throwIfNoEntry: false })?.isDirectory())) continue;
      const digest = io.fileDigest(file);
      if (digest === undefined) return { gitHead: head, treeDigest: null, dirty: true };
      if (!tracked || !digest.endsWith(NO_CHANGES)) hash.update(`\0${rel}\0${digest}`);
    }
  }
  return { gitHead: head, treeDigest: `sha256:${hash.digest("hex")}`, dirty: parts.length > 0, sameFolder: sameFolder(repo, cdup) };
}

function pathDigest(file: string): string | undefined {
  try {
    const stat = fs.lstatSync(file);
    if (stat.isDirectory()) {
      // A repo inside this one: a clone, worktree or submodule. If git reads it as part of another, it is unknown (and could loop).
      const inner = git(file, ["rev-parse", "--show-cdup"]) === "\n" ? readCodeState(file) : undefined;
      return inner?.treeDigest ? `${inner.gitHead} ${inner.treeDigest}` : undefined;
    }
    const bytes = stat.isSymbolicLink() ? fs.readlinkSync(file) : fs.readFileSync(file);
    // As git does for a tracked file: a link or a program is not the same as a plain file with those bytes.
    return createHash("sha256").update(bytes).digest("hex") + (stat.isSymbolicLink() ? " link" : stat.mode & 0o100 ? " program" : "");
  } catch {
    return undefined;
  }
}

class StreamTap {
  private hash = createHash("sha256");
  private bytes = 0;
  private tail = Buffer.alloc(0);
  add(chunk: Buffer): void {
    this.hash.update(chunk);
    this.bytes += chunk.length;
    this.tail = Buffer.concat([this.tail, chunk]);
    if (this.tail.length > TAIL_BYTES) this.tail = this.tail.subarray(this.tail.length - TAIL_BYTES);
  }
  record(): StreamRecord {
    const lines = this.tail.toString("utf8").replace(/\r\n/g, "\n").split("\n");
    if (lines.length && lines[lines.length - 1] === "") lines.pop();
    return { sha256: `sha256:${this.hash.digest("hex")}`, bytes: this.bytes, tail: lines.slice(-TAIL_LINES).join("\n").slice(-2000) };
  }
}

function readKey(value: string | undefined): string | undefined {
  if (!value || !value.trim()) return undefined;
  const text = value.includes("BEGIN") ? value : fs.existsSync(value) ? fs.readFileSync(value, "utf8") : undefined;
  if (!text) throw new Error(`CW_CHECK_PRIVKEY is set but no key could be read from it`);
  return text;
}

export interface RunCheckOptions {
  repo: string;
  /** Copy the command's output to stderr as it runs (stdout stays data). */
  echo: boolean;
  /** `--tee`: the command's stdout to stdout, its stderr to stderr, as it runs. */
  tee?: boolean;
  env?: NodeJS.ProcessEnv;
}

/** Run argv in the repo folder, no shell, and seal (and sign, when
 *  CW_CHECK_PRIVKEY is set) a receipt. A command that cannot start is an
 *  error, not a receipt. */
export function runCheck(argv: string[], options: RunCheckOptions): Promise<CheckReceipt> {
  const repo = path.resolve(options.repo);
  const env = options.env || process.env;
  const privateKey = readKey(env.CW_CHECK_PRIVKEY);
  const code = readCodeState(repo);
  const out = new StreamTap();
  const err = new StreamTap();
  const startedAt = new Date().toISOString();
  return new Promise((resolve, reject) => {
    const childEnv = { ...env };
    delete childEnv.CW_CHECK_PRIVKEY;
    const child = spawn(argv[0], argv.slice(1), { cwd: repo, shell: false, stdio: ["ignore", "pipe", "pipe"], env: childEnv });
    const copy = (from: NodeJS.ReadableStream, tap: StreamTap, sink: NodeJS.WriteStream | null) => from.on("data", (chunk: Buffer) => {
      tap.add(chunk);
      if (!sink || sink.write(chunk)) return;
      from.pause(); // a slow reader: let the command wait, not CW's memory grow
      sink.once("drain", () => from.resume());
    });
    // CW stops before its command only when its reader left (cli/entry.ts): the command does not live on.
    process.once("exit", () => child.kill());
    copy(child.stdout, out, options.tee ? process.stdout : options.echo ? process.stderr : null);
    copy(child.stderr, err, options.tee || options.echo ? process.stderr : null);
    child.on("error", (error: NodeJS.ErrnoException) => {
      reject(new Error(error.code === "ENOENT" ? `command not found: ${argv[0]} (cw check runs it with no shell; give a program on PATH, for one: cw check -- npm test)` : `cannot start ${argv[0]}: ${error.message}`));
    });
    child.on("close", (exitCode, signal) => {
      let receipt = sealReceipt({
        kind: "check-receipt",
        schemaVersion: 1,
        argv: [...argv],
        cwd: repo,
        gitHead: code.gitHead,
        dirty: code.dirty,
        treeDigest: code.treeDigest,
        exitCode: signal ? null : exitCode,
        signal: signal || null,
        startedAt,
        endedAt: new Date().toISOString(),
        stdout: out.record(),
        stderr: err.record(),
        cwVersion: CURRENT_COOL_WORKFLOW_VERSION,
      });
      if (privateKey) receipt = signReceipt(receipt, privateKey);
      resolve(receipt);
    });
  });
}

/** Write once: the file name is the content id, so an existing file is kept. */
export function saveReceipt(repo: string, receipt: CheckReceipt): string {
  const file = path.join(receiptsDir(repo), `${receipt.id}.json`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeJson(file, receipt);
  }
  return file;
}

function readRaw(file: string): unknown {
  if (!fs.existsSync(file)) return undefined;
  try {
    return fs.statSync(file).isFile() ? (JSON.parse(fs.readFileSync(file, "utf8")) as unknown) : {}; // a FIFO would block the read for good
  } catch {
    return {};
  }
}

/** The stored receipt (parsed, NOT yet checked), or undefined. Looks in
 *  the repo store, then in the run's own pinned copies. */
export function loadReceipt(repo: string, id: string, runDir?: string): unknown {
  if (!RECEIPT_ID_RE.test(id)) return undefined;
  const found = readRaw(path.join(receiptsDir(repo), `${id}.json`));
  return found !== undefined || !runDir ? found : readRaw(path.join(runDir, "receipts", `${id}.json`));
}

export function checkPublicKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return resolveTrustPublicKey(env.CW_CHECK_PUBKEY) || env.CW_CHECK_PUBKEY?.trim() || undefined; // set but unreadable: a value no signature matches
}

export function judgeStoredReceipt(repo: string, id: string, code: CodeState = readCodeState(repo), runDir?: string): ReceiptJudgement {
  return judgeReceipt(id, loadReceipt(repo, id, runDir), code, checkPublicKey());
}

export interface ReceiptListEntry {
  id: string;
  argv: string[] | null;
  exitCode: number | null;
  gitHead: string | null;
  startedAt: string | null;
  usable: boolean;
  code: string | null;
  reason: string;
  next: string;
}

export function listReceipts(repo: string): ReceiptListEntry[] {
  const dir = receiptsDir(repo);
  if (!fs.existsSync(dir)) return [];
  const code = readCodeState(repo);
  const entries = fs.readdirSync(dir).filter((name) => name.endsWith(".json")).map((name) => {
    const id = name.slice(0, -".json".length);
    const raw = loadReceipt(repo, id) as Partial<CheckReceipt> | undefined;
    const verdict = judgeReceipt(id, raw, code, checkPublicKey());
    return {
      id,
      argv: Array.isArray(raw?.argv) && raw.argv.every((a) => typeof a === "string") ? raw.argv : null,
      exitCode: typeof raw?.exitCode === "number" ? raw.exitCode : null,
      gitHead: typeof raw?.gitHead === "string" ? raw.gitHead : null,
      startedAt: typeof raw?.startedAt === "string" ? raw.startedAt : null,
      usable: verdict.ok,
      code: verdict.code || null,
      reason: verdict.reason,
      next: verdict.next,
    };
  });
  return entries.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)) || a.id.localeCompare(b.id));
}

/** Judge each cited receipt against the code now; on success pin them
 *  into <runDir>/receipts/. */
export function checkCitedReceipts(run: WorkflowRun, ids: string[]): ReceiptJudgement[] {
  const code = readCodeState(run.cwd);
  const verdicts = ids.map((id) => judgeStoredReceipt(run.cwd, id, code, run.paths.runDir));
  const refused = verdicts.filter((v) => !v.ok);
  if (refused.length) return refused;
  for (const id of ids) {
    const pinned = path.join(run.paths.runDir, "receipts", `${id}.json`);
    if (!fs.existsSync(pinned)) {
      fs.mkdirSync(path.dirname(pinned), { recursive: true });
      writeJson(pinned, loadReceipt(run.cwd, id, run.paths.runDir));
    }
  }
  return [];
}

/** A run's pinned receipts as report lines (reads files only; never git). */
export function pinnedReceiptLines(runDir: string): string[] {
  const dir = path.join(runDir, "receipts");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((name) => name.endsWith(".json")).sort().map((name) => {
    const id = name.slice(0, -".json".length);
    return `- ${id}: ${pinnedReceiptNote(runDir, id)}`;
  });
}

export function pinnedReceiptNote(runDir: string, id: string): string {
  const raw = readRaw(path.join(runDir, "receipts", `${id}.json`));
  const verdict = judgeReceipt(id, raw, { gitHead: (raw as CheckReceipt | undefined)?.gitHead ?? null, treeDigest: (raw as CheckReceipt | undefined)?.treeDigest ?? null });
  if (!verdict.ok) return `NOT verified: ${verdict.reason}`;
  return `${verdict.reason}: ${(raw as CheckReceipt).argv.join(" ")}`;
}
