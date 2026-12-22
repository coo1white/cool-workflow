#!/usr/bin/env node
// A broken vendor registry used to fall back to hard-coded legacy shapes.
// It must now stop before any generated file is written.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { tmpDir } from "./helpers/workspace.mjs";

const pluginRoot = path.resolve(import.meta.dirname, "..");
const generator = path.join(pluginRoot, "scripts", "gen-manifests.mjs");

function filesUnder(root) {
  const found = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(absolute);
      else found.push(path.relative(root, absolute));
    }
  }
  walk(root);
  return found.sort();
}

function fixture(source) {
  const root = tmpDir("cw-manifest-registry-");
  const scripts = path.join(root, "plugins", "cool-workflow", "scripts");
  const manifest = path.join(root, "plugins", "cool-workflow", "manifest");
  fs.mkdirSync(scripts, { recursive: true });
  fs.mkdirSync(manifest, { recursive: true });
  fs.copyFileSync(generator, path.join(scripts, "gen-manifests.mjs"));
  fs.writeFileSync(path.join(manifest, "plugin.manifest.json"), `${JSON.stringify(source, null, 2)}\n`);
  return root;
}

function run(root) {
  return spawnSync(process.execPath, [path.join(root, "plugins", "cool-workflow", "scripts", "gen-manifests.mjs")], {
    cwd: root,
    encoding: "utf8",
  });
}

const invalid = [
  ["missing", {}],
  ["null", { vendors: null }],
  ["array", { vendors: [] }],
  ["empty", { vendors: {} }],
  ["zero outputs", { vendors: { test: { outputs: [] } } }],
  ["bad output", { vendors: { test: { outputs: [null] } } }],
  ["missing path", { vendors: { test: { outputs: [{ json: { ok: true } }] } } }],
  ["missing json", { vendors: { test: { outputs: [{ path: "generated/test.json" }] } } }],
];

for (const [name, source] of invalid) {
  const root = fixture(source);
  const before = filesUnder(root);
  const result = run(root);
  assert.notEqual(result.status, 0, `${name}: broken registry must fail`);
  assert.equal(result.stdout, "", `${name}: failure must not write data to stdout`);
  assert.match(result.stderr, /^gen-manifests: /, `${name}: failure has one clear diagnostic`);
  assert.deepEqual(filesUnder(root), before, `${name}: failure must not write a partial manifest`);
  fs.rmSync(root, { recursive: true, force: true });
}

{
  const root = fixture({
    targets: { test: { pluginRootVar: "./" } },
    vendors: { test: { outputs: [{ path: "generated/test.json", json: { name: "ok" } }] } },
  });
  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.deepEqual(JSON.parse(result.stdout), {
    ok: true,
    mode: "write",
    results: [{ path: "generated/test.json", status: "written" }],
  });
  assert.equal(fs.readFileSync(path.join(root, "generated", "test.json"), "utf8"), '{\n  "name": "ok"\n}\n');
  fs.rmSync(root, { recursive: true, force: true });
}

// A manifest that names a skills folder must name one that is there, from the
// folder a host reads the manifest in (a `.<vendor>-plugin/` file: its plugin).
{
  const repoRoot = path.resolve(pluginRoot, "..", "..");
  const { results } = JSON.parse(spawnSync(process.execPath, [generator, "--check"], { encoding: "utf8" }).stdout);
  let named = 0;
  for (const { path: file } of results) {
    const { skills } = JSON.parse(fs.readFileSync(path.join(repoRoot, file), "utf8"));
    if (!skills) continue;
    named += 1;
    const dir = path.dirname(path.join(repoRoot, file));
    const base = path.basename(dir).endsWith("-plugin") ? path.dirname(dir) : dir;
    assert.ok(fs.existsSync(path.join(base, skills, "cool-workflow", "SKILL.md")), `${file}: "skills" names a folder with no CW skill: ${skills}`);
  }
  assert.ok(named > 0, "no manifest names a skills folder: this check looks at nothing");
}

process.stdout.write("manifest-vendor-registry-failclosed-smoke: ok\n");
