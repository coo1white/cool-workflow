// test/helpers/pty.mjs — run a shell line on a real pseudo terminal.
//
// Consumers: every test that imports it (grep for helpers/pty.mjs).
//
// onTerminal(line, { cwd, env }) runs `line` with sh under util-linux
// `script`, so stdin, stdout and stderr are a terminal but for what the line
// itself sends elsewhere (`cw help > out.txt`). It gives back all that the
// terminal got. hasTerminal is false where there is no such `script` (macOS
// has another one): the caller then keeps to its checks that need none.
// CLI words go in through quote(), which makes one word for sh.

import { spawnSync } from "node:child_process";

const probe = process.platform === "linux" ? spawnSync("script", ["-qec", "test -t 1 && test -t 2 && echo tty", "/dev/null"], { stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" }) : undefined;
export const hasTerminal = /tty/.test(probe?.stdout || "");

export function quote(word) {
  return `'${String(word).replaceAll("'", "'\\''")}'`;
}

export function onTerminal(line, { cwd, env = process.env } = {}) {
  const result = spawnSync("script", ["-qec", line, "/dev/null"], { cwd, env: { ...env, SHELL: "/bin/sh" }, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", timeout: 60000 });
  if (result.error) throw result.error;
  return result.stdout;
}
