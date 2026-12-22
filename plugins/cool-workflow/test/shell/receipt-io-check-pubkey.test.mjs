#!/usr/bin/env node
// receipt-io-check-pubkey — CW_CHECK_PUBKEY set to something that is not a
// key (a mistyped path) still means "signed receipts only". Before, it read as
// no key at all, so an unsigned receipt passed. docs/reference.md: with
// CW_CHECK_PUBKEY set, an unsigned or wrongly signed receipt is refused.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { judgeReceipt, sealReceipt, signReceipt } from "../../dist/core/trust/receipt.js";
import { checkPublicKey } from "../../dist/shell/receipt-io.js";
import { tmpDir } from "../helpers/workspace.mjs";

const key = crypto.generateKeyPairSync("ed25519");
const pub = path.join(tmpDir("cw-check-pubkey-"), "check.pub");
fs.writeFileSync(pub, key.publicKey.export({ type: "spki", format: "pem" }));

const code = { gitHead: "a".repeat(40), treeDigest: "sha256:0" };
const stream = { sha256: "sha256:0", bytes: 0, tail: "" };
const plain = sealReceipt({ kind: "check-receipt", schemaVersion: 1, argv: ["npm", "test"], cwd: "/repo", ...code, dirty: false, exitCode: 0, signal: null, startedAt: "a", endedAt: "b", stdout: stream, stderr: stream, cwVersion: "0" });
const signed = signReceipt(plain, key.privateKey.export({ type: "pkcs8", format: "pem" }).toString());
const judge = (receipt, value) => judgeReceipt(receipt.id, receipt, code, checkPublicKey({ CW_CHECK_PUBKEY: value })).code;

for (const unset of [undefined, "", " "]) assert.equal(judge(plain, unset), undefined, "no key set: an unsigned receipt is fine");
assert.equal(judge(signed, pub), undefined, "the right key and a signed receipt");
assert.equal(judge(plain, pub), "receipt-unsigned");
assert.equal(judge(plain, `${pub}.no-such`), "receipt-unsigned", "a key that cannot be read must not turn the check off");
for (const text of ["", " \n", "not a key"]) {
  fs.writeFileSync(`${pub}.bad`, text);
  for (const receipt of [plain, signed]) assert.equal(judge(receipt, `${pub}.bad`), "receipt-unsigned", `a key file that holds ${JSON.stringify(text)} must not turn the check off`);
}
fs.writeFileSync(`${pub}.spaced`, `\n ${fs.readFileSync(pub, "utf8")}`);
assert.equal(judge(signed, `${pub}.spaced`), undefined, "white space before the key is no fault");
assert.equal(judge(plain, `${pub}.spaced`), "receipt-unsigned");
assert.equal(judge(signed, `${pub}.no-such`), "receipt-unsigned", "nothing can be checked against a key that is not there");

console.log("receipt-io-check-pubkey: ok");
