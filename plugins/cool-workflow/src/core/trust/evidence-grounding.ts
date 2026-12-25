// core/trust/evidence-grounding.ts — is a piece of evidence grounded, and
// what does it cite. Pure: disk reads come in as caller-supplied functions.

export type EvidenceConfidence = "ungrounded" | "grounded" | "resolvable" | "verified";
export type EvidenceResolution = "resolved" | "unresolved" | "external" | "opaque";

const URL_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const PATH_SEP_RE = /[\\/]/;
const FILE_EXT_RE = /\.[A-Za-z0-9]{1,12}$/;
const NAMESPACE_TOKEN_RE = /^[A-Za-z][A-Za-z0-9_.-]*:\S/;
// `:line`, `:a-b`, `:a,b`, `:line:col` as compilers print it, `#L3` or `#L3-L5`.
const LINE = String.raw`[:#]L?(\d+)(?:[-–,]L?(\d+))?(?::\d+)?`;
const LINE_SUFFIX_RE = new RegExp(`${LINE}$`);
// `src/a.ts:3 - the handler`: a locator with a line, then a note. A name with no
// file ending needs a mark first: `tests/unit:46 passed` and hosts are no files.
const NOTE_RE = new RegExp(String.raw`^(?!["'([{<*]|\S*\.(?:com|net|org|io|internal):)([^\s:]*?\.[A-Za-z]\w*${LINE}(?=[,;:.]?\s)|(?=\S*[\\/])[^\s:]*?${LINE}(?=[,;:.]\s|\s\W))[\s\S]*$`);
// With a space in it, only `folder/name.ext` before a line is a file: "my docs/a.md:3".
const SPACED_FILE_RE = /^(?![^]*:\S)[^]*[\\/][^\\/]*\.[A-Za-z]\w*$/;
const RECEIPT_PREFIX = "receipt:";

/** The entry without the backticks some agents put round its locator. */
const plain = (raw: unknown): string => String(raw ?? "").trim().replace(/^(`+)([^`]+)\1(?=[\s,;:.]|$)/, "$2");

/** Grounded = machine-shaped (a URL, a path, a `namespace:value`), not prose. */
export function isGroundedEvidence(raw: unknown): boolean {
  const value = plain(raw);
  return PATH_SEP_RE.test(value) || FILE_EXT_RE.test(value.replace(LINE_SUFFIX_RE, "")) || NAMESPACE_TOKEN_RE.test(value);
}

/** An evidence array passes the gate if at least one entry is grounded. */
export function hasGroundedEvidence(evidence: unknown): boolean {
  return Array.isArray(evidence) && evidence.some((entry) => isGroundedEvidence(entry));
}

/** The file path a locator points at (without any `:line` suffix), or null when
 *  the locator is a URL, an opaque namespace token, or free text. */
export function evidenceFilePath(raw: unknown): string | null {
  const shape = classify(String(raw ?? ""));
  return shape.kind === "file" && shape.pathPart ? shape.pathPart : null;
}

/** The verdict task, whose file evidence is also checked at accept time. */
export function isVerdictTaskId(taskId: string): boolean {
  return /^verdict[:/]|^synthesis[:/]/i.test(taskId);
}

/** On by default: file locators must exist on disk.
 *  `CW_REQUIRE_RESOLVABLE_EVIDENCE=0` checks shape only. */
export function requireResolvableEvidence(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.CW_REQUIRE_RESOLVABLE_EVIDENCE;
  if (raw === undefined || raw === null || raw === "") return true;
  if (/^(0|false|no|off)$/i.test(raw)) return false;
  return true;
}

interface LocatorShape {
  kind: "url" | "file" | "receipt" | "opaque";
  pathPart?: string;
  lines?: number[]; // the line cited, or the two ends of a range
}

