#!/usr/bin/env node
// run-export-private-key — a bundle is made to be handed on, so exportRun
// must never seal a private key into it. `--with-trust-key cw-attest.key`
// (the wrong half of the pair) once did: Node reads the public key out of a
// private PEM, so the bundle verified as `signed` and held the signing key.
// It is refused out loud, not turned into its public half without a word: the
// user has to hear that a flag names the private file.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { exportRun, verifyReportBundle } from "../../dist/shell/run-export.js";
import { cw } from "../helpers/cw.mjs";
import { tmpDir } from "../helpers/workspace.mjs";

const pair = crypto.generateKeyPairSync("ed25519");
const pub = pair.publicKey.export({ type: "spki", format: "pem" });
const priv = pair.privateKey.export({ type: "pkcs8", format: "pem" });

const dir = tmpDir("cw-export-key-");
const runDir = path.join(dir, "run");
fs.mkdirSync(runDir);
fs.writeFileSync(path.join(runDir, "report.md"), "# r\n");
const run = { id: "r1", workflow: { id: "w", title: "w" }, createdAt: "2026-01-01T00:00:00.000Z", paths: { runDir } };
const out = path.join(dir, "b.json");
const file = (name, bytes) => {
  const f = path.join(dir, name);
  fs.writeFileSync(f, bytes);
  return f;
};

// The private key as text and as a file, in every form a tool writes, and a
// file that holds both halves. The last four carry no "PRIVATE KEY" line that
// can be read, so the message can only say it is no key.
const refused = {
  text: priv,
  file: file("cw-attest.key", priv),
  "locked with a pass phrase": file("locked.key", pair.privateKey.export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: "x" })),
  "EC (SEC1)": file("ec.key", crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "sec1", format: "pem" })),
  "both halves": file("both.pem", `${pub}${priv}`),
  "both halves, private first": `${priv}${pub}`,
  DER: file("key.der", pair.privateKey.export({ type: "pkcs8", format: "der" })),
  JWK: file("key.jwk", JSON.stringify(pair.privateKey.export({ format: "jwk" }))),
  "UTF-16 text": file("utf16.key", Buffer.from(priv, "utf16le")),
  "the base64 line alone": file("body.key", priv.split("\n")[1]),
};
const said = Object.keys(refused).slice(0, 6);
for (const [form, trustPublicKey] of Object.entries(refused)) {
  assert.throws(
    () => exportRun(run, out, { trustPublicKey }),
    (error) => (said.includes(form) ? /names a PRIVATE key/ : /names no key CW can read/).test(error.message) && !error.message.includes(priv.split("\n")[1]),
    form
  );
  assert.equal(fs.existsSync(out), false, `${form}: no bundle is left behind`);
}

// The public half still goes in, as text or as a file, with a note above it
// too; only the key itself is written, never the text round it.
const noted = `# The PRIVATE KEY for this one stays at home.\n${pub}`;
for (const trustPublicKey of [pub, pub.trim(), pub.replaceAll("\n", "\r\n"), file("cw-attest.pub", pub), file("noted.pub", noted)]) {
  assert.equal(exportRun(run, out, { trustPublicKey }).trustKeyEmbedded, true);
  assert.equal(JSON.parse(fs.readFileSync(out, "utf8")).trust.publicKeyPem, pub);
}

// A refusal leaves a good bundle of the same name as it was.
const before = fs.readFileSync(out, "utf8");
assert.throws(() => exportRun(run, out, { trustPublicKey: priv }));
assert.equal(fs.readFileSync(out, "utf8"), before);

// A bundle an older cw sealed with the private key in it: whoever got it can
// sign anything, so it does not verify, not even with the right --pubkey.
const old = JSON.parse(before);
old.trust.publicKeyPem = priv;
const leaked = file("leaked.json", JSON.stringify(old));
for (const options of [{}, { pubkey: pub }]) {
  const r = verifyReportBundle(leaked, options);
  assert.equal(r.ok, false);
  assert.deepEqual(r.failedChecks, [{ name: "trust-key", code: "trust-key-private" }]);
  assert.equal(JSON.stringify(r).includes(priv.split("\n")[1]), false, "the key is not repeated");
}
assert.deepEqual(verifyReportBundle(out, { pubkey: priv }).failedChecks, [{ name: "trust-key", code: "trust-key-private" }]);

// The look for a private key is one pass over the text, whoever made it: with
// an unbounded label, many "BEGIN " with no "PRIVATE KEY" took 3 s at 120 KB
// and hours at this size. A child process, so that a hang can be ended.
old.trust.publicKeyPem = "BEGIN ".repeat(300000);
const long = file("long.json", JSON.stringify(old));
const r = cw(["report", "verify-bundle", long, "--json"], { cwd: dir, timeout: 20_000 });
assert.equal(r.status, 1, "a long key does not hang the check");
assert.deepEqual(JSON.parse(r.stdout).failedChecks, [{ name: "trust-key", code: "trust-key-unreadable" }]);

process.stdout.write("run-export-private-key.test: ok\n");
