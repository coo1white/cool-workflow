// shell/term.ts — terminal styling, TTY-gated so a piped run prints plain text.
// With no stream given, the text is for stdout; text for stderr names it.

function colorEnabled(stream: NodeJS.WriteStream = process.stdout, env: NodeJS.ProcessEnv = process.env): boolean {
  if ((env.NO_COLOR ?? "") !== "" || (env.CW_NO_COLOR ?? "") !== "") return false;
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== "" && env.FORCE_COLOR !== "0") return true;
  // A terminal that says it cannot show escapes gets none.
  if (env.TERM === "dumb") return false;
  return Boolean(stream.isTTY);
}

/** Text for a terminal: each control or bidi character shows as its \uXXXX code, so text from an
 *  agent or a file cannot move the cursor or set the title. Text CW styled itself, tab and newline stay. */
export function forTerminal(text: string, stream: { isTTY?: boolean }): string {
  if (!stream.isTTY) return text;
  return text.replace(/\x1b\[(?:[12]|3[123])m[^\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]*\x1b\[0m|\r\n|[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, (c) => (c.length > 1 ? c : `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`));
}

const ansi = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
};

function style(code: string, text: string, stream?: NodeJS.WriteStream): string {
  if (!colorEnabled(stream)) return text;
  return `${code}${text}${ansi.reset}`;
}

export function bold(text: string, stream?: NodeJS.WriteStream): string {
  return style(ansi.bold, text, stream);
}

export function dim(text: string, stream?: NodeJS.WriteStream): string {
  return style(ansi.dim, text, stream);
}

export function green(text: string, stream?: NodeJS.WriteStream): string {
  return style(ansi.green, text, stream);
}

export function yellow(text: string, stream?: NodeJS.WriteStream): string {
  return style(ansi.yellow, text, stream);
}

export function red(text: string, stream?: NodeJS.WriteStream): string {
  return style(ansi.red, text, stream);
}

/** The styled ✓ / ✗ for a check. */
export function checkGlyph(ok: boolean, stream?: NodeJS.WriteStream): string {
  return ok ? green("✓", stream) : red("✗", stream);
}

/** A `Try: <cmd>` recovery hint (brew-style; the command stays plain to copy). */
export function tryHint(cmd: string, stream?: NodeJS.WriteStream): string {
  return `${dim("Try:", stream)} ${cmd}`;
}

/** A `Next: <cmd>` hint line (the command stays plain so it is copy-pasteable). */
export function nextHint(cmd: string, stream?: NodeJS.WriteStream): string {
  return `${dim("Next:", stream)} ${cmd}`;
}

/** A `==> Title` section header (brew-style). */
function sectionHeader(title: string, stream?: NodeJS.WriteStream): string {
  return `${bold("==>", stream)} ${title}`;
}

/** A phase-progress line: `==> Map ✓ (6/6)` / `==> Assess » (3/6)`. One
 *  mark, », for a phase not yet done; a finished phase uses a green ✓. */
export function phaseProgressLine(name: string, done: number, total: number, stream?: NodeJS.WriteStream): string {
  const complete = total > 0 && done >= total;
  const glyph = complete ? green("✓", stream) : "»";
  const count = total > 0 ? ` (${done}/${total})` : "";
  return `${sectionHeader(name, stream)} ${glyph}${count}`;
}
