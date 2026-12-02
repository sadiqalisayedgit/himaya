/**
 * How a finding was reached (docs/DECISIONS.md: "Fix now needs engine evidence", Dec 2026). The
 * basis decides where a finding is shown, never whether it exists:
 * - repository: something literally in the repository or its lockfile (a committed key, a pinned
 *   vulnerable version, a config that runs code when the folder is opened);
 * - database: read from the database Himaya built from the app's own migrations in PGlite (a rule,
 *   a privilege, a function's rights); the fact is certain, whether it was intended is the owner's;
 * - code: traced through the code (syntax tree, imports, data flow); a guard written in a form the
 *   engine doesn't know can be missed;
 * - pattern: the text of one line or phrase matched, with nothing traced behind it.
 */
export type Basis = "repository" | "database" | "code" | "pattern";

const BY_CHECK: Record<string, Basis> = {
  "SEC-02": "repository",
  "DEPS-01": "repository",
  "DEPS-02": "repository",
  "DEPS-03": "repository",
  "DEPS-04": "repository",
  "AGENT-01": "repository",
  "AGENT-02": "repository",
  "AGENT-03": "repository",
  "AGENT-05": "repository",
  "HARD-01": "repository",
  "HARD-04": "repository",
  "HARD-09": "repository",
  "DATA-01": "database",
  "DATA-02": "database",
  "DATA-03": "database",
  "DATA-04": "database",
  "DATA-05": "database",
  "DATA-06": "database",
  "DATA-07": "database",
  "HARD-08": "pattern",
};

/** The usual basis of a check's findings; a check that mixes kinds says so per finding. */
export function basisOf(checkId: string): Basis {
  return BY_CHECK[checkId] ?? "code";
}
