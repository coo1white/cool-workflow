// core/pipeline/result-normalize.ts — normalizeResultEnvelope,
// isEmptyCapture.
//
// Pure (no fs/clock/random).
//
// Evidence: SPEC/pipeline-run.md "Result ingest — result-normalize module".

import { evidenceFilePath, isGroundedEvidence } from "../trust/evidence-grounding.js";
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
const FINDING_EVIDENCE_KEYS = [...FILE_KEYS, "evidence", "evidence_paths", "evidencePaths", "locator", "locators", "ref", "refs", "receipt", "receipts", "files", "location", "locations", "paths", "where"];
const LINE_KEY_RE = /^(?:(?:start|end)_?)?(?:lines?|range)(?:_?(?:no|nr|num(?:ber)?|range|start|end))?$|^(?:start|end)$/i;
const QUOTE_KEY_RE = /^(?:id|title|notes?|comment|quotes?|excerpt|snippet|text|code|symbol|command)$/i;
const CLASSIFICATIONS = new Set(["real", "conditional", "non-issue", "unknown"]);
const TOP_LEVEL_EVIDENCE_CAP = 256;
const PER_FINDING_EVIDENCE_CAP = 32;

// A JSON string is stepped over whole, so a ``` inside one does not end the
// block. A block never closed runs to the end of the text: cut short, it is
// refused. Workers are told to end with the block, so the last one counts.
const BLOCK_RE = /(?:^[ \t>*+-]*```cw:result|```cw:result(?=\s*(?:(?:json|JSON)\s*)?(?:[{[]|$)))\s*((?:[^"`]+|"[^"\\\n]*(?:\\.[^"\\\n]*)*"?|`(?!``))*)(?:```|$)/gm;

export function normalizeResultEnvelope(markdown: string): ResultEnvelope {
  const match = [...markdown.matchAll(BLOCK_RE)].at(-1);
  if (!match) {
    if (markdown.includes("```cw:result")) throw new Error("Invalid cw:result JSON: the block must start on its own line");
    return { summary: firstNonEmptyLine(markdown), findings: [], evidence: harvestGrounded([markdown], TOP_LEVEL_EVIDENCE_CAP) };
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(match[1]) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") throw new Error("not a JSON object");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid cw:result JSON: ${message}`);
  }

  const summary = pickString(parsed, ["summary", "short_answer", "shortAnswer", "verdict", "answer", "conclusion"]) || firstNonEmptyLine(markdown.replace(BLOCK_RE, ""));

  const rawFindings = FINDING_ARRAY_KEYS.map((key) => parsed[key]).find((v): v is unknown[] => Array.isArray(v) && v.length > 0) ?? [];
  const findings = rawFindings.map((item, index) => normalizeFinding(item, index));

  // Text entries stay as written; any other entry gives the locators it holds. `["src/a.ts", 3]` is a file and its line.
  const entries = (Array.isArray(parsed.evidence) ? parsed.evidence : []).map((e: unknown) => (Array.isArray(e) && /^L?\d+(?:-L?\d+)?$/.test(String(e[1])) ? { file: e[0], line: e.slice(1) } : e));
  const canonicalEvidence = entries.flat(Infinity).flatMap((e: unknown) => (typeof e === "string" ? [e] : harvestGrounded([e])));
  const evidence = canonicalEvidence.length ? canonicalEvidence : harvestGrounded([parsed, findings, markdown.replace(BLOCK_RE, "")], TOP_LEVEL_EVIDENCE_CAP);

  return { summary, findings, evidence };
}

function normalizeFinding(item: unknown, index: number): Finding {
  if (item && typeof item === "object" && !Array.isArray(item)) {
    const obj = item as Record<string, unknown>;
    const id = pickString(obj, ["id", "key", "name", "title"]) || `finding-${index + 1}`;
    const classification = normalizeClassification(pickString(obj, ["classification", "class", "kind", "status"]));
    const severity = normalizeSeverity(pickString(obj, ["severity", "priority", "level", "rank", "rating"]));
    const explicit = harvestGrounded([Object.fromEntries(Object.entries(obj).filter(([k]) => FINDING_EVIDENCE_KEYS.includes(k) || LINE_KEY_RE.test(k)))], PER_FINDING_EVIDENCE_CAP);
    const evidence = explicit.length ? explicit : harvestGrounded([obj], PER_FINDING_EVIDENCE_CAP);
    return { id, classification: classification ?? "unknown", severity, evidence };
  }
  const text = String(item ?? "");
  return {
    id: `finding-${index + 1}`,
    classification: "unknown",
    severity: normalizeSeverity(text.match(SEVERITY_WORD_RE)?.join(" ")),
    evidence: harvestGrounded([text], PER_FINDING_EVIDENCE_CAP),
  };
}

function normalizeClassification(value: string | undefined): FindingClassification | undefined {
  if (!value) return undefined;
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
    // An object with a file is the place `file:line`, or `file:first-last`. What it cites beside
    // that is read too, but not the text it quotes. A line CW cannot make out reads as 0, which is refused.
    const obj = value as Record<string, unknown>;
    const file = pickString(obj, FILE_KEYS) ?? "";
    const lines = Object.entries(obj).filter(([key]) => LINE_KEY_RE.test(key)).map(([, v]) => (v && typeof v === "object" ? Object.values(v) : v)).join(" ").replace(/\[object /g, "0 ").replace(/(\d):\d+/g, "$1").match(/\d+/g)?.sort((a, b) => Number(a) - Number(b)) ?? [];
    const place = [file, [...new Set([lines[0], lines.at(-1)])].filter(Boolean).join("-")].filter(Boolean).join(":");
    const named = isGroundedEvidence(place) && /^\S+$|\.\w+:[\d-]+$/.test(place);
    if (named) acc.push(place);
    const cites = named || isGroundedEvidence(pickString(obj, ["ref", "locator", "location"]));
    for (const [key, item] of Object.entries(obj)) if (!(named && String(item).trim() === file) && !(cites && QUOTE_KEY_RE.test(key))) collect(item, acc, bare);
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
