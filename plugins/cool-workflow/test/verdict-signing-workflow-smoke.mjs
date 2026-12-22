#!/usr/bin/env node
// verdict-signing-workflow-smoke — takes the ACTUAL `run:` text for the
// verdict-verification steps out of .github/workflows/release.yml and
// npm-publish.yml (byte-for-byte, not a hand copy — so this can never drift
// from the real files) and executes it against throwaway git fixtures. The
// verdict loop itself now lives in ONE shared script,
// scripts/verify-release-verdict.mjs, which both workflows call with a
// one-line `run:` — release.yml's whole step is that one line;
// npm-publish.yml keeps its own tag-identity bash (refs/tags existence +
// TAG_SHA == HEAD_SHA) in front of the same one-line call. This test is the
// ONLY automated coverage of that pipeline: it is otherwise only exercised
// by a real tag push / dispatch in CI, so a future edit that breaks the
// candidate loop, swaps the verdict/sig argument order, or weakens the
// PUBKEY source would pass every other test and only be caught the next
// time an actual release runs the real workflow.
//
// Both workflow files avoid `${{ }}` GitHub Actions interpolation INSIDE the
// run: text itself (values are threaded through env: instead) — so the
// extracted text is plain, executable bash with no templating left to
// resolve. TAG_REF (the one remaining external input, for npm-publish.yml)
// is supplied as a real shell env var here, exactly as GitHub Actions'
// `env:` mapping would.
//
// Portable: node + git + bash only, isolated tmpdirs.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { tmpDir } from "./helpers/workspace.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const pluginRoot = path.resolve(import.meta.dirname, "..");
const GATE_YML = path.join(repoRoot, ".github", "workflows", "release.yml");
const PUBLISH_YML = path.join(repoRoot, ".github", "workflows", "npm-publish.yml");
const VERIFY_SCRIPT = path.join(pluginRoot, "scripts", "verify-verdict-signature.mjs");
const BUMP_REPRO_SCRIPT = path.join(pluginRoot, "scripts", "verify-bump-reproduction.mjs");
const FAKE_DATE_SCRIPT = path.join(pluginRoot, "scripts", "fake-date-for-reproduction.mjs");
const RELEASE_VERDICT_SCRIPT = path.join(pluginRoot, "scripts", "verify-release-verdict.mjs");
for (const f of [GATE_YML, PUBLISH_YML, VERIFY_SCRIPT, BUMP_REPRO_SCRIPT, FAKE_DATE_SCRIPT, RELEASE_VERDICT_SCRIPT])
  assert.ok(fs.existsSync(f), `${f} must exist`);

/** Extracts the `run: |` block scalar body for the step whose `name:` line
 *  contains `stepName`, dedented to plain shell text. Reads the REAL file
 *  fresh every call — there is no hand-copied string anywhere in this file
 *  to drift from the workflow source. */
function extractRunBlock(yamlPath, stepName) {
  const lines = fs.readFileSync(yamlPath, "utf8").split(/\r?\n/);
  const nameIdx = lines.findIndex((l) => l.includes(`name: ${stepName}`));
  assert.ok(nameIdx >= 0, `step "${stepName}" not found in ${yamlPath}`);
  let runIdx = -1;
  let runIndent = -1;
  for (let i = nameIdx + 1; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)run:\s*\|\s*$/);
    if (m) {
      runIdx = i;
      runIndent = m[1].length;
      break;
    }
    // A sibling step starting before we find `run: |` means this step has no
    // block-scalar run (shouldn't happen for the steps this test targets).
    assert.ok(!/^\s*-\s+name:/.test(lines[i]) || i === nameIdx, `no "run: |" found for step "${stepName}" before the next step`);
  }
  assert.ok(runIdx >= 0, `"run: |" not found after step "${stepName}"`);
  const body = [];
  for (let i = runIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() !== "" && line.match(/^(\s*)/)[1].length <= runIndent) break;
    body.push(line);
  }
  const firstContentLine = body.find((l) => l.trim() !== "");
  assert.ok(firstContentLine, `"run: |" block for step "${stepName}" is empty`);
  const dedent = firstContentLine.match(/^(\s*)/)[1].length;
  return body.map((l) => (l.length >= dedent ? l.slice(dedent) : l)).join("\n");
}

/** Extracts a SINGLE-LINE `run: <command>` for the step whose `name:` line
 *  contains `stepName` — release.yml's verdict step is one line now.
 *  Same no-hand-copy rule as extractRunBlock. */
function extractRunLine(yamlPath, stepName) {
  const lines = fs.readFileSync(yamlPath, "utf8").split(/\r?\n/);
  const nameIdx = lines.findIndex((l) => l.includes(`name: ${stepName}`));
  assert.ok(nameIdx >= 0, `step "${stepName}" not found in ${yamlPath}`);
  for (let i = nameIdx + 1; i < lines.length; i++) {
    const m = lines[i].match(/^\s*run:\s*(\S.*)$/);
    if (m) return m[1];
    assert.ok(!/^\s*-\s+name:/.test(lines[i]), `no single-line "run:" found for step "${stepName}" before the next step`);
  }
  assert.fail(`no single-line "run:" found for step "${stepName}" in ${yamlPath}`);
}

