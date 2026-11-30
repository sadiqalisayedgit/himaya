/**
 * Ranking (ARCHITECTURE: Ranking): score = severity × exposure × data × confidence, grouped by
 * check, with promises first on ties and then the harm order.
 */
import type { Finding } from "./finding.js";
import { CHECK_IDS } from "./checks-list.js";
import type { IgnoreEntry, Profile } from "./profile.js";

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

export type RankedItem = {
  checkId: string;
  score: number;
  findings: Finding[];
  breaksPromise: boolean;
};

export type Ranked = {
  fixNow: RankedItem[];
  nextUp: RankedItem[];
  later: RankedItem[];
  ignored: IgnoredFinding[];
};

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
  const groups = new Map<string, Finding[]>();
  for (const f of findings) {
    const entry = ignoreEntryFor(f, profile);
    if (entry !== null) {
      ignored.push({ finding: f, reason: entry.reason, entry });
      continue;
    }
    const list = groups.get(f.checkId) ?? [];
    list.push(f);
    groups.set(f.checkId, list);
  }
  const items: RankedItem[] = [...groups].map(([checkId, list]) => {
    const sorted = [...list].sort((a, b) => scoreFinding(b) - scoreFinding(a));
    return {
      checkId,
      findings: sorted,
      score: Math.round(Math.max(...sorted.map((f) => scoreFinding(f))) * 100) / 100,
      breaksPromise: sorted.some((f) => (f.breaksPromises?.length ?? 0) > 0),
    };
  });
  items.sort(
    (a, b) =>
      b.score - a.score ||
      Number(b.breaksPromise) - Number(a.breaksPromise) ||
      harmIndex(a.checkId) - harmIndex(b.checkId),
  );
  const fixNow = items.filter((i) => i.score >= 40).slice(0, 3);
  const rest = items.filter((i) => !fixNow.includes(i));
  return {
    fixNow,
    nextUp: rest.filter((i) => i.score >= 100),
    later: rest.filter((i) => i.score > 0 && i.score < 100),
    ignored,
  };
}
