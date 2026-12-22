#!/usr/bin/env node
// readme-trust-claim-smoke — the root README "Can You Trust the Report?" section must
// state the tamper-evidence guarantee HONESTLY. Before this, it overstated the
// guarantee: "Every agent step is recorded, signed ... Change the report later?
// The chain breaks and the signature no longer matches." The ed25519 signature
// only ever covered the agent's reported USAGE, never the CW-rendered report — so
// that sentence was false. The honest claim: usage is signed; the record is
// hash-chained / tamper-evident; the report text itself is NOT signed; CW holds no
// private key. (A later cycle added real result/report coverage, and the section
// went on to say "Your agent signs its findings". That was false for anyone on the
// default settings: no agent flag starts a signing wrapper, so every such bundle is
// `trust: unsigned`, and an edit with the digests made again still verifies. The
// section must say what the default is, and that signing needs a key.)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// test/ -> plugins/cool-workflow -> plugins -> repo root
const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const readme = fs.readFileSync(path.join(repoRoot, "README.md"), "utf8");

const start = readme.indexOf("## Can You Trust the Report?");
assert.ok(start >= 0, "README has a 'Can You Trust the Report?' section");
// Bound the section at the NEXT H2 (robust to the following heading being renamed).
const rest = readme.slice(start + 1);
const nextH2 = rest.indexOf("\n## ");
const section = nextH2 >= 0 ? readme.slice(start, start + 1 + nextH2) : readme.slice(start);
// Markdown wraps prose across lines, so match phrases against a whitespace-flat
// view (the link assertion keeps the raw section).
const flat = section.replace(/\s+/g, " ");

// The overstated claims are gone: the signature never covered the whole report, and
// the report is not claimed exhaustively tamper-proof.
assert.doesNotMatch(flat, /signature no longer matches/i, "must not claim a signature covers the whole report");
assert.doesNotMatch(flat, /Every agent step is recorded, signed/i, "must not claim every step's content is signed");
assert.doesNotMatch(flat, /the report (can ?not|can't) be (tampered|altered|forged|changed)/i, "must not overclaim the report is wholesale tamper-proof");

// The default comes first: nothing is signed until a key is set.
const byDefault = flat.search(/by default nothing is signed/i);
assert.ok(byDefault >= 0, "says that by default nothing is signed");
assert.match(flat, /trust: unsigned/, "names the trust line a default bundle prints");
assert.match(section, /reference\.md#turn-signing-on\)/, "links to how to turn signing on");
assert.doesNotMatch(readme, /only the public key/i, "a default bundle has no public key: do not promise a key check");

// The FORWARD claim, true once a key is set: findings are signed and verified unaltered.
assert.ok(flat.search(/signs its findings/i) > byDefault, "states the agent signs its findings, after the default");
assert.match(flat, /verify-bundle/i, "names the verify-bundle check");
assert.match(flat, /unaltered/i, "claims the signed findings are present unaltered");
assert.match(flat, /no private key/i, "states CW holds no private key");
// And the honest forward-scope caveat is present (not that the report holds nothing else).
assert.match(flat, /not that the report holds nothing else|not that nothing else was added|check the findings .* against the signed results/i, "keeps the honest forward-scope caveat");
// The caveat must close BOTH directions. The forward check proves each *present*
// signed finding is unaltered, but a re-chainer can OMIT a signed finding (the
// dropped converse — see docs/reference.md, "Trust model", and the run-export.ts scope note).
// "every signed finding is in the report" must NOT read as a completeness guarantee,
// so the section must also state the omission limit.
assert.match(flat, /none were left out|left out|re-chainer can (drop|omit|leave)|drop a signed finding/i, "keeps the omission carve-out (a re-chainer can drop a signed finding — not a completeness guarantee)");
assert.match(section, /\[Trust Model\]\(plugins\/cool-workflow\/docs\/reference\.md#trust-model\)/, "links to the Trust Model part of the reference");

// And the linked part exists.
const reference = fs.readFileSync(path.join(repoRoot, "plugins", "cool-workflow", "docs", "reference.md"), "utf8");
assert.match(reference, /^## Trust model$/m, "the reference has the linked Trust model part");
assert.match(reference, /^### Turn signing on$/m, "the reference has the linked how-to");

process.stdout.write("readme-trust-claim-smoke: ok\n");
