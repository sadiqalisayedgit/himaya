/**
 * Guard's red-line names, as written in `guard_ignore:` (docs/DECISIONS.md). `PROOF` (Himaya's own
 * tests) and `GUARD` (adding a guard_ignore) protect Guard itself and can never be switched off.
 * No imports: profile.ts reads this list.
 */
export const GUARD_RULES = [
  "DATA-01",
  "DATA-02",
  "SEC-01",
  "SEC-03",
  "PAY-02",
  "AGENT-05",
  "PROMISE",
  "DEPS-04",
  "PROOF",
  "GUARD",
] as const;
export type RuleId = (typeof GUARD_RULES)[number];
export const FIXED_RULES: ReadonlySet<string> = new Set(["PROOF", "GUARD"]);
