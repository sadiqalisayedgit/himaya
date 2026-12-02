/**
 * Ranking (ARCHITECTURE: Ranking): score = severity × exposure × data × confidence, grouped by
 * check, with promises first on ties and then the harm order.
 *
 * Where an item is shown depends on how it was reached (docs/DECISIONS.md, Dec 2026):
 * - Fix now: facts in the repository, and anything that breaks a promise the owner confirmed
 *   (including a "not intended" answer). Found by the engine; never called proven.
 * - Needs your answer: database rules with no confirmed promise, asked as a question.
 * - Worth a look: code traces and pattern matches, each with why it isn't Fix now.
 */
import type { Finding } from "./finding.js";
import { CHECK_IDS } from "./checks-list.js";
import type { Answer, IgnoreEntry, Profile } from "./profile.js";
import { shortHash } from "./hash.js";

export const SEVERITY_SCORE = { critical: 100, high: 60, medium: 25, low: 5 } as const;
export const EXPOSURE_FACTOR = {
  public: 1.0,
  authenticated: 0.7,
  admin: 0.4,
  internal: 0.2,
} as const;
export const CONFIDENCE_FACTOR = { certain: 1.0, likely: 0.6 } as const;

export const HARM_ORDER: readonly string[] = [
  // (1) anyone can read or change other people's data
  "DATA-01",
  "ACCESS-05",
  "SEC-03",
  "DATA-04",
  "DATA-02",
  "AI-03",
  "DATA-05",
  "ACCESS-03",
  "DATA-07",
  "DATA-03",
  "HARD-09",
  // (2) money can be taken or the AI turned against you
  "PAY-01",
  "PAY-02",
  "AI-05",
  "AI-01",
  "PAY-03",
  "PAY-05",
  // (3) secrets or the developer's machine exposed
  "SEC-01",
  "SEC-02",
  "AGENT-01",
  "DEPS-04",
  "AGENT-05",
  "AGENT-02",
  // (4) access control and code execution
  "ACCESS-02",
  "INJ-01",
  "AI-02",
  "ACCESS-01",
  "ACCESS-04",
  "HARD-08",
];

function harmIndex(checkId: string): number {
  const i = HARM_ORDER.indexOf(checkId);
  if (i !== -1) return i;
  const table = CHECK_IDS.indexOf(checkId);
  return HARM_ORDER.length + (table === -1 ? CHECK_IDS.length : table);
}

/** `touches` is set by each check: sensitive tables, payments, auth or the developer's machine. */
export function scoreFinding(f: Finding): number {
  const data = f.touches.length > 0 ? 1.5 : 1.0;
  return (
    SEVERITY_SCORE[f.severity] *
    EXPOSURE_FACTOR[f.exposure] *
    data *
    CONFIDENCE_FACTOR[f.confidence]
  );
}

export type Bucket = "fix-now" | "needs-answer" | "worth-a-look";

export type RankedItem = {
  checkId: string;
  score: number;
  findings: Finding[];
  breaksPromise: boolean;
  bucket: Bucket;
};

export type Ranked = {
  /** At most three: repository facts and broken promises (owner answers included). */
  fixNow: RankedItem[];
  /** At most three: database rules the owner hasn't answered yet. */
  needsAnswer: RankedItem[];
  /** At most five: code traces and pattern matches. */
  worthALook: RankedItem[];
  /** Everything else that scores, each still in its bucket. */
  later: RankedItem[];
  ignored: IgnoredFinding[];
};

/** Shown at most, per bucket (CLAUDE.md product rule 6: at most three Fix now items). */
export const BUCKET_LIMIT: Record<Bucket, number> = {
  "fix-now": 3,
  "needs-answer": 3,
  "worth-a-look": 5,
};

/**
 * What the owner answered about: the rule as the engine describes it (its explanation and evidence).
 * A finding ID stays the same when a rule keeps its name but changes what it allows, so an answer
 * also records this, and an "intended" answer counts only while it matches.
 */
export function ruleFingerprint(f: Finding): string {
  // Everything the engine says about the rule: a table made reachable, a column of personal data
  // added or a wider rule all change it, so "intended" is asked again.
  return shortHash(
    [
      f.checkId,
      f.title,
      f.explanation,
      f.evidence.text,
      f.severity,
      f.exposure,
      [...f.touches].sort().join(","),
      f.question ?? "",
    ].join("\n"),
    16,
  );
}

