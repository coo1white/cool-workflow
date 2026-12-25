// cli/entry.ts — the `cw` / `cool-workflow` binaries: top-level flag
// redirects, then dispatch, then the catch that turns a thrown error into
// `cw: <message>` / `  Try: <hint>` on stderr. Color is TTY/env-gated
// (shell/term.ts); conformance pipes with NO_COLOR=1.
import { parseArgv, suggestCommand, VENDORS } from "./parseargv.js";
import { dispatch, runRow } from "./dispatch.js";
import { formatCommandHelp } from "../core/format/help.js";
import { optionalArg } from "../core/util/cli-args.js";
import { ASK, COMMANDS } from "../wiring/commands.js";
import { CURRENT_COOL_WORKFLOW_VERSION } from "../core/version.js";
import { bold, dim, forTerminal, red } from "../shell/term.js";
import { styledHelp } from "./io.js";
import { recoveryHint } from "../core/format/recovery-hint.js";
export async function runCli(argv = process.argv.slice(2)) {
    const args = parseArgv(argv);
    // Top-level flags: accept --version / -v / --help / -h before command lookup.
    if (args.command?.startsWith("-") || !args.command) {
        if (args.command === "--version" || args.command === "-v" || args.options.v || args.options.version) {
            process.stdout.write(`${CURRENT_COOL_WORKFLOW_VERSION}\n`);
            return;
        }
        if (!args.command || args.command === "--help" || args.command === "-h" || args.options.h || args.options.help) {
            process.stdout.write(styledHelp());
            return;
        }
    }
    // Vendor short flags -> --agent-command.
    for (const vendor of VENDORS)
        if (args.options[vendor])
            args.options["agent-command"] = `builtin:${vendor}`;
    // -dir / --dir / -d is a second name for --repo; an explicit --repo wins.
    if (!args.options.repo && args.options.dir)
        args.options.repo = args.options.dir;
    // Presentation flags set env vars before any agent spawn.
    if (args.options.verbose)
        process.env.CW_VERBOSE = "1";
    if (args.options["no-color"])
        process.env.CW_NO_COLOR = "1";
    // --quiet silences only the [drive] progress lines, not agent output.
    if (args.options.quiet)
        process.env.CW_DRIVE_PROGRESS = "0";
    // `cw <verb> --help` / `-h` -> per-command help.
    if ((args.options.help || args.options.h) && args.command && args.command !== "help" && !args.command.startsWith("-")) {
        process.stdout.write(formatCommandHelp(args.command, suggestCommand, COMMANDS));
        return;
    }
    // An empty one (an unset shell variable) is refused, never swapped for the
    // current folder or the newest run.
    for (const key of ["dir", "repo", "cwd", "run", "runId"])
        if (key in args.options && !optionalArg(args.options[key]))
            throw new Error(`--${key} needs a value`);
    // -q / --question, or a leading --resume: the ask row.
    if (args.command === "-q" || args.command === "--question") {
        if (!args.options.question && args.positionals[0])
            args.options.question = args.positionals.shift();
        return runRow(ASK, args);
    }
    if (!args.command && typeof args.options.question === "string")
        return runRow(ASK, args);
    if (args.command === "--resume") {
        args.options.resume = true;
        return runRow(ASK, args);
    }
    await dispatch(args);
}
/** Broken pipe (`cw ... --json | head`): stop quietly with the command's own
 *  exit code, or 1 when it was not done yet; any other error is thrown again. */
function exitQuietOnEpipe(stream) {
    stream.on("error", (error) => {
        if (error?.code !== "EPIPE")
            throw error;
        setImmediate(() => process.exit(process.exitCode ?? 1));
    });
}
/** On a throw: `cw: <message>` and maybe `  Try: <hint>` on stderr, exit 1. */
export function main(argv = process.argv.slice(2)) {
    exitQuietOnEpipe(process.stdout);
    exitQuietOnEpipe(process.stderr);
    return runCli(argv).then(() => void (process.exitCode ??= 0)).catch((error) => {
        // A broken pipe can also throw EPIPE from write itself: the same quiet stop.
        if (error?.code === "EPIPE")
            return void (process.exitCode ??= 1);
        const message = error instanceof Error ? error.message : String(error);
        // CW's messages are one line: a line break in one came in with a value.
        process.stderr.write(`${bold("cw:", process.stderr)} ${red(process.stderr.isTTY ? forTerminal(message.replace(/\n/g, "\\u000a"), process.stderr) : message, process.stderr)}\n`);
        const hint = recoveryHint(message);
        if (hint)
            process.stderr.write(`  ${dim("Try:", process.stderr)} ${hint}\n`);
        process.exitCode = 1;
    });
}
