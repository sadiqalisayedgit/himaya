/* eslint-disable no-control-regex -- rejects control characters in agent-supplied paths */
/**
 * The files agents hand to the engine in universal mode (docs/UNIVERSAL.md): leads, reproductions,
 * fixes and variants. Everything here is untrusted input: validated strictly, size-limited, and
 * rejected whole on any unknown key or bad value.
 */
import { isRecord } from "../engine/configs.js";

export const MAX_FILE_CONTENT = 50_000;
export const MAX_TEXT = 600;
export const MAX_ITEMS = 50;
export const REPRO_DIR = "himaya_repro";

export type Framework = "unittest" | "pytest" | "node:test" | "vitest" | "jest" | "go";
export const FRAMEWORKS: readonly Framework[] = [
  "unittest",
  "pytest",
  "node:test",
  "vitest",
  "jest",
  "go",
];

export type Lead = {
  id: string;
  agent: string;
  file: string;
  line: number;
  claim: string;
  family: string;
  reproduce: string;
};

export type TestFile = {
  lead: string;
  agent: string;
  framework: Framework;
  /** A plain file name; the engine decides where it goes. */
  file: string;
  content: string;
  /** Text that must appear in the output when the test fails for the stated reason. */
  failureMarker: string;
};

export type Reproduction = TestFile;
export type Variant = TestFile;

export type Fix = {
  lead: string;
  agent: string;
  attempt: number;
  files: { path: string; content: string }[];
};

export type Invalid = { ok: false; problems: string[] };
export type Valid<T> = { ok: true; value: T };

const ID = /^[A-Za-z0-9_-]{1,40}$/;
const AGENT = /^[A-Za-z0-9_.:-]{1,60}$/;

const FILE_NAME: Record<Framework, RegExp> = {
  unittest: /^test_[A-Za-z0-9_]{1,60}\.py$/,
  pytest: /^test_[A-Za-z0-9_]{1,60}\.py$/,
  "node:test": /^[A-Za-z0-9_-]{1,60}\.test\.(mjs|cjs|js)$/,
  vitest: /^[A-Za-z0-9_-]{1,60}\.test\.(ts|mts|js|mjs)$/,
  jest: /^[A-Za-z0-9_-]{1,60}\.test\.(ts|js|mjs|cjs)$/,
  go: /^[a-z0-9_]{1,60}_test\.go$/,
};

/** A relative path inside the project: no absolute paths, no "..", no backslashes or control characters. */
export function safeRelativePath(p: string): boolean {
  if (!p || p.length > 300 || p.startsWith("/") || p.includes("\\") || /[\u0000-\u001f]/.test(p))
    return false;
  return p.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");
}

function onlyKeys(
  o: Record<string, unknown>,
  allowed: string[],
  where: string,
  problems: string[],
): void {
  for (const k of Object.keys(o))
    if (!allowed.includes(k)) problems.push(`${where}: unknown field "${k}"`);
}

function str(
  o: Record<string, unknown>,
  key: string,
  where: string,
  problems: string[],
  max = MAX_TEXT,
  re?: RegExp,
): string {
  const v = o[key];
  if (typeof v !== "string" || v.length === 0) {
    problems.push(`${where}: "${key}" must be text`);
    return "";
  }
  if (v.length > max) problems.push(`${where}: "${key}" is too long`);
  if (re && !re.test(v)) problems.push(`${where}: "${key}" has a value that isn't allowed`);
  return v;
}

