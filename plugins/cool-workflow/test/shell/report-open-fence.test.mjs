#!/usr/bin/env node
// report-open-fence — a code fence a result leaves open ends with that
// result: the results and CW's own sections after it (telemetry, commits)
// turned into code in report.html and in a Markdown viewer. report.md still
// holds each result as it is, which verify-bundle checks.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fenceAfter } from "../../dist/core/format/report-html.js";
import { writeReport } from "../../dist/shell/report.js";
import { runPaths } from "../../dist/shell/run-store.js";
import { tmpWorkspace } from "../helpers/workspace.mjs";

const cwd = tmpWorkspace("cw-open-fence-");
const F = "`".repeat(3);

function report(result) {
  const paths = runPaths(path.join(cwd, ".cw", "runs", "r"));
  const tasks = ["map:a", "verdict:s"].map((id) => ({ id, phase: "P", status: "completed", prompt: "p", resultPath: path.join(paths.resultsDir, `${id}.md`) }));
  fs.mkdirSync(paths.resultsDir, { recursive: true });
  for (const task of tasks) fs.writeFileSync(task.resultPath, result);
  writeReport({ id: "r", cwd, workflow: { id: "w", title: "W" }, inputs: {}, loopStage: "observe", commits: [], tasks, phases: [{ id: "p", name: "P", taskIds: tasks.map((t) => t.id) }], paths });
  const md = fs.readFileSync(paths.report, "utf8");
  const html = fs.readFileSync(path.join(paths.runDir, "report.html"), "utf8");
  return { md, html, body: `Result: ${tasks[0].resultPath}\n\n${result.trim()}` };
}

const whole = {
  "a closed fence": `see a.ts:1\n\n${F}js\nlet a\n${F}\nend`,
  "code between marks on one line": `see a.ts:1\n${F}npm test${F} passes`,
  "a longer fence around a fence": `see a.ts:1\n${F}\`md\n${F}js\nlet a\n${F}\n${F}\``,
  "a fence deeper in a fence": `see a.ts:1\n${F}md\n1. Do:\n\n    ${F}bash\n    npm test\n    ${F}\n${F}\nend`,
  "a tab before the marks": `see a.ts:1\n${F}md\n\t${F}\n${F}\nend`,
  "a fence deep in a list": `see a.ts:1\n1. Do:\n\n    ${F}bash\n    npm test\n    ${F}\nend`,
  "a fence in a list": `see a.ts:1\n- ${F}js\n  let a\n  ${F}\nend`,
};
const open = {
  "a fence left open": [`see a.ts:1\n\n${F}js\nlet a`, F],
  "a tilde fence": ["see a.ts:1\n~~~\nlet a", "~~~"],
  "a fence in a list, left open": [`see a.ts:1\n1. ${F}js\n   let a`, `   ${F}`],
};
for (const [name, text] of [...Object.entries(whole).map(([k, v]) => [k, [v, ""]]), ...Object.entries(open)]) {
  const [result, added] = text;
  const { md, html, body } = report(result);
  assert.ok(md.includes(`${body}\n${added ? `${added}\n` : ""}\n### verdict:s\n`), `${name}: the result as it is, then ${added || "nothing"}`);
  for (const heading of ["### verdict:s", "## Telemetry", "## State Commits"]) {
    const [, marks, title] = heading.match(/^(#+) (.*)$/);
    assert.ok(html.includes(`<h${marks.length}>${title}</h${marks.length}>`), `${name}: ${heading} is a heading in report.html`);
  }
  assert.equal(html.match(/<pre>/g)?.length, html.match(/<\/pre>/g)?.length, name);
}

// Only spaces may follow the marks that end a fence. With any other blank there
// Markdown goes on with the code, so CW must not take a heading after it for code.
assert.equal(fenceAfter("```\u00a0", "```"), "```");
assert.equal(fenceAfter("``` \r", "```"), "");
fenceAfter("\t".repeat(3_000_000), ""); // used to run out of stack

const started = process.hrtime.bigint();
for (const unit of ["`", "- ", "1", "~", " ", "\t"]) fenceAfter(`${unit.repeat(300_000)}x\``, "");
assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 2000, "a long line is read in one pass");

console.log("report-open-fence: ok");
