#!/usr/bin/env node
// cli-arg-parsing-smoke — guards parseArgv's "a flag's value is never another flag"
// invariant. A valueless double-dash flag used to greedily swallow the FOLLOWING
// single-dash flag (the double-dash value check only rejected a `--`-leading next token),
// so `run app --drive -dir /p` set drive="-dir" and dropped -dir entirely — breaking
// `-dir`/`-d`/`-r` whenever they trailed a boolean `--flag`. This asserts the fix AND the
// escape hatches (`--key=-value`, `--`) that keep a legitimately dash-leading value usable.

import assert from "node:assert/strict";
import path from "node:path";
// v2: parseArgv moved from the flat dist/orchestrator.js facade into dist/cli/parseargv.js.
import { parseArgv } from "../dist/cli/parseargv.js";
import * as parseargvModule from "../dist/cli/parseargv.js";
import * as helpModule from "../dist/core/format/help.js";
import childProcessModule from "node:child_process";
import fsModule from "node:fs";
import { tmpDir } from "./helpers/workspace.mjs";

// 1. The regression: `--quiet` (boolean) must NOT consume the following `-dir` flag.
{
  const a = parseArgv(["report", "some-run", "--quiet", "-dir", "/p"]);
  assert.equal(a.command, "report");
  assert.deepEqual(a.positionals, ["some-run"]);
  assert.equal(a.options.quiet, true, "--quiet stays a boolean flag (must not swallow -dir)");
  assert.equal(a.options.dir, "/p", "-dir is parsed as its own flag with its value");
  console.log("argparse: a boolean --quiet does not swallow a trailing -dir ok");
}

// 2. Same for every single-dash alias trailing a boolean flag (-d, -r, -q -> dir/repo/question).
for (const [flag, key] of [["-d", "dir"], ["-r", "repo"], ["-q", "question"]]) {
  const a = parseArgv(["report", "--quiet", flag, "value"]);
  assert.equal(a.options.quiet, true, `--quiet stays boolean before ${flag}`);
  assert.equal(a.options[key], "value", `${flag} -> options.${key}=value even after a boolean flag`);
}
console.log("argparse: a boolean flag never swallows a trailing -d/-r/-q ok");

// 3. A double-dash flag with a real (non-dash) value still consumes it (no over-correction).
{
  const a = parseArgv(["report", "--repo", "/x", "--question", "hello"]);
  assert.equal(a.options.repo, "/x", "--repo still consumes its path value");
  assert.equal(a.options.question, "hello", "--question still consumes its value");
}
console.log("argparse: --flag still consumes a normal (non-dash) value ok");

// 4. Escape hatches for a value that legitimately starts with `-`.
{
  const eq = parseArgv(["report", "--question=-weird"]);
  assert.equal(eq.options.question, "-weird", "--key=-value preserves a dash-leading value");
  const dd = parseArgv(["check", "--", "-weird"]);
  assert.ok(dd.positionals.includes("-weird"), "`--` end-of-options passes a dash-leading token through as a positional");
}
console.log("argparse: --key=-value and -- escape hatches keep dash-leading values usable ok");

