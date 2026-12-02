/**
 * Merging deep-mode findings and universal-loop results into one report (docs/UNIVERSAL.md: "How
 * it relates to deep mode"): a universal result that is the same problem as a deep finding is shown
 * once, under the deep finding, whose label (Deep-checked) wins. Labels are never upgraded: a lead
 * that wasn't reproduced stays an unconfirmed lead unless a deep check found the same thing, and
 * then it is simply not counted twice.
 *
 * Merging hides a line from its own section, so it errs towards keeping results apart: showing one
 * problem twice is better than hiding a different one.
 */
import type { Finding } from "../engine/finding.js";
import type { LeadResult } from "./gate.js";

export type Rank = "Fix now" | "Needs your answer" | "Worth a look" | "Later";

export type DeepItem = {
  checkId: string;
  title: string;
  file: string;
  line: number;
  /** The last line of the finding's code, when the check knows it. */
  endLine?: number;
  severity: Finding["severity"];
  rank: Rank;
};

export type MergedReport = {
  /** Deep findings, each with the universal results that found the same problem, Fix now first. */
  deep: { item: DeepItem; alsoByRunning: LeadResult[] }[];
  /** Universal results that no deep finding covers. */
  results: LeadResult[];
};

/** How close two reports of the same problem can be, in lines, when they agree on what it is. */
const NEARBY_LINES = 5;

/**
 * The check family a lead's free-text family names, if any (`INJ-01`, "injection", "row security").
 * Database-rule words come first: "RLS policy in a SQL migration" is a database rule, not SQL
 * injection.
 */
export function familyPrefix(family: string): string | null {
  const f = family.toLowerCase();
  const id = /\b(sec|data|access|inj|pay|hard|ai|agent|deps)-\d{2}\b/.exec(f);
  if (id?.[1]) return id[1].toUpperCase();
  const words: [RegExp, string][] = [
    [
      /\b(row[- ]level security|row security|rls|polic(y|ies)|database rules?|storage|buckets?|security definer|own (role|plan|balance)|role column|privilege escalation)\b/,
      "DATA",
    ],
    [/\b(payments?|price|prices|refunds?|webhooks?|checkout)\b/, "PAY"],
    [/\b(secrets?|api keys?|keys? leak\w*|tokens?|credentials?|leaked keys?)\b/, "SEC"],
    [/\b(prompt injection|prompts?|llm|ai|model output|language model)\b/, "AI"],
    // Hardening words that would otherwise read as their target ("no rate limit on login").
    [/\b(rate limit\w*|throttl\w*|brute force|csrf|csp|cors)\b/, "HARD"],
    [
      /\b(inject\w*|xss|cross-site scripting|sql|command|shell|ssrf|request forgery|path traversal)\b/,
      "INJ",
    ],
    [
      /\b(access control|authori[sz]\w*|authenticat\w*|idor|ownership|admin|login|log in|open redirect|redirect)\b/,
      "ACCESS",
    ],
    [
      /\b(headers?|cookies?|crypto\w*|random\w*|logging|logs?|validation|upload size|timeouts?)\b/,
      "HARD",
    ],
    [/\b(dependenc\w*|packages?|supply chain)\b/, "DEPS"],
  ];
  for (const [re, prefix] of words) if (re.test(f)) return prefix;
  return null;
}

/**
 * What kind of problem inside a broad check family: INJ-01 covers queries, HTML, commands, fetches
 * and file paths; ACCESS covers missing logins, admin pages, other people's records and redirects.
 */
export function subKind(text: string): string | null {
  const t = text.toLowerCase();
  const kinds: [RegExp, string][] = [
    [/\b(xss|cross-site scripting|html|web page|browsers?|script)\b/, "html"],
    [/\b(sql|database query|query|filter)\b/, "query"],
    [/\b(command|shell|exec)\b/, "shell"],
    [/\b(ssrf|request forgery|request your server makes|fetch)\b/, "fetch"],
    [/\b(path traversal|file path|files?)\b/, "file"],
    [/\b(redirect|fake website)\b/, "redirect"],
    [/\b(idor|another customer's|other users?'?s?|ownership)\b/, "idor"],
    [/\b(admin)\b/, "admin"],
    [/\b(login|logging in|log in|unauthenticated|authenticat\w*)\b/, "login"],
  ];
  return kinds.find(([re]) => re.test(t))?.[1] ?? null;
}

function samePlace(item: DeepItem, r: LeadResult): boolean {
  if (item.file !== r.lead.file) return false;
  // A family Himaya can't read is never merged: it stays in its own section.
  const prefix = familyPrefix(r.lead.family);
  if (prefix === null || !item.checkId.startsWith(`${prefix}-`)) return false;
  const line = r.lead.line;
  const nearby =
    Math.abs(item.line - line) <= NEARBY_LINES ||
    (item.endLine !== undefined && line >= item.line && line <= item.endLine);
  // Named the exact check: nearby is enough.
  const named = /\b[a-z]+-\d{2}\b/i.exec(r.lead.family)?.[0].toUpperCase();
  if (named) return named === item.checkId && nearby;
  // Otherwise both must say the same kind of problem; if either can't be told, only the same line.
  const lk = subKind(r.lead.family);
  const dk = subKind(item.title);
  if (lk && dk) return lk === dk && nearby;
  return item.line === line;
}

const RANK_ORDER: Rank[] = ["Fix now", "Needs your answer", "Worth a look", "Later"];

export function mergeResults(
  deep: readonly DeepItem[],
  results: readonly LeadResult[],
): MergedReport {
  const merged = [...deep]
    .sort((a, b) => RANK_ORDER.indexOf(a.rank) - RANK_ORDER.indexOf(b.rank))
    .map((item) => ({ item, alsoByRunning: [] as LeadResult[] }));
  const rest: LeadResult[] = [];
  for (const r of results) {
    const hit = merged.find((m) => samePlace(m.item, r));
    if (hit) hit.alsoByRunning.push(r);
    else rest.push(r);
  }
  return { deep: merged, results: rest };
}

/** Findings as plain items, each with the group the deep report ranked it in. */
export function deepItems(findings: readonly Finding[], rank: Rank): DeepItem[] {
  return findings.map((f) => ({
    checkId: f.checkId,
    title: f.title,
    file: f.location.file,
    line: f.location.line,
    ...(f.location.endLine !== undefined ? { endLine: f.location.endLine } : {}),
    severity: f.severity,
    rank,
  }));
}

/** Every finding a deep scan ranked, in its group. */
export function rankedDeepItems(ranked: {
  fixNow: readonly { findings: readonly Finding[] }[];
  needsAnswer: readonly { findings: readonly Finding[] }[];
  worthALook: readonly { findings: readonly Finding[] }[];
  later: readonly { findings: readonly Finding[] }[];
}): DeepItem[] {
  const of = (items: readonly { findings: readonly Finding[] }[]) =>
    items.flatMap((i) => i.findings);
  return [
    ...deepItems(of(ranked.fixNow), "Fix now"),
    ...deepItems(of(ranked.needsAnswer), "Needs your answer"),
    ...deepItems(of(ranked.worthALook), "Worth a look"),
    ...deepItems(of(ranked.later), "Later"),
  ];
}
