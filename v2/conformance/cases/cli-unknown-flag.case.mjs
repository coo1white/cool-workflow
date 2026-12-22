#!/usr/bin/env node

// cli-unknown-flag — a flag no command reads is refused before a run is made:
// exit 1, nothing on stdout, no .cw folder, no agent started. It used to be
// dropped without a word: `-cladue` ran some OTHER agent, `--rpeo DIR`
// reviewed the current folder, `--require-signature` checked no signature.

import fs from "node:fs";
import path from "node:path";
import { run, gitRepo, caseMain, assert, stubAgentEnv, WORK } from "../lib.mjs";

caseMain(() => {
  const repo = gitRepo({ "a.txt": "hello\n" });
  const refused = (args, message) => {
    const r = run(args, { cwd: repo, env: stubAgentEnv("a.txt:1") });
    assert.equal(r.status, 1, `cw ${args.join(" ")}: refused`);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr, `cw: Unknown flag: ${message}\n  Try: cw help\n`);
    assert.ok(!fs.existsSync(path.join(repo, ".cw")), "nothing is written");
  };

  // Typos get the near flag, a vendor with its one dash.
  refused(["-q", "x", "-cladue"], "-cladue. Did you mean: -claude?");
  refused(["-q", "-cladue", "x"], "-cladue. Did you mean: -claude?");
  refused(["-q", "x", "--rpeo", WORK], "--rpeo. Did you mean: --repo?");
  refused(["-q", "x", `--rpeo=${WORK}`], "--rpeo. Did you mean: --repo?");
  refused(["-q", "x", "--agent-modle", "m"], "--agent-modle. Did you mean: --agent-model?");
  refused(["-q", "x", "--model", "m"], "--model. Did you mean: --agent-model?");
  refused(["--question", "x", "--jsno"], "--jsno. Did you mean: --json?");
  refused(["--resume", "--run", "r", "--qiet"], "--qiet. Did you mean: --quiet?");
  refused(["-q", "x", "--no-colour"], "--no-colour. Did you mean: --no-color?");
  refused(["-q", "x", "--hepl"], "--hepl. Did you mean: --help?");
  // A guess starts with the same letter: "--bogus" was told of "--focus", "--opus" too.
  for (const flag of ["--bogus", "--silent", "--color"]) refused(["-q", "x", flag], flag);
  // The first one is named.
  refused(["-q", "x", "--shwo", "--opne"], "--shwo. Did you mean: --show?");
  // Flags that were removed, and tokens that name nothing.
  for (const flag of ["--fast", "--check", "--concurrency", "--incremental", "--__proto__", "--r", "-"]) refused(["-q", "x", flag], flag);

  // The other commands keep to the same rule.
  refused(["report", "--shwo"], "--shwo. Did you mean: --show?");
  refused(["report", "bundle", "r", "--ouput", "f"], "--ouput. Did you mean: --output?");
  refused(["report", "verify-bundle", "f", "--require-signature"], "--require-signature. Did you mean: --require-signatures?");
  refused(["check", "list", "--rpeo", WORK], "--rpeo. Did you mean: --repo?");
  refused(["check", "show", "rc-0123456789abcdef", "--rpeo", WORK], "--rpeo. Did you mean: --repo?");

  // Help, a wrong command name, and the words after "--" are as before.
  assert.equal(run(["-q", "x", "-cladue", "--help"], { cwd: repo }).status, 0);
  assert.match(run(["reprot", "--shwo"], { cwd: repo }).stderr, /^cw: Unknown command: reprot\. /);
  const dashes = run(["check", "--", "echo", "--fast", "-cladue"], { cwd: repo });
  assert.deepEqual(JSON.parse(dashes.stdout).argv, ["echo", "--fast", "-cladue"]);
  const asked = run(["-q", "x", "--json", "--", "--rpeo"], { cwd: repo, env: stubAgentEnv("a.txt:1") });
  assert.equal(asked.status, 0, asked.stderr);
});