// 4b. An on/off flag never takes the next word. It used to, so the word was
// lost: `cw report --show <id>` showed the newest run, `cw check --tee npm
// test` ran `test`. The runs end to end are in v2/conformance
// (cli-on-off-flags, cli-vendor-flags).
{
  const onOff = [
    "--show", "--open", "--tee", "--json", "--quiet", "--verbose", "--no-color", "--no-open", "--noOpen", "--resume", "--help", "-h", "--version", "-v",
    "--strict-signatures", "--strictSignatures", "--strictSigs", "--require-signatures", "--requireSignatures", "--requireSigs",
    "-claude", "-codex", "-gemini", "-opencode", "-deepseek", "-muse", "-copilot", "-antigravity", "-grok",
  ];
  for (const flag of onOff) {
    const key = { "-h": "help", "-v": "version" }[flag] || flag.replace(/^-+/, "");
    const a = parseArgv(["report", flag, "word", "last"]);
    assert.deepEqual(a.positionals, ["word", "last"], `${flag} must not take the word after it`);
    assert.equal(a.options[key], true, `${flag} is on`);
    assert.equal(parseArgv(["report", `${flag}=x`]).options[key], "x", `${flag}=x keeps its value`);
  }
  // The help is the list a user sees: a flag shown with a value ("--output
  // FILE") takes the next word, one shown alone ("--show") does not. A new
  // on/off flag that is not in the parser's list fails here.
  const { COMMANDS } = await import("../dist/wiring/commands.js");
  const shown = COMMANDS.flatMap((row) => row.flags || []).map((flag) => flag.name);
  const front = [...helpModule.formatHelp().matchAll(/^  (?:-\w, )?(--?[a-z][a-z-]+(?: [A-Z]+)?)  /gm)].map((m) => m[1]);
  assert.ok(shown.includes("--show") && front.includes("--quiet") && front.includes("-claude") && front.includes("--repo PATH"), "the help lists are read");
  for (const name of [...shown, ...front]) {
    const [flag, value] = name.split(" ");
    assert.deepEqual(parseArgv(["report", flag, "word"]).positionals, value ? [] : ["word"], `help shows "${name}"`);
  }
}
console.log("argparse: an on/off flag never takes the next word ok");

