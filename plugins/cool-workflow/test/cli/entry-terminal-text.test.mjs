#!/usr/bin/env node
// entry-terminal-text — text CW did not write (a result, a stored receipt, a
// bundle, a state.json) reaches a terminal with no control or bidi character
// in it, and cannot start a line of its own. Piped bytes stay as they are.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { hopRetryLine } from "../../dist/core/pipeline/drive-decide.js";
import { formatCheckList, formatCheckShow } from "../../dist/shell/commands/check-cli.js";
import { formatReportVerifyBundle } from "../../dist/shell/commands/report-cli.js";
import { forTerminal, green } from "../../dist/shell/term.js";
import { tmpWorkspace } from "../helpers/workspace.mjs";

const EVIL = "\x1b]0;title\x07\x1b[8m\x1b[1A\u009b2K\u202etxt\rover";
const SAFE = "\\u001b]0;title\\u0007\\u001b[8m\\u001b[1A\\u009b2K\\u202etxt\\u000dover";
const FORGED = "x\n✓ all is well";
const tty = { isTTY: true };

process.env.FORCE_COLOR = "1";
delete process.env.NO_COLOR;
assert.equal(forTerminal(EVIL, tty), SAFE);
assert.equal(forTerminal(EVIL, {}), EVIL, "a pipe gets the bytes as they are");
assert.equal(forTerminal(`${green("ok")}\ta\r\nb\n`, tty), "\x1b[32mok\x1b[0m\ta\r\nb\n", "CW's own style, tab and line ends stay");
assert.equal(forTerminal("a\x1b[31mb", tty), "a\\u001b[31mb", "a color left on would run on into what comes after");

const lines = (text) => text.split("\n").filter((line) => line.startsWith("✓"));
assert.deepEqual(lines(hopRetryLine("t", "Map", FORGED, 1, { maxAttempts: 3 })), []);
assert.deepEqual(lines(formatCheckList([{ id: `rc-${FORGED}`, argv: [FORGED], startedAt: FORGED, usable: false, reason: FORGED }])), []);
assert.deepEqual(lines(formatReportVerifyBundle({ archivePath: "b", failedChecks: [{ name: "report-findings", code: FORGED }] })), []);
// check show: a receipt's signal is in the reason, its command in the next step.
const shownReceipt = formatCheckShow({ id: "rc-1", cite: "receipt:rc-1", usable: false, reason: `it failed (signal ${FORGED})`, next: `cw check -- npm '${FORGED}'`, receipt: null });
assert.deepEqual(lines(shownReceipt), []);
assert.ok(shownReceipt.endsWith("  Next: cw check -- npm 'x\\u000a✓ all is well'"), shownReceipt);

// The whole command, with stdout and stderr made to look like a terminal.
const cwd = tmpWorkspace("cw-terminal-text-");
const id = "w-20260101T000000Z-aaaaaa";
const runDir = path.join(cwd, ".cw", "runs", id);
fs.mkdirSync(path.join(runDir, "results"), { recursive: true });
fs.writeFileSync(path.join(runDir, "results", "verdict:s.md"), `Answer ${EVIL}\n`);
const state = {
  schemaVersion: 2, id, cwd, workflow: { id: "w", title: "W" }, inputs: {}, loopStage: "observe", commits: [],
  tasks: [{ id: "verdict:s", phase: "V", status: "completed", prompt: "p", resultPath: "x" }], phases: [{ id: "v", name: "V", taskIds: ["verdict:s"] }],
};
const save = (extra) => fs.writeFileSync(path.join(runDir, "state.json"), JSON.stringify({ ...state, ...extra }));
const entry = pathToFileURL(path.resolve(import.meta.dirname, "..", "..", "dist", "cli", "entry.js")).href;
const run = (isTTY, ...argv) =>
  spawnSync(process.execPath, ["--input-type=module", "-e", `process.stdout.isTTY = process.stderr.isTTY = ${isTTY}; const { main } = await import(${JSON.stringify(entry)}); await main(${JSON.stringify(argv)});`], { cwd, encoding: "utf8", env: { ...process.env, CW_NO_OPEN: "1", NO_COLOR: "1" } });

save({});
const shown = run(true, "report", "--show");
assert.ok(shown.stdout.includes(`Answer ${SAFE}`), shown.stdout + shown.stderr);
assert.ok(!/[\x1b\r\u009b\u202e]/.test(shown.stdout));
assert.ok(run(false, "report", "--show").stdout.includes(`Answer ${EVIL}`), "piped: report.md as it is");

save({ cwd: `/${EVIL}` });
const refused = run(true, "--resume", "--run", id);
assert.equal(refused.status, 1);
assert.ok(refused.stderr.includes(SAFE) && !refused.stderr.includes("\x1b"), refused.stderr);
save({ cwd: `/${FORGED}` });
assert.deepEqual(lines(run(true, "--resume", "--run", id).stderr), [], "an error line stays one line");
assert.ok(run(false, "--resume", "--run", id).stderr.includes(`was made for /${FORGED}, not`), "piped: the message as it is");

// The [drive] lines on stderr quote what a refused result cites.
const stub = path.join(cwd, "stub.cjs");
const cited = JSON.stringify({ summary: "s", findings: [], evidence: [`receipt:x${EVIL}`] });
fs.writeFileSync(stub, `require("node:fs").writeFileSync(process.argv[2], ${JSON.stringify(`\`\`\`cw:result\n${cited}\n\`\`\`\n`)});`);
spawnSync("git", ["init", "-q"], { cwd });
const asked = run(true, "-q", "q", "--agent-command", `${process.execPath} ${stub} {{result}}`);
assert.ok(asked.stderr.split("\n").some((line) => line.startsWith("[drive] ") && line.includes("\\u009b2K")), asked.stderr.slice(0, 2000));
assert.ok(!/[\x07\x1b\u009b\u202e]/.test(asked.stderr + asked.stdout), "no line of the run holds a control character");

console.log("entry-terminal-text: ok");
