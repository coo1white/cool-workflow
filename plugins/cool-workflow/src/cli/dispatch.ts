// cli/dispatch.ts — one parsed argv to one command row, then print its
// result by the row's jsonMode.

import { formatCommandHelp } from "../core/format/help.js";
import type { CommandResult, CommandRow } from "../core/command.js";
import { wantsJson } from "../core/util/cli-args.js";
import { forTerminal } from "../shell/term.js";
import { COMMANDS, findCommand } from "../wiring/commands.js";
import { printJson, styledHelp } from "./io.js";
import { CHECK_FLAGS, KNOWN_FLAGS, ParsedArgv, suggestCommand, VENDORS } from "./parseargv.js";

/** A "default" row prints its human view only on a real TTY without
 *  --json; every pipe gets the same JSON bytes. Color env never picks the mode. */
export function shouldRenderHuman(row: CommandRow, options: Record<string, unknown>, stream: { isTTY?: boolean } = process.stdout): boolean {
  return row.jsonMode === "default" && !wantsJson(options) && Boolean(row.humanRender) && Boolean(stream.isTTY);
}

function writeText(text: string): void {
  process.stdout.write(forTerminal(text.endsWith("\n") ? text : `${text}\n`, process.stdout));
}

function render(result: CommandResult, row: CommandRow, options: Record<string, unknown>): void {
  process.exitCode = result.exitCode ?? 0; // before the write, which may meet a broken pipe
  const useJson = row.jsonMode === "default" || (row.jsonMode === "flag" && wantsJson(options));
  if (shouldRenderHuman(row, options) && result.json !== undefined) writeText(row.humanRender!(result.json));
  else if (useJson && result.json !== undefined) printJson(result.json);
  else if (result.text !== undefined) writeText(result.text);
  else if (result.json !== undefined) printJson(result.json);
}

/** A flag that no command reads is refused, never dropped. `cw check <command>`
 *  is held to its own few, and to no word before its "--": else its receipt would be for another command. */
function refuseUnknownFlag(row: CommandRow, args: ParsedArgv): void {
  const { looseValue } = args;
  const isCheck = row.path.join(" ") === "check";
  const names = isCheck ? CHECK_FLAGS : KNOWN_FLAGS;
  const unknown = [...args.flags].find(([name]) => !names.has(name));
  const form = '"--" before the command: cw check -- <command> [args...]';
  if (!unknown && isCheck && args.wordsBefore) throw new Error(`"${args.positionals[0]}" stands before "--". Put ${form}`);
  if (!unknown && isCheck && args.wordsBefore === undefined && looseValue) throw new Error(`"${looseValue}" after an on/off flag would be read as the command. Put ${form}`);
  if (!unknown) return;
  const word = unknown[1].replace(/^-+/, "");
  // With no "--" the flag is most likely the command's own ("node --test"): no guess.
  const near = isCheck && args.wordsBefore === undefined ? undefined : names.has(`agent-${word}`) ? `agent-${word}` : suggestCommand(word, [...names].filter((name) => name[0] === word[0] && /^[a-z-]{2,}$/.test(name)));
  const hint = near ? `. Did you mean: ${VENDORS.includes(near) ? "-" : "--"}${near}?` : isCheck ? "." : "";
  throw new Error(`Unknown flag: ${unknown[1]}${hint}${isCheck ? ` For a flag of the command itself, put ${form}` : ""}`);
}

/** Run one row; `consumed` positionals were path tokens after the verb. */
export async function runRow(row: CommandRow, args: ParsedArgv, consumed = 0): Promise<void> {
  refuseUnknownFlag(row, args);
  const result = await row.handler({ positionals: args.positionals.slice(consumed), options: args.options });
  render(result, row, args.options);
}

export async function dispatch(args: ParsedArgv): Promise<void> {
  const sub = args.positionals[0];
  const two = sub === undefined ? undefined : findCommand([args.command, sub]);
  if (two) return runRow(two, args, 1);
  const one = findCommand([args.command]);
  if (one) return runRow(one, args);
  if (args.command === "" || args.command === "help") {
    process.stdout.write(args.command === "help" && sub && sub !== "help" ? formatCommandHelp(sub, suggestCommand, COMMANDS) : styledHelp());
    return;
  }
  const hint = suggestCommand(args.command);
  throw new Error(`Unknown command: ${args.command}${hint ? `. Did you mean: ${hint}?` : ""}`);
}