function classify(raw: string): LocatorShape {
  const value = plain(raw).replace(NOTE_RE, "$1");
  if (!value) return { kind: "opaque" };
  if (URL_RE.test(value)) return { kind: "url" };
  if (value.startsWith(RECEIPT_PREFIX)) return { kind: "receipt" };
  const line = value.match(LINE_SUFFIX_RE);
  const pathPart = line ? value.slice(0, value.length - line[0].length) : value;
  const looksFile = /\s/.test(pathPart) ? Boolean(line) && SPACED_FILE_RE.test(pathPart) : PATH_SEP_RE.test(pathPart) || FILE_EXT_RE.test(pathPart);
  return looksFile ? { kind: "file", pathPart, lines: line?.slice(1, 3).filter(Boolean).map(Number) } : { kind: "opaque" };
}

/** The receipt ids an evidence list cites as `receipt:<id>`, in order, no repeats; a note after one is no part of it. */
export function receiptIdsIn(evidence: unknown): string[] {
  if (!Array.isArray(evidence)) return [];
  const citing = evidence.map(String).filter((entry) => classify(entry).kind === "receipt");
  // A second place in the note would go unread: the whole entry is then the id, and refused, as in 0.5.0.
  const more = /\s[`"'([]*[\w@./-]+(?:\.\w+[:#]L?\d|\/[\w.-]*\.[A-Za-z])/;
  return [...new Set(citing.flatMap((entry) => (more.test(entry) ? [entry.replace(/^`?receipt:/, "")] : entry.match(/(?<=receipt:)[^\s`]*/g) ?? [])).map((id) => id.replace(/[.,;:)]$/, "")))];
}

/** The file on disk. A path with a space in it may stand after some words ("the
 *  page in src/a.ts:3"): it is tried whole, then from each of its last words. */
function findFile(part: string, baseDirs: string[], exists: PathOps["exists"], isAbsolute: PathOps["isAbsolute"], resolvePath: PathOps["resolve"]): string | undefined {
  const words = part.split(/(?<=\s)/).slice(-8);
  return [part, ...words.map((_, i) => words.slice(i).join(""))].flatMap((p) => (isAbsolute(p) ? [p] : baseDirs.filter(Boolean).map((base) => resolvePath(base, p)))).find(exists);
}

/** Resolve one locator against base dirs (strict mode only). */
export function resolveEvidenceLocator(raw: string, baseDirs: string[], exists: (p: string) => boolean, isAbsolute: (p: string) => boolean, resolvePath: (base: string, rel: string) => string): EvidenceResolution {
  const shape = classify(raw);
  if (shape.kind === "url") return "external";
  if (shape.kind !== "file" || !shape.pathPart) return "opaque";
  return findFile(shape.pathPart, baseDirs, exists, isAbsolute, resolvePath) === undefined ? "unresolved" : "resolved";
}

export interface PathOps {
  exists: (p: string) => boolean;
  isAbsolute: (p: string) => boolean;
  resolve: (base: string, rel: string) => string;
}

/** In strict mode, the file locators not found on disk. */
export function unresolvedFileEvidence(evidence: unknown, baseDirs: string[], ops: PathOps, env: NodeJS.ProcessEnv = process.env): string[] {
  if (!requireResolvableEvidence(env) || !Array.isArray(evidence)) return [];
  return evidence.map((entry) => String(entry)).filter((entry) => resolveEvidenceLocator(entry, baseDirs, ops.exists, ops.isAbsolute, ops.resolve) === "unresolved");
}

export interface LinePastEnd {
  path: string;
  line: number;
  lines: number;
}

export function lineCitedPastEnd(evidence: unknown, baseDirs: string[], ops: PathOps, readFile: (p: string) => string | undefined): LinePastEnd | null {
  if (!Array.isArray(evidence)) return null;
  for (const entry of evidence) {
    const shape = classify(String(entry ?? ""));
    if (shape.kind !== "file" || !shape.pathPart || !shape.lines) continue;
    const found = findFile(shape.pathPart, baseDirs, ops.exists, ops.isAbsolute, ops.resolve);
    const content = found === undefined ? undefined : readFile(found);
    if (content === undefined) continue;
    const lines = content === "" ? 0 : content.split("\n").length - (content.endsWith("\n") ? 1 : 0);
    const line = [Math.max(...shape.lines), ...shape.lines].find((n) => n < 1 || n > lines);
    if (line !== undefined) return { path: shape.pathPart, line, lines };
  }
  return null;
}