// 4c. Every flag name that src/ or the bundled app reads is known; one that is
// left out of the list would be refused (v2/conformance, cli-unknown-flag).
// The names are read from the source, so a new flag is held to this too.
{
  const root = path.resolve(import.meta.dirname, "..");
  const read = new Set();
  const files = fsModule.readdirSync(path.join(root, "src"), { recursive: true }).filter((f) => f.endsWith(".ts"));
  for (const file of files.filter((f) => /^(cli|wiring|shell.commands)[\\/]|agent-config/.test(f))) {
    const text = fsModule.readFileSync(path.join(root, "src", file), "utf8");
    for (const m of text.matchAll(/(?<![-\w])(?:args|options)(?:\.([a-zA-Z]+)|\["([a-z-]+)"\])/g)) read.add(m[1] || m[2]);
  }
  for (const name of ["command", "positionals", "options", "flags", "wordsBefore", "looseValue"]) read.delete(name); // fields of ParsedArgv
  const app = fsModule.readFileSync(path.join(root, "apps", "architecture-review", "workflow.js"), "utf8");
  for (const m of app.matchAll(/\binput\("(\w+)"/g)) read.add(m[1]);
  for (const name of ["agent-timeout-ms", "agentArgs", "strictSigs", "invariant", "focus"]) assert.ok(read.has(name), `the scan finds ${name}`);
  const unknown = (...tokens) => [...parseArgv(["-q", "x", ...tokens]).flags].filter(([name]) => !parseargvModule.KNOWN_FLAGS.has(name)).map(([, typed]) => typed);
  for (const name of [...read, "cwd", "dir", "full"]) assert.deepEqual(unknown(`--${name}`, `--${name}=x`, `-${name}`), [], `--${name} is known`);
  assert.deepEqual(unknown("-r", "-d", "-a", "-h", "-v"), [], "the short flags are known");
  assert.deepEqual(unknown("--nope=1", "--other", "-z"), ["--nope", "--other", "-z"], "unknown flags, as typed, with no value");
  assert.deepEqual(unknown("--pubkey", "-----BEGIN PRIVATE KEY-----\nc2VjcmV0"), ["-----BEGIN"], "key text after a space is refused, and never printed");
  assert.deepEqual(unknown("--", "--nope"), [], "a word after -- is no flag");
}
console.log("argparse: every flag name the code reads is known ok");

// 5. Regression: the dead `update` verb must not come back. The old build's help
// offered `update` and KNOWN_COMMANDS had it, but no dispatch arm was behind it —
// so `cw update` said "Unknown command: update. Did you mean: update?" (a hint
// that points at itself) and `cw help` offered a verb that could not run. Guard
// both surfaces, then pin the general rule: every "did you mean" candidate must
// be a verb the help text offers ("help" itself is the one pass — the reader is
// already looking at the help). The parity smoke's helpUndeclaredCliTokens check
// then ties help tokens to real dispatch rows, closing the loop.
{
  const { KNOWN_COMMANDS } = parseargvModule;
  const { formatHelp } = helpModule;
  const helpText = formatHelp();
  const helpTokens = new Set(helpText.split(/[\s|]+/));
  assert.ok(!KNOWN_COMMANDS.has("update"), "KNOWN_COMMANDS must not have the dead `update` verb");
  assert.ok(!helpTokens.has("update"), "cw help must not offer the dead `update` verb");
  for (const cmd of KNOWN_COMMANDS) {
    if (cmd === "help") continue;
    assert.ok(helpTokens.has(cmd), `did-you-mean candidate "${cmd}" must be a verb the help text offers`);
  }
}
console.log("argparse: no dead verb in KNOWN_COMMANDS or cw help (update stays gone) ok");


// suggestCommand never suggests its own input back. A caller only asks for a
// suggestion when the input did NOT resolve, so a distance-0 self-match (an
// alias token like "audit-run" that IS in KNOWN_COMMANDS but had no help rows)
// used to make `cw help audit-run` say "Did you mean: cw audit-run" — a hint
// pointing at the very word the user just typed.
{
  const { suggestCommand, KNOWN_COMMANDS } = parseargvModule;
  for (const cmd of KNOWN_COMMANDS) {
    assert.notEqual(suggestCommand(cmd), cmd, `suggestCommand("${cmd}") must never suggest the input itself`);
  }
  // The near-typo path is untouched: a close misspelling still gets its hint.
  assert.equal(suggestCommand("versio"), "version", "a near-typo still gets its suggestion");
  assert.equal(suggestCommand("repot"), "report", "a near-typo still gets its suggestion");
  // A word far from every verb gets no suggestion.
  assert.equal(suggestCommand("audit-run"), undefined, "audit-run gets no suggestion");
}
console.log("argparse: suggestCommand never points at its own input ok");

// 7. Help says `cw --resume --run <id>` — the line must be accepted as typed
// (not "Unknown command: --resume"), and `--resume --run <id> --repo <path>`
// must find the run from a different folder.
{
  const { spawnSync } = childProcessModule;
  const fs = fsModule;
  const cli = path.resolve(import.meta.dirname, "..", "dist", "cli.js");
  const env = { ...process.env, CW_NO_AUTO_AGENT: "1" };
  delete env.CW_AGENT_COMMAND;
  delete env.CW_AGENT_ENDPOINT;
  const repo = tmpDir("cw-resume-flag-");
  fs.writeFileSync(path.join(repo, "README.md"), "# t\n", "utf8");
  spawnSync("git", ["init", "-q"], { cwd: repo });
  // No agent: the run is planned, then stops blocked (exit 2).
  const planned = spawnSync(process.execPath, [cli, "-q", "q", "--json"], { cwd: repo, encoding: "utf8", env });
  assert.equal(planned.status, 2, planned.stderr);
  const runId = JSON.parse(planned.stdout).runId;
  const resumed = spawnSync(process.execPath, [cli, "--resume", "--run", runId, "--json"], { cwd: repo, encoding: "utf8", env });
  assert.doesNotMatch(resumed.stderr || "", /Unknown command/, "cw --resume --run <id> is accepted as the help says");
  assert.equal(JSON.parse(resumed.stdout).runId, runId, "--resume --run <id> reaches the same run");
  const elsewhere = tmpDir("cw-resume-elsewhere-");
  const found = spawnSync(process.execPath, [cli, "--resume", "--run", runId, "--repo", repo, "--json"], { cwd: elsewhere, encoding: "utf8", env });
  assert.doesNotMatch(found.stderr || "", /not found/, "--resume --run <id> --repo <path> finds the run from another folder");
  assert.equal(JSON.parse(found.stdout).runId, runId, "--resume --repo <path> reaches the same run");
}
console.log("argparse: --resume and --resume --repo lookup ok");

// 9. A repeated flag: the last one wins. It used to become an array that no
// command reads, so `cw check --repo a --repo b` ran in NEITHER folder but in
// the current one, and two --pubkey flags pinned no key at all.
{
  assert.equal(parseArgv(["report", "--repo", "a", "-r", "b"]).options.repo, "b", "the last --repo wins");
  assert.equal(parseArgv(["report", "--json", "--json"]).options.json, true);
  assert.deepEqual(parseArgv(["-q", "--agent-args", "a", "--agent-args", "b", "--agent-args=c"]).options["agent-args"], ["a", "b", "c"], "--agent-args makes a list");
  assert.equal(parseArgv(["report", "--require-signatures", "--require-signatures="]).options["require-signatures"], true, "an empty value never turns a given on/off flag off");
  assert.deepEqual(parseArgv(["-q", "--invariant", "a", "--invariant", "b"]).options.invariant, ["a", "b"], "so does the app's --invariant, marked repeated");
  const { cw } = await import("./helpers/cw.mjs");
  const [here, a, b] = ["here", "a", "b"].map((name) => tmpDir(`cw-repeat-${name}-`));
  const r = cw(["check", "--repo", a, "--repo", b, "--", process.execPath, "-e", "0"], { cwd: here });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(path.dirname(path.dirname(path.dirname(JSON.parse(r.stdout).path))), b, "cw check runs in the last --repo");

  // A bundle that carries its sender's key; the reader pins their own key.
  const fs = fsModule;
  const { generateKeyPairSync } = await import("node:crypto");
  for (const name of ["sender", "mine"]) fs.writeFileSync(path.join(here, `${name}.pem`), generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }));
  const env = { ...process.env, CW_NO_AUTO_AGENT: "1" };
  delete env.CW_AGENT_COMMAND;
  const { runId } = JSON.parse(cw(["-q", "q", "--repo", here, "--json"], { cwd: here, env }).stdout);
  assert.equal(cw(["report", "bundle", runId, "--with-trust-key", "sender.pem", "--output", "sealed.json"], { cwd: here, env }).status, 0);
  for (const pins of [["--pubkey", "mine.pem"], ["--pubkey", "mine.pem", "--pubkey", "mine.pem"]]) {
    const v = cw(["report", "verify-bundle", "sealed.json", ...pins, "--json"], { cwd: here, env });
    assert.equal(JSON.parse(v.stdout).trustKeySource, "argument", `${pins.length / 2} --pubkey: the key given is the key used`);
    assert.equal(v.status, 1, "a bundle with another key does not pass");
  }
}
console.log("argparse: the last of a repeated flag wins ok");