const gateScript = extractRunLine(GATE_YML, "Verify reviewer verdict was committed");
const publishScript = extractRunBlock(PUBLISH_YML, "Verify the dispatched ref is a real, gated release tag");
// The step that copies the verifier out of origin/main into $RUNNER_TEMP —
// one per workflow, run (byte-for-byte as extracted) before each verify step.
const VERIFIER_STEP = "Take the release verifier from origin/main, not from the tag";
const gateFetchScript = extractRunBlock(GATE_YML, VERIFIER_STEP);
const publishFetchScript = extractRunBlock(PUBLISH_YML, VERIFIER_STEP);

// The verifier must NEVER run from the checked-out tree: in CI that tree IS
// the tag under judgment, so a tag whose own verify-release-verdict.mjs is
// `process.exit(0)` would pass. It must run from the $RUNNER_TEMP copy taken
// out of origin/main by the step above (fails on the old workflows, which ran
// `node scripts/verify-release-verdict.mjs` / `node plugins/cool-workflow/scripts/...`).
for (const [label, script, fetchScript, yml] of [
  ["release.yml", gateScript, gateFetchScript, GATE_YML],
  ["npm-publish.yml", publishScript, publishFetchScript, PUBLISH_YML]
]) {
  assert.match(script, /node "\$RUNNER_TEMP\/cw-release-verifier\/verify-release-verdict\.mjs"/,
    `${label} must run the verifier copied out of origin/main into $RUNNER_TEMP`);
  assert.doesNotMatch(script, /node\s+(\S*\/)?scripts\/verify-release-verdict\.mjs/,
    `${label} must not run the tag's own scripts/verify-release-verdict.mjs`);
  assert.match(fetchScript, /git fetch [^\n]*origin \+refs\/heads\/main:refs\/remotes\/origin\/main/,
    `${label} must fetch origin/main in the verifying job`);
  for (const f of ["verify-release-verdict.mjs", "verify-verdict-signature.mjs", "verify-bump-reproduction.mjs", "fake-date-for-reproduction.mjs"])
    assert.ok(fetchScript.includes(f), `${label} must copy ${f} out of origin/main`);
  assert.match(fetchScript, /git show "origin\/main:plugins\/cool-workflow\/scripts\/\$f"/,
    `${label} must read the verifier files from origin/main`);
  // The copy step must come before the verify step in the same job.
  const text = fs.readFileSync(yml, "utf8");
  assert.ok(text.indexOf(`name: ${VERIFIER_STEP}`) < text.indexOf(script.split("\n").find((l) => l.includes("verify-release-verdict.mjs")).trim()),
    `${label} must copy the verifier before it runs it`);
}

