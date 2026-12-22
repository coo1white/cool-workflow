// core/util/cli-args.ts — argv helpers (optionalArg, wantsJson,
// flagOn, cwdArg, pathFrom) and THE one agent-command parser (CW_AGENT_COMMAND,
// --agent-command, agent-config.json "command", builtin:<name>): split on
// white space, NEVER shell-interpreted. Pure.
import * as path from "node:path";
/** Normalize an optional CLI arg to a trimmed non-empty string, else undefined. */
export function optionalArg(value) {
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
/** True for a non-null object that is not an array. */
export function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** A thrown value's text: an Error's message, else `String(error)`. */
export function messageOf(error) {
    return error instanceof Error ? error.message : String(error);
}
/** Control characters (not tab) become spaces: a value from an agent or a file cannot start a line. */
export function oneLine(value) {
    return value.replace(/[\u0000-\u0008\u000a-\u001f\u007f\u2028\u2029]/g, " ");
}
/** The first `name` in the PATH dirs, or undefined. The caller hands in
 *  the file test. */
export function findProgram(name, env, isFile) {
    for (const dir of (env.PATH || "").split(path.delimiter).filter(Boolean)) {
        const candidate = path.join(dir, name);
        if (isFile(candidate))
            return candidate;
    }
    return undefined;
}
/** True when the caller asked for JSON output (`--json` or `--format json`). */
export function wantsJson(options) {
    return Boolean(options.json || options.format === "json");
}
/** True when a flag is on: `true`, or "true" / "1" / "yes" / "on". */
export function flagOn(value) {
    return value === true || (typeof value === "string" && ["true", "1", "yes", "on"].includes(value.trim().toLowerCase()));
}
/** The folder --cwd names, resolved untrimmed; when it is not set or blank, the process cwd. */
export function cwdArg(args) {
    return typeof args.cwd === "string" && args.cwd.trim() ? path.resolve(args.cwd) : path.resolve();
}
/** `file` as people read it from `dir`: relative when it is inside, else as given. */
export function pathFrom(dir, file) {
    const rel = path.relative(dir, file);
    return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel : file;
}
/** Split one command line on white space into argv tokens. */
export function splitAgentCommandLine(line) {
    return line.split(/\s+/).filter(Boolean);
}
/** Config-layer split: an explicit args array always wins and the command
 *  is kept whole; else a command with white space is split. */
export function splitAgentCommand(command, args) {
    if (!command)
        return { command: undefined, args };
    if (args && args.length)
        return { command, args };
    if (/\s/.test(command)) {
        const parts = splitAgentCommandLine(command);
        return { command: parts[0], args: parts.slice(1) };
    }
    return { command, args };
}
/** Spawn argv from a resolved config: the command's inline tokens, then
 *  the explicit args after them. */
export function agentCommandArgv(command, args) {
    const parts = splitAgentCommandLine(command);
    return { binary: parts[0], args: [...parts.slice(1), ...(args || [])] };
}
/** Fill {{key}} placeholders; an unknown key is left as written. */
export function substituteAgentArg(arg, subst) {
    return arg.replace(/\{\{(\w+)\}\}/g, (_, key) => (key in subst ? subst[key] : `{{${key}}}`));
}
/** Proxy and CA env a child that uses the network needs; one list for the agent, local and container paths. */
export const NETWORK_ENV_NAMES = new Set(["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "all_proxy", "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_USE_ENV_PROXY"]);