export function parseLeads(raw: unknown): Valid<Lead[]> | Invalid {
  const problems: string[] = [];
  const list = isRecord(raw) && Array.isArray(raw.leads) ? raw.leads : null;
  if (!list) return { ok: false, problems: ['expected { "leads": [...] }'] };
  if (list.length > MAX_ITEMS)
    return { ok: false, problems: [`at most ${MAX_ITEMS} leads per file`] };
  const leads: Lead[] = [];
  list.forEach((item, i) => {
    const w = `lead ${i + 1}`;
    if (!isRecord(item)) return problems.push(`${w}: must be an object`);
    onlyKeys(item, ["id", "agent", "file", "line", "claim", "family", "reproduce"], w, problems);
    const line = item.line;
    if (typeof line !== "number" || !Number.isInteger(line) || line < 1)
      problems.push(`${w}: "line" must be a positive whole number`);
    const file = str(item, "file", w, problems, 300);
    if (file && !safeRelativePath(file))
      problems.push(`${w}: "file" must be a path inside the project`);
    leads.push({
      id: str(item, "id", w, problems, 40, ID),
      agent: str(item, "agent", w, problems, 60, AGENT),
      file,
      line: typeof line === "number" ? line : 0,
      claim: str(item, "claim", w, problems),
      family: str(item, "family", w, problems, 40),
      reproduce: str(item, "reproduce", w, problems),
    });
    return undefined;
  });
  const ids = leads.map((l) => l.id);
  if (new Set(ids).size !== ids.length) problems.push("lead IDs must be unique");
  return problems.length ? { ok: false, problems } : { ok: true, value: leads };
}

export function parseTestFile(
  raw: unknown,
  kind: "reproduction" | "variant",
): Valid<TestFile> | Invalid {
  const problems: string[] = [];
  if (!isRecord(raw)) return { ok: false, problems: [`${kind}: must be an object`] };
  onlyKeys(raw, ["lead", "agent", "framework", "file", "content", "failureMarker"], kind, problems);
  const framework = raw.framework;
  if (typeof framework !== "string" || !(FRAMEWORKS as readonly string[]).includes(framework)) {
    problems.push(`${kind}: "framework" must be one of ${FRAMEWORKS.join(", ")}`);
  }
  const fw = (FRAMEWORKS as readonly string[]).includes(String(framework))
    ? (framework as Framework)
    : "unittest";
  const value: TestFile = {
    lead: str(raw, "lead", kind, problems, 40, ID),
    agent: str(raw, "agent", kind, problems, 60, AGENT),
    framework: fw,
    file: str(raw, "file", kind, problems, 80, FILE_NAME[fw]),
    content: str(raw, "content", kind, problems, MAX_FILE_CONTENT),
    failureMarker: str(raw, "failureMarker", kind, problems, 200),
  };
  if (value.failureMarker && value.content && !value.content.includes(value.failureMarker)) {
    problems.push(`${kind}: the failure marker must appear in the test's own code`);
  }
  return problems.length ? { ok: false, problems } : { ok: true, value };
}

export function parseFix(raw: unknown): Valid<Fix> | Invalid {
  const problems: string[] = [];
  if (!isRecord(raw)) return { ok: false, problems: ["fix: must be an object"] };
  onlyKeys(raw, ["lead", "agent", "attempt", "files"], "fix", problems);
  const attempt = raw.attempt;
  if (typeof attempt !== "number" || !Number.isInteger(attempt) || attempt < 1 || attempt > 10) {
    problems.push('fix: "attempt" must be 1 to 10');
  }
  const files: Fix["files"] = [];
  if (!Array.isArray(raw.files) || raw.files.length === 0 || raw.files.length > 20) {
    problems.push('fix: "files" must list 1 to 20 changed files');
  } else {
    raw.files.forEach((f, i) => {
      const w = `fix file ${i + 1}`;
      if (!isRecord(f)) return problems.push(`${w}: must be an object`);
      onlyKeys(f, ["path", "content"], w, problems);
      const path = str(f, "path", w, problems, 300);
      if (path && !safeRelativePath(path)) problems.push(`${w}: "path" must be inside the project`);
      const content = typeof f.content === "string" ? f.content : "";
      if (typeof f.content !== "string" || content.length > MAX_FILE_CONTENT * 4)
        problems.push(`${w}: "content" must be text under 200 KB`);
      files.push({ path, content });
      return undefined;
    });
  }
  const value: Fix = {
    lead: str(raw, "lead", "fix", problems, 40, ID),
    agent: str(raw, "agent", "fix", problems, 60, AGENT),
    attempt: typeof attempt === "number" ? attempt : 0,
    files,
  };
  return problems.length ? { ok: false, problems } : { ok: true, value };
}