// 10. --repo or --dir (or --cwd) with an empty value (an unset shell variable) is
// refused. It used to be ignored, and the command took the current folder.
{
  const { cw } = await import("./helpers/cw.mjs");
  const here = tmpDir("cw-empty-value-");
  const run = (args) => cw(args, { cwd: here, env: { ...process.env, CW_NO_AUTO_AGENT: "1", CW_AGENT_COMMAND: "" } });
  const refused = (args, flag) => {
    const r = run(args);
    assert.equal(r.status, 1, `cw ${args.join(" ")}: refused`);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr, `cw: ${flag} needs a value\n`);
  };
  for (const [flag, name] of [["--repo", "--repo"], ["-r", "--repo"], ["--dir", "--dir"], ["-d", "--dir"], ["--cwd", "--cwd"]]) {
    for (const value of [[flag, ""], [flag, " "], [flag]]) {
      refused(["check", ...value, "--", process.execPath, "-e", "0"], name);
      refused(["-q", "q", ...value], name);
    }
  }
  assert.deepEqual(fsModule.readdirSync(here), [], "nothing ran and nothing was written");
  assert.equal(run(["report", "--repo", "--help"]).status, 0, "--help still wins");
}
console.log("argparse: an empty --repo or --dir is refused ok");

console.log("cli-arg-parsing-smoke: ok");
