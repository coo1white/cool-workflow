#!/usr/bin/env node
// signing-howto-smoke — the "Turn signing on" how-to in docs/reference.md must
// work as written. This runs its own bash blocks, in order, with a stub `claude`
// on PATH and `cw` as a symlink (the shape an npm install leaves), and holds what
// the text around them says: a run by the defaults is `unsigned`, a run by the
// how-to is `signed`, and a finding changed in the bundle (every digest made
// again) passes unsigned and fails signed.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { tmpDir, tmpWorkspace } from "./helpers/workspace.mjs";

const pluginRoot = path.resolve(import.meta.dirname, "..");
const reference = fs.readFileSync(path.join(pluginRoot, "docs", "reference.md"), "utf8");
const howto = reference.split("### Turn signing on\n")[1].split("\n### ")[0];
const blocks = [...howto.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
assert.equal(blocks.length, 3, "the how-to has its three blocks: make a key, run, verify");

const home = tmpDir("cw-signing-home-");
const bin = path.join(home, "bin");
fs.mkdirSync(bin);
fs.symlinkSync(process.execPath, path.join(bin, "node"));
fs.symlinkSync(path.join(pluginRoot, "scripts", "cw.js"), path.join(bin, "cw"));
const fence = "```";
const result = `# R\n\nSeverity HIGH.\n\n${fence}cw:result\n${JSON.stringify({ summary: "s", findings: [], evidence: ["README.md:1"] })}\n${fence}\n`;
fs.writeFileSync(
  path.join(bin, "claude"),
  `#!/usr/bin/env node\nprocess.stdin.resume().on("end", () => console.log(${JSON.stringify(JSON.stringify({ type: "result", result, usage: { input_tokens: 1, output_tokens: 1 } }))}));\n`,
  { mode: 0o755 }
);

const work = tmpWorkspace("cw-signing-repo-");
const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: home, CW_NO_AUTO_AGENT: "1", CW_NO_OPEN: "1" };
const sh = (script) => spawnSync("/bin/bash", ["-c", script], { cwd: work, env, encoding: "utf8", timeout: 120000 });
const must = (script) => {
  const r = sh(script);
  assert.equal(r.status, 0, `${script}\n${r.stdout}${r.stderr}`);
  return r.stdout;
};
// One run is on disk at a time here.
const onlyRun = () => fs.readdirSync(path.join(work, ".cw", "runs")).find((n) => fs.existsSync(path.join(work, ".cw", "runs", n, "state.json")));

/** Change the finding in the report and in every result, and make each digest again. */
function edit(bundleFile, outFile) {
  const digest = (v) => crypto.createHash("sha256").update(v).digest("hex");
  const bundle = JSON.parse(fs.readFileSync(bundleFile, "utf8"));
  let changed = 0;
  for (const f of bundle.files) {
    if (f.role !== "report" && f.role !== "result") continue;
    const bytes = Buffer.from(Buffer.from(f.contentBase64, "base64").toString("utf8").replaceAll("Severity HIGH", "Severity LOW"));
    if (digest(bytes) !== f.sha256) changed += 1;
    Object.assign(f, { contentBase64: bytes.toString("base64"), sha256: digest(bytes), sizeBytes: bytes.length });
  }
  assert.ok(changed > 1, "the edit changed the report and a result");
  const rows = bundle.files.map(({ relativePath, role, sha256, sizeBytes }) => ({ relativePath, role, sha256, sizeBytes }));
  bundle.integrity.manifestSha256 = digest(JSON.stringify(rows));
  fs.writeFileSync(outFile, JSON.stringify(bundle));
}

// The defaults: a vendor flag and no key.
must("git init -q");
must('cw -q "q" -claude');
const plain = onlyRun();
must(`cw report bundle ${plain}`);
assert.match(must(`cw report verify-bundle ${plain}.cwrun.json`), /trust: unsigned/, "the default is unsigned");
edit(path.join(work, `${plain}.cwrun.json`), path.join(work, "plain-edited.json"));
assert.match(must("cw report verify-bundle plain-edited.json"), /bundle verifies/, "an edited unsigned bundle still verifies: the docs say so");
fs.rmSync(path.join(work, ".cw"), { recursive: true });

// The how-to, as written.
const exports = `${blocks[0]}${blocks[1]}`;
const hops = must(exports).trim().split("\n").at(-1).match(/attestation: (\d+)\/(\d+) attested$/);
assert.ok(hops && Number(hops[1]) > 0 && hops[1] === hops[2], "every hop is attested");
assert.equal(fs.statSync(path.join(home, ".cw-keys", "cw-attest.key")).mode & 0o077, 0, "the private key is the owner's only");
const signed = onlyRun();
fs.copyFileSync(path.join(home, ".cw-keys", "cw-attest.pub"), path.join(work, "cw-attest.pub"));
const setPub = blocks[1].split("\n").find((l) => l.startsWith("export CW_AGENT_ATTEST_PUBKEY="));
assert.match(must(`${setPub}\n${blocks[2].replaceAll("<run-id>", signed)}`), new RegExp(`trust: signed — ${hops[2]}/${hops[2]} `), "the how-to makes a signed bundle, every hop counted");
assert.ok(!fs.readFileSync(path.join(work, `${signed}.cwrun.json`), "utf8").includes("PRIVATE KEY"));

// What the text says of a second run of the first block.
const keyFile = path.join(home, ".cw-keys", "cw-attest.key");
const key = fs.readFileSync(keyFile, "utf8");
assert.match(howto, /second\s+run into the same folder is refused, exit 1/);
assert.equal(sh(blocks[0]).status, 1, "a second run into the same folder is refused");
assert.equal(fs.readFileSync(keyFile, "utf8"), key, "and the key is kept");

edit(path.join(work, `${signed}.cwrun.json`), path.join(work, "signed-edited.json"));
const caught = sh("cw report verify-bundle signed-edited.json --require-signatures --pubkey cw-attest.pub");
assert.equal(caught.status, 1, "an edited signed bundle fails");
assert.match(caught.stdout, /result-digest-mismatch/);

process.stdout.write("signing-howto-smoke: ok\n");
