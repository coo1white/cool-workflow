// core/pipeline/result-normalize.ts — normalizeResultEnvelope,
// isEmptyCapture.
//
// Pure (no fs/clock/random).
//
// Evidence: SPEC/pipeline-run.md "Result ingest — result-normalize module".

import { evidenceFilePath, isGroundedEvidence } from "../trust/evidence-grounding.js";
import { isRecord, messageOf } from "../util/cli-args.js";
import type { AssertTrue, IsOneWayData } from "../types/boundary.js";

export type FindingClassification = "real" | "conditional" | "non-issue" | "unknown";
export type Severity = "P0" | "P1" | "P2" | "P3" | "none";

export interface Finding {
  id: string;
  classification: FindingClassification;
  severity: Severity;
  evidence: string[];
}

export interface ResultEnvelope {
  summary: string;
  findings: Finding[];
  evidence: string[];
}

/** Weld: the result an agent hands back is plain data. */
export type ResultBoundaryWeld = AssertTrue<IsOneWayData<ResultEnvelope>>;

/** The first of these that holds a list with something in it gives the findings. */
const FINDING_ARRAY_KEYS = [
  "findings",
  "candidate_risks",
  "candidateRisks",
  "risks",
  "ranked_risks",
  "rankedRisks",
  "top_risks",
  "topRisks",
  "issues",
  "problems",
  "concerns",
];
const FILE_KEYS = ["file", "path", "file_path", "filePath", "filename"];
const OTHER_FILE_KEYS = ["location", "locator", "where", "source", "ref", "files", "uri", "url", "value", "name", "fileName"];
const PLACE_KEYS = [...FILE_KEYS, "location", "locator", "where"]; // under these `Makefile:9` is a file; in a text it may be `PR:9`
const WORD_LINE_RE = /^[\w-]*[a-z][\w-]*:L?[1-9]\d*(?:-L?\d+)?$/i;
const FINDING_EVIDENCE_KEYS = [...FILE_KEYS, "evidence", "evidence_paths", "evidencePaths", "locator", "locators", "ref", "refs", "receipt", "receipts", "files", "location", "locations", "paths", "where"];
const LINE_KEY_RE = /^(?:(?:start|end|first|last)_?)?(?:lines?|range)(?:_?(?:no|nr|num(?:ber)?|range|start|end))?$|^(?:start|end)$/i;
// Keys that name a line when no surer key does, and only with a number, or an object with a line, behind them: `from: 3, to: 9`, `loc: {line: 3}`.
const MAYBE_LINE_KEY_RE = /^(?:from|to|row|loc|location|pos|position|span)$/i;
const QUOTE_KEY_RE = /^(?:id|title|notes?|comment|quotes?|excerpt|snippet|text|code|symbol|function|import|package|command)$/i;
const CLASSIFICATIONS = new Set(["real", "conditional", "non-issue", "unknown"]);
const TOP_LEVEL_EVIDENCE_CAP = 256;
const PER_FINDING_EVIDENCE_CAP = 32;