// Sanity: both extracted texts must actually delegate to the shared verdict
// script — proves the extraction landed on real content, not an empty/wrong
// block due to a future rename of the step, and pins the delegation itself
// (the whole point of the one-script design).
for (const [label, script] of [["release.yml", gateScript], ["npm-publish.yml", publishScript]]) {
  assert.match(script, /verify-release-verdict\.mjs/, `${label}'s extracted run text must call verify-release-verdict.mjs`);
}
// npm-publish.yml's own tag-identity bash must still be there in front of the
// delegated call (it is this file's unique logic, not part of the shared loop).
assert.match(publishScript, /refs\/tags\//, "npm-publish.yml must still verify the ref is a real tag");
assert.match(publishScript, /TAG_SHA/, "npm-publish.yml must still compare TAG_SHA to HEAD_SHA");

// BUG-2 regression (text-only check, not a full YAML parse): the "Verify the
// dispatched ref is a real, gated release tag" step in npm-publish.yml must
// run on EVERY trigger. If it still had `if: github.event_name ==
// 'workflow_dispatch'`, this whole check would be SKIPPED on the normal
// workflow_run path (the one that fires after every real tag push) — the
// job would then trust nothing but release.yml's reported conclusion,
// which for a tag push runs from the pushed tag's OWN, attacker-controlled
// tree.
{
  const rawLines = fs.readFileSync(PUBLISH_YML, "utf8").split(/\r?\n/);
  const nameIdx = rawLines.findIndex((l) => l.includes("name: Verify the dispatched ref is a real, gated release tag"));
  assert.ok(nameIdx >= 0, "step not found for the BUG-2 text check");
  let nextStepIdx = rawLines.length;
  for (let i = nameIdx + 1; i < rawLines.length; i++) {
    if (/^\s*-\s+(name|uses):/.test(rawLines[i])) {
      nextStepIdx = i;
      break;
    }
  }
  const stepBlock = rawLines.slice(nameIdx, nextStepIdx).join("\n");
  assert.ok(
    !/if:\s*github\.event_name\s*==\s*'workflow_dispatch'/.test(stepBlock),
    "the verdict-verification step must not be gated behind a workflow_dispatch-only `if:` any more (BUG 2)"
  );
}

function git(args, cwd) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const PRIV_PEM = privateKey.export({ type: "pkcs8", format: "pem" });
const PUB_PEM = publicKey.export({ type: "spki", format: "pem" }).toString();

function sign(verdictPath) {
  const message = fs.readFileSync(verdictPath);
  return crypto.sign(null, message, crypto.createPrivateKey(PRIV_PEM)).toString("base64");
}

/** Builds a throwaway repo shaped exactly like a real cut(): a "reviewed"
 *  content commit R, then a child commit R2 that adds the verdict (+ sig +
 *  pubkey, when requested) and is tagged — mirroring release-flow.mjs's
 *  cut() (verdict commit is the reviewed sha's CHILD; the tag lands on the
 *  child). Returns { dir, R, R2 } (R2 == HEAD == the tag's commit). */
function buildFixture({ committedPubkey = false, sigFor, tamperAfterSigning = false, forgedHeadVerdict = false, breakParentInstall = false } = {}) {
  const dir = tmpDir("cw-wf-sig-");
  git(["init", "-q", "-b", "main"], dir);
  git(["config", "user.email", "t@t"], dir);
  git(["config", "user.name", "t"], dir);
  git(["config", "commit.gpgsign", "false"], dir);
  const scriptsDir = path.join(dir, "plugins", "cool-workflow", "scripts");
  fs.mkdirSync(scriptsDir, { recursive: true });
  fs.copyFileSync(VERIFY_SCRIPT, path.join(scriptsDir, "verify-verdict-signature.mjs"));
  fs.copyFileSync(BUMP_REPRO_SCRIPT, path.join(scriptsDir, "verify-bump-reproduction.mjs"));
  fs.copyFileSync(FAKE_DATE_SCRIPT, path.join(scriptsDir, "fake-date-for-reproduction.mjs"));
  // The shared verdict script finds its helper scripts via its OWN directory
  // (__dirname), so the fixture gets its own copy — the poison tests below
  // count on the fixture's verify-bump-reproduction.mjs being the one used.
  fs.copyFileSync(RELEASE_VERDICT_SCRIPT, path.join(scriptsDir, "verify-release-verdict.mjs"));
  fs.writeFileSync(path.join(dir, "README.md"), "x\n");
  // verify-bump-reproduction.mjs runs `bun install` + `npm run bump:version`
  // for real — this fixture is a MINIMAL real
  // bun project (stub scripts that no-op) so that orchestration is genuinely
  // exercised (worktree creation, bun invocation, tree-hash comparison)
  // without needing the real repo's full canonical-apps/manifest/apps
  // structure. bump-version.mjs's own correctness is verified separately,
  // directly against real repo history (see the header comment above).
  const pkg = { name: "fixture", version: "1.0.0", scripts: { "bump:version": "node -e \"process.exit(process.env.GITHUB_TOKEN === 'stub-token' ? 1 : 0)\"" } };
  // breakParentInstall: an unresolvable dependency baked into R (the approved
  // parent, checked out fresh into the scratch worktree) so `bun install`
  // itself fails during REPRODUCTION — standing in for a transient registry
  // hiccup, to prove that fails closed rather than being silently treated as
  // "reproduction succeeded".
  if (breakParentInstall) pkg.dependencies = { "this-package-definitely-does-not-exist-cw-smoke": "1.0.0" };
  fs.writeFileSync(path.join(dir, "plugins", "cool-workflow", "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  if (breakParentInstall) {
    // bun cannot resolve a lock entry for a dependency that does not exist,
    // so write one by hand, in sync with package.json above — `bun install
    // --frozen-lockfile` then accepts the lock shape and fails for real, at
    // the actual tarball fetch (a 404), the same shape as a genuine registry
    // problem. bun.lock is JSONC (trailing commas allowed elsewhere), but a
    // plain JSON.stringify shape parses fine too — no comma required.
    const depName = Object.keys(pkg.dependencies)[0];
    const lock = {
      lockfileVersion: 2,
      configVersion: 1,
      workspaces: { "": { name: pkg.name, dependencies: pkg.dependencies } },
      packages: { [depName]: [`${depName}@1.0.0`, "", {}, `sha512-${"a".repeat(86)}==`] }
    };
    fs.writeFileSync(path.join(dir, "plugins", "cool-workflow", "bun.lock"), `${JSON.stringify(lock, null, 2)}\n`);
  }
  // Else: no lock is written. `bun install --frozen-lockfile` does not error
  // on a missing lockfile the way `npm ci` did (it just writes one) — this
  // zero-dependency fixture reproduces cleanly either way.
  fs.mkdirSync(path.join(dir, ".cw-release"), { recursive: true });
  // The pubkey is committed ONCE, well before any given release (AGENTS.md's
  // documented "Verdict Signing" setup step) — by the time a real release happens it already
  // sits in the approved commit's ANCESTRY, not newly added alongside that
  // release's own verdict. Commit it here, as part of R, matching that: a
  // scratch worktree checked out AT R (verify-bump-reproduction.mjs's
  // reproduction) then already carries it, with no special-casing needed.
  if (committedPubkey) fs.writeFileSync(path.join(dir, ".cw-release", "verdict-signing.pub"), PUB_PEM);
  git(["add", "-A"], dir);
  git(["commit", "-q", "-m", "reviewed content"], dir);
  const R = git(["rev-parse", "HEAD"], dir);

  const verdictPath = path.join(dir, ".cw-release", `review-${R}.verdict`);
  fs.writeFileSync(verdictPath, `APPROVED ${R}\ncap.\n`);
  if (sigFor === "real") fs.writeFileSync(`${verdictPath}.sig`, `${sign(verdictPath)}\n`);
  if (tamperAfterSigning) fs.writeFileSync(verdictPath, `APPROVED ${R}\nTAMPERED.\n`);
  git(["add", "-A"], dir);
  git(["commit", "-q", "-m", "chore(release): record APPROVED reviewer verdict"], dir);
  const R2 = git(["rev-parse", "HEAD"], dir);
  const HEAD = R2;
  git(["tag", "-a", "v9.9.9", "-m", "v9.9.9"], dir);
  // The fixed bash now reads the pubkey from `origin/main`, not the checked-out
  // tree (the checked-out tree IS the tag under judgment, so it must not be
  // trusted to supply its own pubkey). This fixture has no real remote, so
  // plant a remote-tracking ref by hand at R2 -- exactly where a real repo's
  // origin/main sits right after a normal cut() (bump commit pushed to main,
  // tag placed on that same tip). `git show origin/main:<path>` resolves this
  // ref with no `git remote add` needed (proven with a standalone check).
  // Any later attack commit (replayVerdictOntoBackdoor, forgedHeadVerdict,
  // etc.) is added AFTER this line and must NOT move origin/main -- that is
  // the entire point of the fix: the ref the attacker's own tag commit cannot
  // rewrite.
  git(["update-ref", "refs/remotes/origin/main", R2], dir);
  // The verifier-copy step really fetches origin/main, so give the fixture a
  // real origin: a bare clone taken NOW (main == R2). Later attack commits in
  // the fixture never reach it, just as a tag push never moves main.
  const originDir = `${dir}-origin.git`;
  git(["clone", "-q", "--bare", dir, originDir], dir);
  git(["remote", "add", "origin", originDir], dir);

  if (forgedHeadVerdict) {
    // A forged verdict "approving" HEAD (R2) itself, with a bogus signature —
    // planted to prove the loop's `continue` really reaches the R (HEAD~1)
    // candidate rather than short-circuiting on the first hit. This can only
    // be a real commit's own committed content for a PARENT commit (a
    // self-naming verdict inside its own commit is cryptographically
    // infeasible: the commit's sha is a hash of a tree that would have to
    // already contain that same sha). The check itself is a plain filesystem
    // read (`[ -f ... ]`/grep), not `git show`, so planting it directly in
    // the working tree — uncommitted, on top of the already-tagged HEAD —
    // reproduces exactly what an attacker able to write to the checkout
    // (or a forged/untagged ref pointing at doctored working-tree state)
    // could do, without disturbing which commit HEAD/HEAD~1 actually are.
    const forgedPath = path.join(dir, ".cw-release", `review-${R2}.verdict`);
    fs.writeFileSync(forgedPath, `APPROVED ${R2}\nforged cap.\n`);
    fs.writeFileSync(`${forgedPath}.sig`, `${Buffer.from("not a real signature").toString("base64")}\n`);
  }
  return { dir, R, R2, HEAD };
}

/** Simulates the ACTUAL ATTACK verify-bump-reproduction.mjs exists to close:
 *  copy the already-committed, validly-signed verdict(+sig) for approved
 *  parent R (public git objects — no secret needed) onto a brand-new commit
 *  that is a direct child of R and ALSO smuggles in an arbitrary file. A
 *  plain signature check alone verifies this (it IS a real signature, just
 *  replayed) — only the tree-reproduction check can catch it. Leaves this
 *  new commit checked out (detached HEAD) and tagged "v-attack", separate
 *  from the fixture's own legitimate "v9.9.9" tag on R2. */
function replayVerdictOntoBackdoor(dir, R) {
  const verdictPath = path.join(dir, ".cw-release", `review-${R}.verdict`);
  const sigPath = `${verdictPath}.sig`;
  const verdictBytes = fs.readFileSync(verdictPath);
  const sigBytes = fs.existsSync(sigPath) ? fs.readFileSync(sigPath) : undefined;
  git(["checkout", "-q", "--detach", R], dir);
  fs.writeFileSync(verdictPath, verdictBytes);
  if (sigBytes) fs.writeFileSync(sigPath, sigBytes);
  fs.writeFileSync(path.join(dir, "backdoor.js"), "// malicious payload, never reviewed\n");
  git(["add", "-A"], dir);
  git(["commit", "-q", "-m", "chore: bump version to 9.9.9 (attacker replay)"], dir);
  const attackSha = git(["rev-parse", "HEAD"], dir);
  git(["tag", "-a", "v-attack", "-m", "attack"], dir);
  return attackSha;
}

/** Replaces the fixture's OWN copy of verify-bump-reproduction.mjs with a
 *  stub that writes a marker file and exits 1 before doing anything real.
 *  Used to EMPIRICALLY prove the reproduction check is never invoked in a
 *  given scenario (not just by reading the calling bash's structure): if the
 *  overall check still passes AND the marker is absent, the stub was never
 *  called. */
const POISONED = new Map();
function poisonBumpReproScript(dir) {
  const scriptPath = path.join(dir, "plugins", "cool-workflow", "scripts", "verify-bump-reproduction.mjs");
  const markerPath = path.join(dir, "bump-repro-invoked.marker");
  const stub = `#!/usr/bin/env node\nrequire("node:fs").writeFileSync(${JSON.stringify(markerPath)}, "");\nprocess.exit(1);\n`;
  fs.writeFileSync(scriptPath, stub);
  // CI runs the copy taken out of origin/main, not the tree's — so the stub
  // is also put over that copy (see runWorkflow) once it is made.
  POISONED.set(fs.realpathSync(dir), stub);
  return markerPath;
}

/** Plants a validly-signed verdict directly in the working tree, UNCOMMITTED,
 *  naming it after HEAD's OWN sha — the "verdict matched at the literal tag
 *  commit, not its parent" shape. A commit cannot genuinely contain a file
 *  naming its own sha (the sha is a hash of a tree that would have to already
 *  contain that name), so this mirrors real self-review/local-check usage
 *  (release-flow.mjs's own --check path validates a verdict for the CURRENT,
 *  not-yet-tagged HEAD) rather than a replay: the check reads the working
 *  tree directly (`[ -f ... ]`/grep), not `git show`. */
function plantVerdictAtLiteralHead(dir, head) {
  const verdictPath = path.join(dir, ".cw-release", `review-${head}.verdict`);
  fs.writeFileSync(verdictPath, `APPROVED ${head}\ncap.\n`);
  fs.writeFileSync(`${verdictPath}.sig`, `${sign(verdictPath)}\n`);
}

function runScript(script, cwd, env) {
  const scriptPath = path.join(cwd, "__run.sh");
  fs.writeFileSync(scriptPath, script);
  // -eo pipefail matches GitHub Actions' actual default `bash` shell for
  // run: steps, so a compound-command exemption (e.g. `if node ...; then`)
  // behaves identically here to how it behaves in real CI.
  const r = spawnSync("bash", ["-eo", "pipefail", scriptPath], { cwd, encoding: "utf8", env: { ...process.env, ...env } });
  fs.rmSync(scriptPath, { force: true });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
}

/** Runs a workflow's verifier-copy step and then its verify step, as one job
 *  would: same cwd, a fresh RUNNER_TEMP. A failing copy step stops the job
 *  (the verify step never runs), as in GitHub Actions. */
function runWorkflow(fetchScript, verifyScript, cwd, env = {}) {
  const runnerTemp = tmpDir("cw-wf-runner-temp-");
  const jobEnv = { RUNNER_TEMP: runnerTemp, ...env };
  const f = runScript(fetchScript, cwd, jobEnv);
  if (f.code !== 0) return { ...f, fetchFailed: true };
  const repo = fs.realpathSync(git(["rev-parse", "--show-toplevel"], cwd));
  if (POISONED.has(repo))
    fs.writeFileSync(path.join(runnerTemp, "cw-release-verifier", "verify-bump-reproduction.mjs"), POISONED.get(repo));
  const r = runScript(verifyScript, cwd, jobEnv);
  return { code: r.code, out: f.out + r.out, err: f.err + r.err };
}
function runGate(dir, env) {
  return runWorkflow(gateFetchScript, gateScript, dir, env);
}

// ============================================================================
// release.yml — runs from the repo root (no working-directory override)
// ============================================================================

// (a) no pubkey committed -> grep-only fallback, unchanged legacy behavior
{
  const { dir } = buildFixture({ committedPubkey: false });
  const r = runGate(dir);
  assert.equal(r.code, 0, `(a) no pubkey should pass grep-only:\n${r.err}`);
  assert.match(r.out, /no verdict-signing\.pub committed yet/, "(a) should report the no-pubkey fallback");
}

// (b) pubkey committed + valid signature -> passes, signature verified
{
  const { dir } = buildFixture({ committedPubkey: true, sigFor: "real" });
  // The job's token must not reach the reproduced bump (the fixture's bump
  // fails when it sees this one).
  const r = runGate(dir, { GITHUB_TOKEN: "stub-token" });
  assert.equal(r.code, 0, `(b) valid signature should pass:\n${r.err}`);
  assert.match(r.out, /signature verified/, "(b) should report signature verified");
}

// (c) pubkey committed, verdict present, NO .sig -> fails closed
{
  const { dir } = buildFixture({ committedPubkey: true, sigFor: undefined });
  const r = runGate(dir);
  assert.notEqual(r.code, 0, "(c) missing .sig must fail closed once a pubkey is committed");
}

// (d) pubkey committed + verdict tampered after signing -> stale signature, fails closed
{
  const { dir } = buildFixture({ committedPubkey: true, sigFor: "real", tamperAfterSigning: true });
  const r = runGate(dir);
  assert.notEqual(r.code, 0, "(d) a verdict edited after signing must fail closed (stale signature)");
}

// (e) loop continuation: a forged, invalidly-signed verdict AT LITERAL HEAD
// must not short-circuit the loop -- it must fall through (`continue`) to the
// genuine valid verdict at HEAD~1 and still pass.
{
  const { dir } = buildFixture({ committedPubkey: true, sigFor: "real", forgedHeadVerdict: true });
  const r = runGate(dir);
  assert.equal(r.code, 0, `(e) loop must continue past a forged HEAD candidate to the valid HEAD~1 one:\n${r.err}\n${r.out}`);
  assert.match(r.out, /has no valid signature — trying the other candidate/, "(e) should report trying the next candidate");
  assert.match(r.out, /signature verified/, "(e) should ultimately verify the real HEAD~1 verdict");
}

// (f) THE ACTUAL ATTACK verify-bump-reproduction.mjs exists to close: replay
// an already-committed, validly-signed verdict onto an unrelated new commit
// that also smuggles in an arbitrary file. The signature alone verifies (it
// is a REAL signature, just replayed) — only the tree-reproduction check
// catches this.
{
  const { dir, R } = buildFixture({ committedPubkey: true, sigFor: "real" });
  replayVerdictOntoBackdoor(dir, R);
  const r = runGate(dir);
  assert.notEqual(r.code, 0, `(f) a replayed verdict on a backdoored commit must be rejected:\n${r.out}`);
  assert.match(r.out, /does not reproduce as its deterministic bump/, "(f) should explain the tree mismatch");
}

// (g) EMPIRICAL proof (not just code-reading) that a verdict matched at the
// LITERAL tag commit (C == SHA) never invokes bump-reproduction at all: it
// should not be needed there (the reviewer approved that exact commit, no
// parent/child gap to bridge), and the reproduction step is comparatively
// expensive (worktree + bun install).
{
  const { dir, HEAD } = buildFixture({ committedPubkey: true, sigFor: "real" });
  const marker = poisonBumpReproScript(dir);
  plantVerdictAtLiteralHead(dir, HEAD);
  const r = runGate(dir);
  assert.equal(r.code, 0, `(g) a verdict for the literal tag commit must pass without needing reproduction:\n${r.err}\n${r.out}`);
  assert.ok(!fs.existsSync(marker), "(g) verify-bump-reproduction.mjs must never be invoked when C == SHA");
}

// (h) EMPIRICAL proof that bump-reproduction is never invoked when no pubkey
// is committed (the grep-only fallback never needs it either).
{
  const { dir } = buildFixture({ committedPubkey: false });
  const marker = poisonBumpReproScript(dir);
  const r = runGate(dir);
  assert.equal(r.code, 0, `(h) no-pubkey fallback must pass without needing reproduction:\n${r.err}\n${r.out}`);
  assert.ok(!fs.existsSync(marker), "(h) verify-bump-reproduction.mjs must never be invoked when no pubkey is committed");
}

// (i) bun install failing (e.g. an unresolvable dependency, standing in for
// any transient registry/infra issue) during REPRODUCTION (i.e. baked into
// the APPROVED PARENT R, which is what the scratch worktree actually checks
// out and installs from) must fail CLOSED — an infrastructure hiccup must
// never be silently treated as "reproduction succeeded".
{
  const { dir } = buildFixture({ committedPubkey: true, sigFor: "real", breakParentInstall: true });
  const r = runGate(dir);
  assert.notEqual(r.code, 0, `(i) a failing bun install must fail closed, not silently pass:\n${r.out}`);
  assert.match(r.out + r.err, /bun install failed/, "(i) should identify bun install as the failing step");
}

// (j) BUG-1 regression: THE FILENAME-VS-CONTENT REPLAY ATTACK. A verdict
// file's bytes are genuinely, validly signed for sha R — but the file is
// found by FILENAME (`review-<candidate-sha>.verdict`), and the ed25519
// signature only binds the BYTES, never the filename. So copy R's real,
// signed verdict byte-for-byte onto a filename claiming to belong to a brand
// new, never-reviewed commit X (the "malicious tag commit"). The signature
// still verifies (it IS a real signature over these exact bytes). Old
// `grep -q '^APPROVED'` only checks the line STARTS WITH "APPROVED" — it
// never looks at which sha follows, so it would have matched too, and the
// old code would have accepted X as approved. The fix requires the first
// line to read EXACTLY "APPROVED X" for the candidate sha the filename
// itself claims — since the copied content still says "APPROVED R", this
// must be rejected before the signature is even checked.
{
  const { dir, R } = buildFixture({ committedPubkey: true, sigFor: "real" });
  fs.writeFileSync(path.join(dir, "attacker-payload.txt"), "never reviewed\n");
  git(["add", "-A"], dir);
  git(["commit", "-q", "-m", "attacker commit, never reviewed"], dir);
  const X = git(["rev-parse", "HEAD"], dir);
  const genuineVerdict = path.join(dir, ".cw-release", `review-${R}.verdict`);
  const genuineSig = `${genuineVerdict}.sig`;
  const wrongShaVerdict = path.join(dir, ".cw-release", `review-${X}.verdict`);
  fs.writeFileSync(wrongShaVerdict, fs.readFileSync(genuineVerdict));
  fs.writeFileSync(`${wrongShaVerdict}.sig`, fs.readFileSync(genuineSig));
  const r = runGate(dir);
  assert.notEqual(r.code, 0, `(j) a verdict whose content approves a DIFFERENT sha than its own filename must be rejected:\n${r.out}`);
  assert.match(r.out, /No committed APPROVED verdict/, "(j) should report no valid verdict found for the attacker commit");
}

// (k) BUG-3 regression: the pubkey must come from origin/main, not the
// checked-out tree. Delete the tree's OWN copy of verdict-signing.pub
// (simulating an attacker's tag commit that removes it) — origin/main still
// has it (buildFixture planted that ref at R2, an ancestor-tracking ref the
// tag under judgment cannot rewrite), so an UNSIGNED verdict must still be
// rejected. Old, tree-based PUBKEY resolution would have found no pubkey
// file on disk and silently fallen back to the grep-only, no-signature-
// required path — accepting this.
{
  const { dir } = buildFixture({ committedPubkey: true, sigFor: undefined });
  fs.rmSync(path.join(dir, ".cw-release", "verdict-signing.pub"), { force: true });
  const r = runGate(dir);
  assert.notEqual(
    r.code,
    0,
    `(k) deleting the tree's own pubkey copy must not fall back to no-signature-required, since origin/main still has it:\n${r.out}`
  );
}

// ============================================================================
// npm-publish.yml — runs with working-directory: plugins/cool-workflow, and
// needs TAG_REF (normally supplied via the step's env:) plus a real tag.
// ============================================================================

function runPublishScript(fixture, env) {
  return runWorkflow(publishFetchScript, publishScript, path.join(fixture.dir, "plugins", "cool-workflow"), { TAG_REF: "v9.9.9", ...env });
}

// (a) no pubkey committed -> grep-only fallback
{
  const fixture = buildFixture({ committedPubkey: false });
  const r = runPublishScript(fixture);
  assert.equal(r.code, 0, `(a) no pubkey should pass grep-only:\n${r.err}`);
  assert.match(r.out, /no verdict-signing\.pub committed yet/, "(a) should report the no-pubkey fallback");
}

// (b) pubkey committed + valid signature -> passes
{
  const fixture = buildFixture({ committedPubkey: true, sigFor: "real" });
  const r = runPublishScript(fixture);
  assert.equal(r.code, 0, `(b) valid signature should pass:\n${r.err}`);
  assert.match(r.out, /signature verified/, "(b) should report signature verified");
}

// (c) pubkey committed, no .sig -> fails closed
{
  const fixture = buildFixture({ committedPubkey: true, sigFor: undefined });
  const r = runPublishScript(fixture);
  assert.notEqual(r.code, 0, "(c) missing .sig must fail closed once a pubkey is committed");
}

// (d) pubkey committed + tampered verdict -> fails closed
{
  const fixture = buildFixture({ committedPubkey: true, sigFor: "real", tamperAfterSigning: true });
  const r = runPublishScript(fixture);
  assert.notEqual(r.code, 0, "(d) a verdict edited after signing must fail closed");
}

// (e) loop continuation, same as release.yml above
{
  const fixture = buildFixture({ committedPubkey: true, sigFor: "real", forgedHeadVerdict: true });
  const r = runPublishScript(fixture);
  assert.equal(r.code, 0, `(e) loop must continue past a forged HEAD candidate to the valid HEAD~1 one:\n${r.err}\n${r.out}`);
  assert.match(r.out, /signature verified/, "(e) should ultimately verify the real HEAD~1 verdict");
}

// (f) npm-publish.yml-specific: a dispatched ref that isn't a real tag must
// still be rejected BEFORE the verdict loop even runs (the tag-existence
// check earlier in the same run: block).
{
  const fixture = buildFixture({ committedPubkey: false });
  const r = runPublishScript(fixture, { TAG_REF: "v0.0.0-not-a-real-tag" });
  assert.notEqual(r.code, 0, "(f) a non-existent tag ref must be rejected");
  // `echo "::error::..."` writes to stdout (a GitHub Actions annotation), not stderr.
  assert.match(r.out, /does not exist/, "(f) should explain the ref does not resolve to a real tag");
}

// (g) THE ACTUAL ATTACK, same as release.yml's (f) above, exercised via
// the workflow_dispatch path with an operator-supplied TAG_REF.
{
  const fixture = buildFixture({ committedPubkey: true, sigFor: "real" });
  replayVerdictOntoBackdoor(fixture.dir, fixture.R);
  const r = runPublishScript(fixture, { TAG_REF: "v-attack" });
  assert.notEqual(r.code, 0, `(g) a replayed verdict on a backdoored commit must be rejected:\n${r.out}`);
  assert.match(r.out, /does not reproduce as its deterministic bump/, "(g) should explain the tree mismatch");
}

// (h) BUG-1 regression, same attack as release.yml's (j) above: a
// verdict file byte-copied from a DIFFERENT (wrong) sha's genuine signed
// verdict, renamed to match a NEW candidate sha, must be rejected even
// though its signature verifies (the same bytes, same signature — just
// parked under the wrong filename).
{
  const fixture = buildFixture({ committedPubkey: true, sigFor: "real" });
  fs.writeFileSync(path.join(fixture.dir, "attacker-payload.txt"), "never reviewed\n");
  git(["add", "-A"], fixture.dir);
  git(["commit", "-q", "-m", "attacker commit, never reviewed"], fixture.dir);
  const X = git(["rev-parse", "HEAD"], fixture.dir);
  const genuineVerdict = path.join(fixture.dir, ".cw-release", `review-${fixture.R}.verdict`);
  const genuineSig = `${genuineVerdict}.sig`;
  const wrongShaVerdict = path.join(fixture.dir, ".cw-release", `review-${X}.verdict`);
  fs.writeFileSync(wrongShaVerdict, fs.readFileSync(genuineVerdict));
  fs.writeFileSync(`${wrongShaVerdict}.sig`, fs.readFileSync(genuineSig));
  git(["tag", "-a", "v-replay", "-m", "replay"], fixture.dir);
  const r = runPublishScript(fixture, { TAG_REF: "v-replay" });
  assert.notEqual(r.code, 0, `(h) a verdict whose content approves a DIFFERENT sha than its own filename must be rejected:\n${r.out}`);
  assert.match(r.out, /No committed APPROVED verdict/, "(h) should report no valid verdict found for the attacker commit");
}

// (i) BUG-3 regression, same as release.yml's (k) above: pubkey must
// come from origin/main, not the checked-out tree.
{
  const fixture = buildFixture({ committedPubkey: true, sigFor: undefined });
  fs.rmSync(path.join(fixture.dir, ".cw-release", "verdict-signing.pub"), { force: true });
  const r = runPublishScript(fixture);
  assert.notEqual(
    r.code,
    0,
    `(i) deleting the tree's own pubkey copy must not fall back to no-signature-required, since origin/main still has it:\n${r.out}`
  );
}

// ============================================================================
// THE TAG SHIPS ITS OWN VERIFIER: a tag whose tree replaces
// scripts/verify-release-verdict.mjs with `process.exit(0)` (no verdict, no
// signature at all). The old workflows ran the checked-out copy — i.e. the
// tag's — and passed. CI must run origin/main's copy and fail closed.
// ============================================================================
function neuterVerifierAndTag(dir, tag) {
  const p = path.join(dir, "plugins", "cool-workflow", "scripts", "verify-release-verdict.mjs");
  fs.writeFileSync(p, "#!/usr/bin/env node\nprocess.exit(0);\n");
  fs.writeFileSync(path.join(dir, "attacker-payload.txt"), "never reviewed\n");
  git(["add", "-A"], dir);
  git(["commit", "-q", "-m", "chore: bump version (tag ships its own verifier)"], dir);
  git(["tag", "-a", tag, "-m", tag], dir);
}
{
  const fixture = buildFixture({ committedPubkey: true, sigFor: "real" });
  neuterVerifierAndTag(fixture.dir, "v-neuter");
  const g = runGate(fixture.dir);
  assert.notEqual(g.code, 0, `(neuter) release.yml must not trust the tag's own exit-0 verifier:\n${g.out}`);
  assert.match(g.out, /No committed APPROVED verdict/, "(neuter) release.yml must run origin/main's verifier, which finds no verdict");
  const p = runPublishScript(fixture, { TAG_REF: "v-neuter" });
  assert.notEqual(p.code, 0, `(neuter) npm-publish.yml must not trust the tag's own exit-0 verifier:\n${p.out}`);
  assert.match(p.out, /No committed APPROVED verdict/, "(neuter) npm-publish.yml must run origin/main's verifier, which finds no verdict");
}

// origin/main cannot be fetched -> the copy step fails, nothing is verified
// with the tag's own copy (fail closed).
{
  const fixture = buildFixture({ committedPubkey: true, sigFor: "real" });
  git(["remote", "set-url", "origin", path.join(fixture.dir, "no-such-origin.git")], fixture.dir);
  const g = runGate(fixture.dir);
  assert.notEqual(g.code, 0, "(no-origin) release.yml must fail closed when origin/main cannot be fetched");
  assert.ok(g.fetchFailed, "(no-origin) release.yml must stop at the copy step");
  const p = runPublishScript(fixture);
  assert.notEqual(p.code, 0, "(no-origin) npm-publish.yml must fail closed when origin/main cannot be fetched");
  assert.ok(p.fetchFailed, "(no-origin) npm-publish.yml must stop at the copy step");
}

// origin/main lacks a verifier file -> the copy step fails closed instead of
// falling back to the tag's copy.
{
  const fixture = buildFixture({ committedPubkey: true, sigFor: "real" });
  const work = tmpDir("cw-wf-origin-edit-");
  git(["clone", "-q", `${fixture.dir}-origin.git`, work], work);
  git(["config", "user.email", "t@t"], work);
  git(["config", "user.name", "t"], work);
  git(["config", "commit.gpgsign", "false"], work);
  git(["rm", "-q", "plugins/cool-workflow/scripts/verify-verdict-signature.mjs"], work);
  git(["commit", "-q", "-m", "drop a verifier helper"], work);
  git(["push", "-q", "origin", "HEAD:main"], work);
  for (const [label, r] of [["release.yml", runGate(fixture.dir)], ["npm-publish.yml", runPublishScript(fixture)]]) {
    assert.notEqual(r.code, 0, `(missing-on-main) ${label} must fail closed when origin/main lacks a verifier file`);
    assert.ok(r.fetchFailed, `(missing-on-main) ${label} must stop at the copy step`);
    assert.match(r.err, /origin\/main has no plugins\/cool-workflow\/scripts\/verify-verdict-signature\.mjs/, `(missing-on-main) ${label} must say which file is missing`);
  }
}

// ============================================================================
// verify-verdict-signature.mjs's own exit-code contract: 2 for a usage/argv
// error, 1 for every verification failure. Nothing previously pinned this
// distinction (release-flow-smoke.mjs only asserts ==0 or !=0), so a future
// refactor could silently collapse or swap it without any test failure.
// ============================================================================
{
  const r = spawnSync("node", [VERIFY_SCRIPT], { encoding: "utf8" });
  assert.equal(r.status, 2, "no arguments at all must exit 2 (usage error), not 1");
}
{
  const r = spawnSync("node", [VERIFY_SCRIPT, "only-one-arg"], { encoding: "utf8" });
  assert.equal(r.status, 2, "too few arguments must exit 2 (usage error), not 1");
}
{
  const { dir } = buildFixture({ committedPubkey: true, sigFor: undefined });
  const verdictPath = path.join(dir, ".cw-release", `review-${git(["rev-parse", "HEAD~1"], dir)}.verdict`);
  const r = spawnSync(
    "node",
    [VERIFY_SCRIPT, verdictPath, path.join(dir, "no-such.sig"), path.join(dir, ".cw-release", "verdict-signing.pub")],
    { encoding: "utf8" }
  );
  assert.equal(r.status, 1, "a missing signature file (correct argc) must exit 1, not 2 — this is a verification failure, not a usage error");
}

process.stdout.write("verdict-signing-workflow-smoke: ok\n");
