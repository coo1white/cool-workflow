#!/usr/bin/env node
// readme-sync-smoke — the npm package README (plugins/cool-workflow/README.md) is
// GENERATED from the GitHub README (repo-root README.md) and may not drift, so the
// two pages stay identical by construction.
//
// Proves:
//   1. `sync-readme --check` PASSES against the committed npm README (in sync now).
//   2. the npm README carries NO repo-relative image/link refs — npm cannot resolve
//      a repo's relative `plugins/cool-workflow/project/docs/assets/...` / `](LICENSE)`
//      paths, so every one is an absolute URL; the generated-file marker is present.
//   3. TEETH: a drifted npm README (edited, not re-synced) makes --check FAIL closed
//      (exit 1) — the gate can't rot into a no-op.
//   4. sync is idempotent (writing twice to a temp target yields identical bytes).
//
// Hermetic: spawns the script; no network, no live agent. The teeth/idempotence
// cases point the target at throwaway temp files via CW_README_PATH so the real
// tracked README is never mutated.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { tmpDir } from "./helpers/workspace.mjs";

const pluginRoot = path.resolve(import.meta.dirname, "..");
const script = path.join(pluginRoot, "scripts", "sync-readme.mjs");
const npmReadme = path.join(pluginRoot, "README.md");

const cleanups = [];
function tmpFile(tag) {
  const f = path.join(tmpDir(`cw-readme-${tag}-`), "README.md");
  cleanups.push(path.dirname(f));
  return f;
}
function run(args, env = {}) {
  return spawnSync(process.execPath, [script, ...args], { cwd: pluginRoot, encoding: "utf8", env: { ...process.env, ...env } });
}

try {
  // ---- 1. committed npm README is in sync with the GitHub README ----
  {
    const r = run(["--check"]);
    assert.equal(
      r.status,
      0,
      `--check must PASS on the committed npm README (run \`npm run sync:readme\` if this fails). exit=${r.status}\n${r.stderr}`
    );
  }

  // ---- 2. the npm README has NO repo-relative refs (npm needs absolute URLs) ----
  {
    const text = fs.readFileSync(npmReadme, "utf8");
    assert.ok(text.startsWith("<!-- AUTO-GENERATED"), "npm README carries the generated-file marker");
    assert.doesNotMatch(
      text,
      /\bsrc="(?!https?:|data:)[^"]+"/,
      "npm README has NO relative <img src> (npm can't resolve repo-relative image paths)"
    );
    assert.doesNotMatch(
      text,
      /\]\((?!https?:|#|mailto:)[^)]+\)/,
      "npm README has NO relative ](link) (npm can't resolve repo-relative links)"
    );
    assert.match(text, /raw\.githubusercontent\.com\/[^/]+\/[^/]+\/main\/plugins\/cool-workflow\/project\/docs\/assets\//, "images are absolute raw URLs");
    assert.match(text, /github\.com\/[^/]+\/[^/]+\/blob\/main\/LICENSE/, "the LICENSE link is an absolute blob URL");
  }

  // ---- 3. TEETH: a drifted npm README fails --check closed ----
  {
    const drifted = tmpFile("drift");
    fs.writeFileSync(drifted, `${fs.readFileSync(npmReadme, "utf8")}\n<!-- hand-edited drift -->\n`, "utf8");
    const r = run(["--check"], { CW_README_PATH: drifted });
    assert.equal(r.status, 1, "--check FAILS closed when the npm README has drifted from the source");
    assert.match(r.stderr, /stale|does not match/i, "the failure explains the drift");
  }

  // ---- 4. sync is idempotent (write twice → identical bytes) ----
  {
    const a = tmpFile("a");
    const b = tmpFile("b");
    assert.equal(run([], { CW_README_PATH: a }).status, 0, "first sync writes");
    assert.equal(run([], { CW_README_PATH: b }).status, 0, "second sync writes");
    assert.equal(fs.readFileSync(a, "utf8"), fs.readFileSync(b, "utf8"), "two syncs produce identical output");
  }

  // ---- 5. any way to write the remote: --check stays green, and no token or
  //         other host gets into the page ----
  {
    const remotes = [
      ["https://github.com/o/r.git", "https://github.com/o/r"],
      ["git@github.com:o/r.git", "https://github.com/o/r"],
      ["ssh://git@github.com/o/r.git", "https://github.com/o/r"],
      ["https://github.com/o/r/", "https://github.com/o/r"],
      ["https://user:not-a-token@github.com/o/r.git", "https://github.com/o/r"],
      ["http://127.0.0.1:3000/o/r.git", "https://github.com/coo1white/cool-workflow"],
      ["ssh://git@mirror.example/o/r.git", "https://github.com/coo1white/cool-workflow"],
      ["/some/folder/r", "https://github.com/coo1white/cool-workflow"],
    ];
    const wrong = [];
    for (const [remote, want] of remotes) {
      const env = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "remote.origin.url", GIT_CONFIG_VALUE_0: remote };
      const check = run(["--check"], env);
      const written = run([], { ...env, CW_README_PATH: tmpFile("remote") });
      const repoUrl = JSON.parse(written.stdout).repoUrl;
      if (check.status !== 0 || repoUrl !== want) wrong.push(`${remote}: --check exit ${check.status}, links to ${repoUrl}`);
    }
    assert.deepEqual(wrong, [], "the remote's spelling must not change the page");
  }

  process.stdout.write("readme-sync-smoke: ok (npm README mirrors GitHub; absolute URLs; drift fails closed; idempotent)\n");
} finally {
  for (const dir of cleanups) fs.rmSync(dir, { recursive: true, force: true });
}