// A JSON string is stepped over whole, so a ``` inside one does not end the
// block. A block never closed runs to the end of the text: cut short, it is
// refused. Workers are told to end with the block, so the last one counts.
const BLOCK_RE = /(?:^[ \t>*+-]*```cw:result|```cw:result(?=\s*(?:(?:json|JSON)\s*)?(?:[{[]|$)))\s*((?:[^"`]+|"[^"\\\n]*(?:\\.[^"\\\n]*)*"?|`(?!``))*)(?:(?=```cw:result(?:[ \t]*json)?\s*[{[])|```|$)/gm;

export function normalizeResultEnvelope(markdown: string): ResultEnvelope {
  const match = [...markdown.matchAll(BLOCK_RE)].at(-1);
  if (!match) {
    if (markdown.includes("```cw:result")) throw new Error("Invalid cw:result JSON: the block must start on its own line");
    return { summary: firstNonEmptyLine(markdown), findings: [], evidence: harvestGrounded([markdown], TOP_LEVEL_EVIDENCE_CAP) };
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(match[1]) as Record<string, unknown>;
    if (!isRecord(parsed)) throw new Error("not a JSON object");
  } catch (error) {
    throw new Error(`Invalid cw:result JSON: ${messageOf(error)}`);
  }

  const summary = pickString(parsed, ["summary", "short_answer", "shortAnswer", "verdict", "answer", "conclusion"]) || firstNonEmptyLine(markdown.replace(BLOCK_RE, ""));

  const rawFindings = FINDING_ARRAY_KEYS.map((key) => parsed[key]).find((v): v is unknown[] => Array.isArray(v) && v.length > 0) ?? [];
  const findings = rawFindings.map(normalizeFinding);

  // Text entries stay as written; any other entry gives the locators it holds. `["src/a.ts", 3]` is a file and its line.
  const entries = (Array.isArray(parsed.evidence) ? parsed.evidence : []).map((e: unknown) => (Array.isArray(e) && /^L?\d+(?:-L?\d+)?$/.test(String(e[1])) ? { file: e[0], line: e.slice(1) } : e));
  const canonicalEvidence = entries.flat(Infinity).flatMap((e: unknown) => (typeof e === "string" ? [e] : harvestGrounded([e])));
  const evidence = canonicalEvidence.length ? canonicalEvidence : harvestGrounded([parsed, findings, markdown.replace(BLOCK_RE, "")], TOP_LEVEL_EVIDENCE_CAP);

  return { summary, findings, evidence };
}

function normalizeFinding(item: unknown, index: number): Finding {
  if (isRecord(item)) {
    const id = pickString(item, ["id", "key", "name", "title"]) || `finding-${index + 1}`;
    const classification = normalizeClassification(pickString(item, ["classification", "class", "kind", "status"]));
    const severity = normalizeSeverity(pickString(item, ["severity", "priority", "level", "rank", "rating"]));
    const explicit = harvestGrounded([Object.fromEntries(Object.entries(item).filter(([k]) => FINDING_EVIDENCE_KEYS.includes(k) || LINE_KEY_RE.test(k)))], PER_FINDING_EVIDENCE_CAP);
    const evidence = explicit.length ? explicit : harvestGrounded([item], PER_FINDING_EVIDENCE_CAP);
    return { id, classification, severity, evidence };
  }
  const text = String(item ?? "");
  return {
    id: `finding-${index + 1}`,
    classification: "unknown",
    severity: normalizeSeverity(text.match(SEVERITY_WORD_RE)?.join(" ")),
    evidence: harvestGrounded([text], PER_FINDING_EVIDENCE_CAP),
  };
}

function normalizeClassification(value = ""): FindingClassification {
  const v = value.trim().toLowerCase();
  if (CLASSIFICATIONS.has(v)) return v as FindingClassification;
  if (v.includes("non") && v.includes("issue")) return "non-issue";
  if (v === "confirmed" || v === "true" || v === "valid") return "real";
  if (v === "possible" || v === "maybe" || v === "potential") return "conditional";
  return "unknown";
}

// In a sentence a severity word counts wherever it stands, in "high CPU use" and "HighRisk" too, but not as "the critical
// section" or inside "criteria" or "highlight". Too strict costs one more try, too loose lets a P1 through with no evidence.
const SEVERITY_WORD_RE = /(?<![a-z0-9])P[0-3](?![a-z0-9])|critical(?<![a-z] critical(?= sections?\b))|crit(?!eri|ic(?:al|s?\b|i[sz])|ter|(?<=[a-z] crit)ique)|blocker|high(?!light|way|land)|sev(?:ere)?(?![a-z0-9])|medium(?![a-z0-9])|(?<![a-z])(?:med|low|minor|nit)(?![a-z0-9])/gi;

function normalizeSeverity(value: string | undefined): Severity {
  const s = String(value || "").toUpperCase();
  const tag = s.match(/\bP[0-3]\b/);
  if (tag) return tag[0] as Severity;
  if (/CRIT|BLOCKER/.test(s)) return "P0";
  if (/HIGH|SEV(ERE)?\b/.test(s)) return "P1";
  if (/MED(IUM)?\b/.test(s)) return "P2";
  if (/LOW|MINOR|NIT\b/.test(s)) return "P3";
  return "none";
}

function harvestGrounded(values: unknown[], cap: number = TOP_LEVEL_EVIDENCE_CAP): string[] {
  const acc: string[] = [];
  const bare: string[] = [];
  for (const v of values) collect(v, acc, bare);
  return [...new Set(acc.some(isSure) ? acc : [...acc, ...bare])].sort().slice(0, cap);
}

/** An object with a file is the place `file:line`, or `file:first-last`, and `word` is its file as written. What it cites beside
 *  that is read too, but not the text it quotes. A line CW cannot make out reads as 0, which is refused. */
function placeIn(obj: Record<string, unknown>): { word: string; place: string } {
  const digits = (values: unknown[]) => values.join(" ").replace(/\[object /g, "0 ").replace(/(\d):\d+/g, "$1").match(/\d+/g)?.sort((a, b) => Number(a) - Number(b));
  const lineOf = (v: unknown): unknown[] => (isRecord(v) ? [v, v.start, v.end].flatMap((at) => (isRecord(at) ? at.line ?? at.row ?? [] : [])) : []);
  const keyed = (re: RegExp) => Object.entries(obj).filter(([key]) => re.test(key)).map(([, v]) => v);
  const lines = digits(keyed(LINE_KEY_RE).flatMap((v) => (lineOf(v).length ? lineOf(v) : v && typeof v === "object" ? Object.values(v) : [v])))
    ?? digits(keyed(MAYBE_LINE_KEY_RE).flatMap((v) => (/^\s*(?:lines?[\s:]*)?L?\d+(?:\s*[-–:,]\s*L?\d+)?\s*$/i.test(String(v)) ? [v] : lineOf(v)))) ?? [];
  // With a line beside it, a file name under another key is that file too. One with no ending
  // (`Makefile`) gets "./", else it would have no file's shape and not be looked up.
  const under = (keys: string[]) => keys.map((key) => (pickString(obj, [key]) ?? "").replace(/^`([^`]+)`$/, "$1"));
  const isWord = (v: string) => /^[\w-]*[a-z][\w-]*$/i.test(v);
  const names = under(FILE_KEYS);
  const word = names.find((v) => /[./\\]/.test(v)) ?? names.find((v) => v && (isWord(v) || !lines.length))
    ?? (lines.length ? under(OTHER_FILE_KEYS).find((v) => /^[^\s:#]+\.[A-Za-z]\w*$/.test(v)) ?? under(OTHER_FILE_KEYS.filter((key) => key !== "value" && key !== "name")).find(isWord) : "") ?? "";
  return { word, place: [(lines.length && isWord(word)) || WORD_LINE_RE.test(word) ? `./${word}` : word, [...new Set([lines[0], lines.at(-1)])].filter(Boolean).join("-")].filter(Boolean).join(":") };
}

/** `receipts: "rc-1, rc-2"`: ids in one text are cited too, a whole id in any text, and one word under a receipt key, so that a made-up id is looked for. */
const NO_RECEIPT_RE = /^(?:none|no|null|n\/?a|missing|unavailable|pending|-*)$/i;
const receiptsIn = (obj: Record<string, unknown>): string[] => Object.entries(obj).flatMap(([key, item]) => (typeof item !== "string" ? [] : item.match(/receipt/i.test(key) ? /\brc-[0-9a-f]+/gi : /\brc-[0-9a-f]{16}\b/gi) ?? (/^receipts?(?:_?ids?)?$/i.test(key) && !NO_RECEIPT_RE.test(item) ? item.match(/^[\w-]+$/) ?? [] : []))).map((id) => `receipt:${id}`);

/** Beside a place, `receipt: "n/a"` cites nothing. */
const isLabel = (key: string, item: unknown): boolean => typeof item === "string" && /receipt/i.test(key) && NO_RECEIPT_RE.test(item.trim());
/** Under a key that cites nothing by its name, `endpoint: "/api/users"` or `type: "Node.js"` is read as words in a text are. */
const isText = (key: string, item: unknown): item is string => typeof item === "string" && ![...FINDING_EVIDENCE_KEYS, ...OTHER_FILE_KEYS].includes(key) && !/receipt/i.test(key) && !/[:#]L?\d|receipt:|rc-/i.test(item);

function collect(value: unknown, acc: string[], bare: string[]): void {
  if (typeof value === "string") {
    const v = value.trim();
    if (/^rc-[0-9a-f]+$/.test(v)) acc.push(`receipt:${v}`);
    else if (v && !/\s/.test(v) && isGroundedEvidence(v)) acc.push(v);
    else locatorsFromText(v, acc, bare);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collect(item, acc, bare);
    return;
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const { word, place } = placeIn(obj);
    const named = isGroundedEvidence(place) && /^\S+$|\.\w+:[\d-]+$/.test(place);
    if (named) acc.push(place);
    const cites = named || isGroundedEvidence(pickString(obj, ["ref", "locator", "location"]));
    acc.push(...receiptsIn(obj));
    for (const [key, item] of Object.entries(obj)) {
      if ((named && (String(item).trim() === word || isLabel(key, item) || word.endsWith(`/${String(item).trim()}`))) || (cites && QUOTE_KEY_RE.test(key))) continue;
      if (named && isText(key, item)) locatorsFromText(item, acc, bare);
      else collect((!named || FILE_KEYS.includes(key)) && PLACE_KEYS.includes(key) && WORD_LINE_RE.test(String(item).trim()) ? `./${String(item).trim()}` : item, acc, bare);
    }
  }
}

// A path is taken from its first letter, with the bracketed folders some web frameworks use (`app/[slug]/page.tsx`), or
// behind a bracket as a tail, which is then not found. The code in `rows[0].name.map` is none, `[1].github/x.yml` is one.
const LOCATOR_RE = /`([^`]+)`|((?:(?<![\w@./-])(?<![\])](?=[/.]))(?:[\w@./-]|[[(]{1,2}[\w@./-]+[\])]{1,2}(?=\/)|(?<=\/)[[(]{1,2}[\w@./-]+[\])]{1,2}(?=\.))+|(?<=[\])])(?:\/|\.[\w.-]+\/)[\w@./-]*)\.[A-Za-z]{1,8}(?:(?::L?|#L)\d+(?:[-–,]L?\d+)?)?)|(https?:\/\/[^\s)]+|\breceipt:rc-\w+)/g;

// A word such as `Node.js` has a file's shape but may be no file: from a text it counts only
// when nothing surer is there: a URL, or a file with a line or a folder, which is checked itself.
const isSure = (v: string): boolean => /^https?:\/\//.test(v) || (evidenceFilePath(v) !== null && /[:#]L?\d|[\\/][^\\/]*\.\w+$/.test(v));

function locatorsFromText(text: string, acc: string[], bare: string[]): void {
  for (const m of text.matchAll(LOCATOR_RE)) {
    const tok = (m[1] || m[2] || m[3] || "").trim();
    if (isGroundedEvidence(tok) && !/^(e\.g|i\.e)$/i.test(tok)) (tok.includes(":") || isSure(tok) ? acc : bare).push(tok);
  }
}

function pickString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const v = obj[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return undefined;
}

export function firstNonEmptyLine(markdown: string): string {
  return (
    markdown
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith("#") && !line.startsWith("```")) || ""
  );
}

/** True when an accepted result captured no structured signal at all. */
export function isEmptyCapture(envelope: ResultEnvelope): boolean {
  return (envelope.findings?.length || 0) === 0 && (envelope.evidence?.length || 0) === 0;
}
