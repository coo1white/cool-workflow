// bench-run-smoke — first regression net for scripts/bench/run.mjs (the bench
// runner had NO tests as a shell script; the Node port gets one).
//
// The full bench path is NOT run here: it drives real `cw -q` rounds against
// the agent stub with 20-45s synthetic delays per round (minutes of wall clock
// by design — see the benchmark doc under project/docs for the operator path). This smoke pins the
// cheap, deterministic surface instead: syntax, the arg/agent contract, and the
// stdout-is-CSV / stderr-is-progress split encoded in the source.

import assert from "node:assert/strict";
import cp from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import osModule from "node:os";

const pluginRoot = path.resolve(import.meta.dirname, "..");
const script = path.join(pluginRoot, "scripts", "bench", "run.mjs");

// 1. The script parses (guards against a broken commit of an operator tool
//    that nothing else in the suite loads).
let res = cp.spawnSync(process.execPath, ["--check", script], { encoding: "utf8" });
assert.equal(res.status, 0, `run.mjs must parse\nSTDERR:\n${res.stderr}`);

// 2. Unknown agent fails fast: exit 1, named on stderr, nothing on stdout
//    (stdout is reserved for the final CSV line).
res = cp.spawnSync(process.execPath, [script, "--agent", "nope"], { encoding: "utf8" });
assert.equal(res.status, 1, "unknown agent must exit 1");
assert.match(res.stderr, /Unknown agent: nope/);
assert.equal(res.stdout, "", "no CSV on the failure path");

// 3. The agent->delay table and the 8-field CSV emit are pinned in source, so
//    a rename/reshape shows up here before it silently breaks the
//    benchmark doc's consumers of the CSV columns.
const source = fs.readFileSync(script, "utf8");
assert.match(source, /claude: 45000, gemini: 30000, deepseek: 20000, codex: 25000/, "agent delay table unchanged");
assert.match(source, /\[ARCH, "22", CONC, AGENT, meanPlanMs, overheadMs, meanMs, DELAY_MS\]/, "CSV column order unchanged");

// 4. The low-delay Track A baseline is opt-in. It must accept a REAL zero
// delay and write a portable JSON report
// without changing the old CSV stdout path.
assert.match(source, /case "--delay-ms":/, "benchmark accepts an opt-in delay override");
assert.match(source, /case "--json-report":/, "benchmark accepts an opt-in JSON report path");
assert.match(source, /medianPlanMs/, "benchmark report carries the plan median");
assert.match(source, /medianDriveMs/, "benchmark report carries the drive median");
assert.match(source, /medianTotalMs/, "benchmark report carries the total median");

// 5. Run the new path once. Its JSON report names all three timings; stdout
// remains the one legacy CSV line, while progress stays on stderr.
const reportDir = fs.mkdtempSync(path.join(osModule.tmpdir(), "cw-bench-report-"));
const report = path.join(reportDir, "report.json");
res = cp.spawnSync(process.execPath, [script, "--agent", "codex", "--runs", "1", "--delay-ms", "0", "--json-report", report], {
  encoding: "utf8",
  timeout: 15000,
});
assert.equal(res.status, 0, `zero-delay benchmark must pass\nSTDERR:\n${res.stderr}`);
assert.match(res.stdout, /^[^\n]+\n$/, "zero-delay benchmark keeps one CSV line on stdout");
const reportValue = JSON.parse(fs.readFileSync(report, "utf8"));
assert.equal(reportValue.schemaVersion, 1);
assert.equal(reportValue.delayMs, 0, "zero is a real delay override");
assert.equal(reportValue.runs.length, 1);
assert.equal(reportValue.runs[0].status, "complete");
assert.equal(reportValue.runs[0].completedWorkers, "14");
for (const key of ["medianPlanMs", "medianDriveMs", "medianTotalMs"]) {
  assert.equal(Number.isSafeInteger(reportValue[key]), true, `${key} is a stable integer metric`);
}
fs.rmSync(reportDir, { recursive: true, force: true });

// 6. A run that did not finish is a failed benchmark, not a fast one: exit 1,
//    no CSV line and no report. (A copy of the runner beside a cli that dies.)
{
  const root = fs.mkdtempSync(path.join(osModule.tmpdir(), "cw-bench-broken-"));
  fs.mkdirSync(path.join(root, "scripts", "bench"), { recursive: true });
  fs.mkdirSync(path.join(root, "dist"));
  const copy = path.join(root, "scripts", "bench", "run.mjs");
  fs.copyFileSync(script, copy);
  fs.writeFileSync(path.join(root, "dist", "cli.js"), 'process.stderr.write("cannot start\\n"); process.exit(1);\n');
  const out = path.join(root, "report.json");
  res = cp.spawnSync(process.execPath, [copy, "--agent", "codex", "--runs", "1", "--delay-ms", "0", "--json-report", out], { encoding: "utf8" });
  assert.equal(res.status, 1, `a cw that dies must fail the benchmark; stdout: ${res.stdout}`);
  assert.equal(res.stdout, "", "no CSV on the failure path");
  assert.match(res.stderr, /bench: run 1 did not complete .*cannot start/);
  assert.equal(fs.existsSync(out), false, "no report either");
  fs.rmSync(root, { recursive: true, force: true });

  for (const runs of ["0", "abc"]) {
    res = cp.spawnSync(process.execPath, [script, "--agent", "codex", "--runs", runs, "--delay-ms", "0"], { encoding: "utf8" });
    assert.equal(res.status, 1, `--runs ${runs} must be refused; stdout: ${res.stdout}`);
    assert.equal(res.stdout, "");
  }
}

process.stdout.write("bench-run-smoke: ok\n");