/** The owner's answer to this finding, if any. An "intended" answer must match the rule today. */
export function answerFor(f: Finding, profile: Profile): Answer | null {
  // Answers are for database questions only: nothing else can be answered away.
  if (f.basis !== "database") return null;
  const a = profile.answers.find((x) => x.id === f.id);
  if (!a) return null;
  if (a.intended && a.rule !== ruleFingerprint(f)) return null;
  return a;
}

/** An "intended" answer that was about an earlier version of this rule. */
function staleAnswer(f: Finding, profile: Profile): boolean {
  return (
    f.basis === "database" &&
    profile.answers.some((x) => x.id === f.id && x.intended && x.rule !== ruleFingerprint(f))
  );
}

/** Where a finding belongs, from how it was reached and what the owner has confirmed. */
export function bucketOf(f: Finding, profile: Profile): Bucket {
  if (f.breaksPromises?.length) return "fix-now";
  if (answerFor(f, profile)?.intended === false) return "fix-now";
  if (f.worthALookBecause) return "worth-a-look";
  if (f.basis === "repository") return "fix-now";
  if (f.basis === "database") return "needs-answer";
  return "worth-a-look";
}

export type IgnoredFinding = {
  finding: Finding;
  reason: string;
  entry: IgnoreEntry;
  /** True when the ignore entry isn't on the default branch yet (added or re-reasoned here). */
  newOnBranch?: boolean;
};

/**
 * The ignore entry that matches a finding, if any. A finding that breaks one of the owner's
 * promises is never ignored: a promise can only be changed, never ignored (PROMISES.md).
 */
export function ignoreEntryFor(f: Finding, profile: Profile): IgnoreEntry | null {
  if (f.breaksPromises?.length) return null;
  for (const entry of profile.ignore) {
    if (entry.check !== f.checkId) continue;
    if (entry.id && entry.id !== f.id) continue;
    if (entry.file && entry.file !== f.location.file) continue;
    return entry;
  }
  return null;
}

export function rank(findings: readonly Finding[], profile: Profile): Ranked {
  const ignored: Ranked["ignored"] = [];
  const groups = new Map<string, { bucket: Bucket; checkId: string; list: Finding[] }>();
  for (const found of findings) {
    let f = found;
    const entry = ignoreEntryFor(f, profile);
    if (entry !== null) {
      ignored.push({ finding: f, reason: entry.reason, entry });
      continue;
    }
    // The owner said this rule is intended: listed as their decision, with their reason.
    const answer = answerFor(f, profile);
    if (answer?.intended && !f.breaksPromises?.length) {
      const reason = `You answered that this is intended: ${answer.reason}`;
      ignored.push({ finding: f, reason, entry: { check: f.checkId, id: f.id, reason } });
      continue;
    }
    const bucket = bucketOf(f, profile);
    if (bucket === "needs-answer" && staleAnswer(f, profile)) f = { ...f, answerStale: true };
    const key = `${bucket}|${f.checkId}`;
    const group = groups.get(key) ?? { bucket, checkId: f.checkId, list: [] };
    group.list.push(f);
    groups.set(key, group);
  }
  const items: RankedItem[] = [...groups.values()].map(({ bucket, checkId, list }) => {
    const sorted = [...list].sort((a, b) => scoreFinding(b) - scoreFinding(a));
    return {
      checkId,
      findings: sorted,
      score: Math.round(Math.max(...sorted.map((f) => scoreFinding(f))) * 100) / 100,
      breaksPromise: sorted.some((f) => (f.breaksPromises?.length ?? 0) > 0),
      bucket,
    };
  });
  items.sort(
    (a, b) =>
      b.score - a.score ||
      Number(b.breaksPromise) - Number(a.breaksPromise) ||
      harmIndex(a.checkId) - harmIndex(b.checkId),
  );
  const top = (bucket: Bucket) =>
    items.filter((i) => i.bucket === bucket && i.score >= 40).slice(0, BUCKET_LIMIT[bucket]);
  const fixNow = top("fix-now");
  const needsAnswer = top("needs-answer");
  const worthALook = top("worth-a-look");
  const shown = new Set([...fixNow, ...needsAnswer, ...worthALook]);
  return {
    fixNow,
    needsAnswer,
    worthALook,
    later: items.filter((i) => !shown.has(i) && i.score > 0),
    ignored,
  };
}
