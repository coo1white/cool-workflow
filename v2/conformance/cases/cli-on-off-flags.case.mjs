#!/usr/bin/env node

// cli-on-off-flags — an on/off flag never takes the next word, so it may
// stand before or after the run id, the bundle or the command. (It used to
// take it: `cw report --show <id>` showed the newest run with no warning.)
// The vendor flags have the same check in cli-vendor-flags.

import fs from "node:fs";
import path from "node:path";
import { run, gitRepo, caseMain, assert, WORK } from "../lib.mjs";

caseMain(() => {
  const repo = gitRepo({ "a.txt": "hello\n" });
  const ask = (question) => {
    const r = run(["-q", question, "--json"], { cwd: repo, env: { CW_NO_AUTO_AGENT: "1" } });
    assert.equal(r.status, 2, r.stderr);
    return JSON.parse(r.stdout);
  };
  const first = ask("first question");
  ask("second question");

  // The named run, not the newest one.
  const shown = run(["report", "--show", first.runId], { cwd: repo });
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /first question/);
  assert.doesNotMatch(shown.stdout, /second question/);
  assert.equal(shown.stdout, run(["report", first.runId, "--show"], { cwd: repo }).stdout, "both orders print the same report");

  // CW_OPENER is `true`: the file is made and handed over, no window opens.
  const opened = run(["report", "--open", first.runId], { cwd: repo, env: { CW_OPENER: "true" } });
  assert.equal(opened.status, 0, opened.stderr);
  assert.ok(opened.stdout.includes(first.runId), `--open <id> must open ${first.runId}: ${opened.stdout}`);

  // The whole command runs, with and without "--".
  for (const flag of ["--tee", "--quiet", "--json"]) {
    for (const dashes of [[], ["--"]]) {
      const checked = run(["check", flag, ...dashes, "echo", "one", "two"], { cwd: repo });
      assert.equal(checked.status, 0, `${flag}: ${checked.stderr}`);
      if (flag === "--tee") assert.equal(checked.stdout, "one two\n");
      else assert.deepEqual(JSON.parse(checked.stdout).argv, ["echo", "one", "two"]);
    }
  }

  // The bundle is found after each verify-bundle flag. This one holds no
  // signature, so --require-signatures gives its verdict (exit 1).
  const bundle = path.join(WORK, "first.cwrun.json");
  const sealed = run(["report", "bundle", first.runId, "--output", bundle], { cwd: repo });
  assert.ok(fs.existsSync(bundle), sealed.stderr);
  for (const flag of ["--json", "--strict-signatures", "--require-signatures"]) {
    const after = run(["report", "verify-bundle", bundle, flag], { cwd: repo });
    const before = run(["report", "verify-bundle", flag, bundle], { cwd: repo });
    assert.equal(before.stderr, "", `${flag} <bundle> must find the bundle`);
    assert.deepEqual([before.status, before.stdout], [after.status, after.stdout], `${flag}: both orders give the same verdict`);
  }
});
