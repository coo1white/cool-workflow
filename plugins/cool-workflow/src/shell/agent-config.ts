// shell/agent-config.ts — which agent command CW delegates to. Order per
// field: flags > env > $CW_HOME/agent-config.json > PATH auto-detect > none.
// The command and its args are one unit: both come from the first layer that
// sets a command. `builtin:<name>` expands to a bundled wrapper script.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { findProgram, optionalArg as trimmed, splitAgentCommand } from "../core/util/cli-args.js";
import { AgentDelegationConfig } from "./execution-backend/agent.js";

/** CW_HOME > XDG_STATE_HOME/cool-workflow > ~/.local/state/cool-workflow. */
function agentConfigPath(env: NodeJS.ProcessEnv): string {
  if (env.CW_HOME?.trim()) return path.resolve(env.CW_HOME, "agent-config.json");
  if (env.XDG_STATE_HOME?.trim()) return path.resolve(env.XDG_STATE_HOME, "cool-workflow", "agent-config.json");
  return path.join(os.homedir(), ".local", "state", "cool-workflow", "agent-config.json");
}

function asStringArray(value: unknown): string[] | undefined {
  if (typeof value === "string" && value) return [value];
  return Array.isArray(value) && value.length ? value.map(String) : undefined;
}

/** The config file, if any; a corrupt one reads as absent. Never throws. */
function loadAgentConfigFile(env: NodeJS.ProcessEnv): AgentDelegationConfig | undefined {
  const file = agentConfigPath(env);
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
    return {
      command: trimmed(parsed.command),
      args: Array.isArray(parsed.args) ? asStringArray(parsed.args) : undefined, // a list; text there is not one word of the command
      model: trimmed(parsed.model),
      timeoutMs: typeof parsed.timeoutMs === "number" ? parsed.timeoutMs : undefined,
      attestPublicKey: trimmed(parsed.attestPublicKey),
      source: "file",
    };
  } catch {
    return undefined;
  }
}

/** A time limit in ms; undefined when not given. Fails closed on other text. */
function timeLimit(name: string, value: unknown): number | undefined {
  if (value === true || !(Number(value ?? 0) >= 0)) throw new Error(`Invalid ${name}: expected a number of milliseconds`);
  return value === undefined ? undefined : Number(value);
}

function agentConfigFromEnv(env: NodeJS.ProcessEnv): AgentDelegationConfig {
  return {
    ...splitAgentCommand(trimmed(env.CW_AGENT_COMMAND), undefined),
    model: trimmed(env.CW_AGENT_MODEL),
    attestPublicKey: trimmed(env.CW_AGENT_ATTEST_PUBKEY),
    source: "env",
  };
}

function agentConfigFromArgs(args: Record<string, unknown>): AgentDelegationConfig {
  return {
    ...splitAgentCommand(trimmed(args.agentCommand ?? args["agent-command"]), asStringArray(args.agentArgs ?? args["agent-args"])),
    model: trimmed(args.agentModel ?? args["agent-model"]),
    attestPublicKey: trimmed(args.agentAttestPublicKey ?? args["agent-attest-public-key"]),
    source: "flag",
  };
}

/** The first known agent CLI on PATH; off with CW_NO_AUTO_AGENT=1. */
function detectAgentFromPath(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.CW_NO_AUTO_AGENT === "1") return undefined;
  const known = ["claude", "codex", "gemini", "opencode", "muse"];
  const scripts = builtinScripts();
  return known.find((name) => scripts[name] && findProgram(name, env, (file) => { try { return fs.statSync(file).isFile(); } catch { return false; } }));
}

const AGENTS_DIR = path.join(import.meta.dirname, "..", "..", "scripts", "agents");

/** Each builtin name and its wrapper script in AGENTS_DIR. */
function builtinScripts(): Record<string, string> {
  return JSON.parse(fs.readFileSync(path.join(AGENTS_DIR, "builtin-templates.json"), "utf8")).templates || {};
}

/** `builtin:<name>` as `node <script> {{input}} {{result}}`; the model --agent-model names and the args come after. */
function expandBuiltinAgent(command: string | undefined, args: string[] | undefined, model: string | undefined): Pick<AgentDelegationConfig, "command" | "args"> {
  if (!command || !command.startsWith("builtin:")) return { command, args };
  const name = command.slice("builtin:".length).trim();
  const scripts = builtinScripts();
  if (!scripts[name]) {
    throw new Error(`Unknown builtin agent template "${name}" — available: ${Object.keys(scripts).join(", ")}`);
  }
  const script = path.join(AGENTS_DIR, scripts[name]);
  const rest = model ? ["--model", "{{model}}", ...(args || [])] : args;
  // The command text is split on white space, so a script path with a space goes in args.
  return /\s/.test(script) ? { command: "node", args: [script, "{{input}}", "{{result}}", ...(rest || [])] } : { command: `node ${script} {{input}} {{result}}`, args: rest };
}

export const AGENT_FIX =
  'Install an agent CLI such as Claude Code, then add -claude to your cw command, for one: cw -q "your question" -claude (or set CW_AGENT_COMMAND=builtin:claude). -codex, -gemini and -opencode work too.';

/** The effective config; `source` names the layer the command came from. */
export function resolveAgentConfig(args: Record<string, unknown> = {}, env: NodeJS.ProcessEnv = process.env): AgentDelegationConfig {
  const flagCfg = agentConfigFromArgs(args);
  const envCfg = agentConfigFromEnv(env);
  const fileCfg = loadAgentConfigFile(env);
  // Args come from the same layer as the command, never a lower one.
  const commandLayer = [flagCfg, envCfg, fileCfg].find((layer) => layer && layer.command !== undefined);
  const { command, args: cfgArgs } = expandBuiltinAgent(commandLayer?.command, commandLayer ? commandLayer.args : flagCfg.args ?? envCfg.args ?? fileCfg?.args, flagCfg.model);
  const model = flagCfg.model ?? envCfg.model ?? fileCfg?.model;
  const flagLimit = timeLimit("--agent-timeout-ms", args.agentTimeoutMs ?? args["agent-timeout-ms"]);
  const timeoutMs = flagLimit ?? timeLimit("CW_AGENT_TIMEOUT_MS", trimmed(env.CW_AGENT_TIMEOUT_MS)) ?? fileCfg?.timeoutMs;
  const attestPublicKey = flagCfg.attestPublicKey ?? envCfg.attestPublicKey ?? fileCfg?.attestPublicKey;
  const base = { model, timeoutMs, attestPublicKey };
  if (command) return { ...base, command, args: cfgArgs, source: commandLayer!.source };
  const detected = detectAgentFromPath(env);
  if (!detected) return { ...base, args: cfgArgs, source: "none" };
  // A found "gemini" is builtin:gemini-cli (builtin:gemini is opencode's).
  const template = detected === "gemini" ? "gemini-cli" : detected;
  return { ...base, ...expandBuiltinAgent(`builtin:${template}`, undefined, flagCfg.model), model: model || `builtin:${template}`, source: "auto" };
}
