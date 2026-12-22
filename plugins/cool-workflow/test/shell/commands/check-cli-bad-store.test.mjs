#!/usr/bin/env node
// check-cli-bad-store — shell/commands/check-cli.ts: a file in .cw/receipts
// that is not a receipt is listed and shown as changed. It never stops
// `cw check list` for the good receipts next to it.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { checkListCli, checkShowCli, formatCheckList, formatCheckShow } from "../../../dist/shell/commands/check-cli.js";
import { cw } from "../../helpers/cw.mjs";
import { tmpDir } from "../../helpers/workspace.mjs";

const repo = tmpDir("cw-bad-store-");
const store = path.join(repo, ".cw", "receipts");
fs.mkdirSync(store, { recursive: true });
const id = "rc-0123456789abcdef";
const file = path.join(store, `${id}.json`);

for (const text of ["null", "[1]", "5", "", '{"argv":[{"toString":1}]}', '{"argv":["a"],"stdout":{"tail":5}}', `{"argv":${"[".repeat(20000)}${"]".repeat(20000)}}`]) {
  fs.writeFileSync(file, text);
  const what = text.slice(0, 40);
  assert.match(formatCheckList(checkListCli({ repo })), /rc-0123456789abcdef .* does not match its own digest/, what);
  assert.match(formatCheckShow(checkShowCli(id, { repo }).json), /does not match its own digest/, what);
}

// A FIFO under a receipt's name: refused, not read (a read would never end).
fs.rmSync(file);
if (spawnSync("mkfifo", [file]).status === 0) {
  const shown = cw(["check", "show", id], { cwd: repo, timeout: 20000 });
  assert.equal(shown.status, 1, "cw check show ends");
  assert.equal(JSON.parse(shown.stdout).code, "receipt-tampered");
}

console.log("check-cli-bad-store: ok");
