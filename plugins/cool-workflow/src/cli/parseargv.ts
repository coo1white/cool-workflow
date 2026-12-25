// cli/parseargv.ts — parseArgv, KNOWN_COMMANDS, suggestCommand. Pure.
//
// Each rule is pinned by a conformance case: the first token is the
// command; after "--" every token is positional; "-x" maps through the
// alias table, else keeps its name ("-qr" stays "qr", not split); an on/off
// flag never takes the next token, any other takes it only if it does not start
// with "-"; "--k=v" may start with "-"; of a repeated flag the last one wins.

export interface ParsedArgv {
  command: string;
  positionals: string[];
  options: Record<string, unknown>;
  /** Each flag given, by its option name, as it was typed. */
  flags: Map<string, string>;
  /** How many words stood before the first "--"; undefined with no "--". */
  wordsBefore?: number;
  /** A word like "true" right after an on/off flag: not that flag's value. */
  looseValue?: string;
}

/** The single-dash short-flag table. */
const SHORT_FLAG_TABLE: Record<string, string> = {
  q: "question",
  r: "repo",
  d: "dir",
  a: "agent-command",
  h: "help",
  v: "version",
};

export const VENDORS = ["claude", "codex", "gemini", "opencode", "deepseek", "muse", "copilot", "antigravity", "grok"];
/** Every on/off flag a command reads, with its second names. */
const ON_OFF_FLAGS: ReadonlySet<string> = new Set([...VENDORS, "help", "h", "version", "v", "json", "quiet", "verbose", "no-color", "no-open", "noOpen", "resume", "show", "open", "tee",
  "strict-signatures", "strictSignatures", "strictSigs", "require-signatures", "requireSignatures", "requireSigs"]);
/** What `cw check <command>` reads. Any other flag there is one of the command's own, given with no "--". */
export const CHECK_FLAGS: ReadonlySet<string> = new Set(["repo", "dir", "cwd", "tee", "quiet", "json", "format", "verbose", "no-color"]);
/** Every flag a command reads, the app's inputs too, and "full": it is gone, but old scripts pass it. Any other is refused. */
export const KNOWN_FLAGS: ReadonlySet<string> = new Set(["question", "repo", "dir", "cwd", "run", "runId", "id", "format", "output", "path", "archive", "file", "bundle", "invariant", "focus",
  "pubkey", "pubKey", "publicKey", "with-trust-key", "withTrustKey", "trustKey", "extract-report", "extractReport", "extractReportTo", "agent-command", "agentCommand", "agent-args", "agentArgs",
  "agent-model", "agentModel", "agent-timeout-ms", "agentTimeoutMs", "agent-attest-public-key", "agentAttestPublicKey", ...ON_OFF_FLAGS, "full"]);

/** Of a repeated flag the last one wins. Only --agent-args and the app's --invariant ("repeated: true") make a list. */
function setOption(options: Record<string, unknown>, key: string, value: unknown): void {
  if (value === "" && options[key] && ON_OFF_FLAGS.has(key)) return; // `--tee --tee=`: an empty value never turns a given one off
  const list = ["agent-args", "agentArgs", "invariant"].includes(key) && options[key] !== undefined;
  options[key] = list ? [options[key], value].flat() : value;
}

export function parseArgv(argv: string[]): ParsedArgv {
  const command = argv.length > 0 ? argv[0] : "";
  const rest = argv.slice(1);
  const positionals: string[] = [];
  const options: Record<string, unknown> = {};
  const flags = new Map<string, string>();

  let wordsBefore: number | undefined;
  let looseValue: string | undefined;
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (wordsBefore === undefined && token === "--") {
      wordsBefore = positionals.length;
      continue;
    }
    if (wordsBefore !== undefined || !token.startsWith("-")) {
      positionals.push(token);
      continue;
    }

    // token starts with "-" (either "-x" or "--flag[=value]").
    const isLong = token.startsWith("--");
    const body = isLong ? token.slice(2) : token.slice(1);
    const eqIndex = body.indexOf("=");
    const name = eqIndex === -1 ? body : body.slice(0, eqIndex);
    const key = isLong ? name : SHORT_FLAG_TABLE[name] || name;
    flags.set(key, token.split(/[=\s]/)[0]); // one word: a key's text given as a flag is never printed
    const next = rest[i + 1];
    if (eqIndex !== -1) {
      setOption(options, key, body.slice(eqIndex + 1));
    } else if (!ON_OFF_FLAGS.has(key) && next !== undefined && !next.startsWith("-")) {
      setOption(options, key, next);
      i += 1;
    } else {
      if (ON_OFF_FLAGS.has(key) && /^(true|false|yes|no|on|off|1|0)$/i.test(next ?? "")) looseValue ??= next;
      setOption(options, key, true);
    }
  }

  return { command, positionals, options, flags, wordsBefore, looseValue };
}

/** Every top-level command name, for "did you mean". */
export const KNOWN_COMMANDS: Set<string> = new Set(["help", "report", "check", "version"]);

/** Levenshtein edit distance between two strings. */
function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = new Array(n + 1);
  for (let j = 0; j <= n; j += 1) dp[j] = j;
  for (let i = 1; i <= m; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const temp = dp[j];
      dp[j] = a[i - 1] === b[j - 1]
        ? prev
        : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = temp;
    }
  }
  return dp[n];
}

/** Nearest of `names`, or undefined when none is close (input under 2 chars,
 *  distance over 3 or over half the input). */
export function suggestCommand(input: string, names: Iterable<string> = KNOWN_COMMANDS): string | undefined {
  if (!input || input.length < 2) return undefined;
  let best: string | undefined;
  let bestDistance = Infinity;
  for (const candidate of names) {
    if (candidate === input) continue;
    const distance = levenshtein(input, candidate);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  }
  return bestDistance > 3 || bestDistance > input.length / 2 ? undefined : best;
}
