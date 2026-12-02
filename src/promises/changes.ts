/**
 * Promise changes on a branch are reported first (docs/PROMISES.md: safety rules), the same way
 * ignore-list changes are: compared with himaya.md on the default branch, through read-only git.
 * Only ids, kinds and parameters are compared (never the owner's sentence), plus the profile
 * settings the grids depend on.
 */
import { git } from "../engine/git.js";
import { parseProfile, type Profile } from "../engine/profile.js";
import { parsePromises, type PromiseSpec } from "./schema.js";
import { REPORT_TEXT } from "../copy/report.js";
import { oneLine } from "../engine/text.js";

const DEFAULT_BRANCHES = ["origin/HEAD", "origin/main", "main", "origin/master", "master"];

function specKey(p: PromiseSpec): string {
  return JSON.stringify(p);
}

/**
 * himaya.md as it is on the default branch; "" when a default branch exists without one (so a
 * branch that adds himaya.md reports everything in it as new); null when there's no git history
 * or no default branch to compare with.
 */
export function defaultBranchProfile(root: string): string | null {
  // One call finds which default-branch names exist, in order of preference (and fails at once
  // outside a git repository), instead of trying each name with its own `show`.
  const listed = git(root, "rev-list", [
    "--no-walk=unsorted",
    "--ignore-missing",
    ...DEFAULT_BRANCHES,
    "--",
  ]);
  if (listed === null) return null;
  const shas = new Set(listed.split("\n").filter((l) => /^[0-9a-f]{40}$/.test(l)));
  for (const sha of shas) {
    const text = git(root, "show", [`${sha}:./himaya.md`], 2_000_000);
    if (text !== null) return text;
  }
  return shas.size ? "" : null;
}

/** `baseText` is himaya.md on the default branch (from `defaultBranchProfile`); null skips. */
export function promiseChanges(baseText: string | null, current: Profile): string[] {
  if (baseText === null) return [];
  const base = parseProfile(baseText);
  const before = parsePromises(base.promises).promises;
  const after = parsePromises(current.promises).promises;
  const out: string[] = [];
  for (const p of after) {
    const old = before.find((b) => b.id === p.id);
    if (!old) out.push(`A promise was added on this branch: ${p.id}.`);
    else if (specKey(old) !== specKey(p))
      out.push(`A promise was changed on this branch: ${p.id}.`);
  }
  for (const b of before)
    if (!after.some((p) => p.id === b.id))
      out.push(`A promise was removed on this branch: ${b.id}.`);
  // Settings the promise grids depend on: changing them can weaken a promise without touching it.
  if (stable(base.roleMembership) !== stable(current.roleMembership))
    out.push("How Himaya tells who has which role (role_membership) was changed on this branch.");
  if (stable(base.seed) !== stable(current.seed))
    out.push("The test values Himaya uses for promises (seed) were changed on this branch.");
  // sensitive_tables and public_tables changes are reported with the ignore list (ignoreChanges).
  return out;
}

/** JSON with sorted keys, so key order alone never counts as a change. */
function stable(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b)))
      : x,
  );
}

/**
 * Profile settings that switch a check off or downgrade it for named things (CHECKS.md: "Not a
 * finding when"). Changing one on a branch weakens Himaya just as an ignore does.
 */
const SWITCHES: { key: keyof Profile; name: string }[] = [
  { key: "accessGate", name: "access_gate" },
  { key: "intentionallyPublic", name: "intentionally_public" },
  { key: "publicTables", name: "public_tables" },
  { key: "publicWriteTables", name: "public_write_tables" },
  { key: "sharedTables", name: "shared_tables" },
  { key: "publicBuckets", name: "public_buckets" },
  { key: "publicFiles", name: "public_files" },
  { key: "publicAi", name: "public_ai" },
  { key: "publicChannels", name: "public_channels" },
  { key: "allowedPackages", name: "allowed_packages" },
  { key: "allowedExtensions", name: "allowed_extensions" },
  { key: "approvedProxies", name: "approved_proxies" },
  { key: "intentionalDefinerFunctions", name: "intentional_definer_functions" },
  { key: "protectedColumns", name: "protected_columns" },
  { key: "sensitiveTables", name: "sensitive_tables" },
  { key: "repo", name: "repo" },
];

/** Lists compare as sets: order alone never counts as a change. */
function sortedStable(v: unknown): string {
  return stable(Array.isArray(v) ? v.map((x) => stable(x)).sort() : (v ?? null));
}

const ignoreKey = (e: Profile["ignore"][number]): string =>
  JSON.stringify([e.check, e.id ?? null, e.file ?? null]);

/**
 * Ignore-list changes on this branch (ARCHITECTURE: Engine output the agent can't hide): every
 * added, removed or re-reasoned ignore, and every Guard red line switched off or back on. Reported
 * first in every format, so an agent can't quietly ignore its way past a finding.
 */
export function ignoreChanges(baseText: string | null, current: Profile): string[] {
  if (baseText === null) return [];
  const base = parseProfile(baseText);
  const lines: string[] = [];
  let added = 0;
  // Text from himaya.md: one line, capped, so it can't forge report lines.
  const what = (e: Profile["ignore"][number]) =>
    REPORT_TEXT.ignoreWhat(
      e.check,
      e.file === undefined ? undefined : oneLine(e.file, 120),
      e.id === undefined ? undefined : oneLine(e.id, 80),
    );
  const before = new Map(base.ignore.map((e) => [ignoreKey(e), e] as const));
  const after = new Map(current.ignore.map((e) => [ignoreKey(e), e] as const));
  for (const [key, e] of after) {
    const old = before.get(key);
    if (!old) {
      added++;
      lines.push(REPORT_TEXT.ignoreAdded(what(e)));
    } else if (old.reason !== e.reason) lines.push(REPORT_TEXT.ignoreReasonChanged(what(e)));
  }
  for (const [key, e] of before)
    if (!after.has(key)) lines.push(REPORT_TEXT.ignoreRemoved(what(e)));
  const rulesBefore = new Map(base.guardIgnore.map((g) => [g.rule, g.reason] as const));
  const rulesAfter = new Map(current.guardIgnore.map((g) => [g.rule, g.reason] as const));
  for (const [rule, reason] of rulesAfter) {
    const old = rulesBefore.get(rule);
    if (old === undefined) {
      added++;
      lines.push(REPORT_TEXT.guardIgnoreAdded(rule));
    } else if (old !== reason) lines.push(REPORT_TEXT.guardIgnoreReasonChanged(rule));
  }
  for (const rule of rulesBefore.keys())
    if (!rulesAfter.has(rule)) lines.push(REPORT_TEXT.guardIgnoreRemoved(rule));
  // Answers to database questions: an "intended" answer takes a finding out of everything that
  // blocks, so each new or changed answer is named, like an ignore.
  const answersBefore = new Map(base.answers.map((a) => [a.id, a] as const));
  for (const a of current.answers) {
    const old = answersBefore.get(a.id);
    if (!old) {
      if (a.intended) added++;
      lines.push(REPORT_TEXT.answerAdded(oneLine(a.id, 80), a.intended));
    } else if (old.intended !== a.intended || old.reason !== a.reason || old.rule !== a.rule)
      lines.push(REPORT_TEXT.answerChanged(oneLine(a.id, 80), a.intended));
  }
  for (const a of base.answers)
    if (!current.answers.some((x) => x.id === a.id))
      lines.push(REPORT_TEXT.answerRemoved(oneLine(a.id, 80)));
  for (const { key, name } of SWITCHES)
    if (sortedStable(base[key]) !== sortedStable(current[key]))
      lines.push(REPORT_TEXT.switchChanged(name));
  if (!lines.length) return [];
  return [REPORT_TEXT.ignoreHeadline(added, lines.length - added), ...lines];
}

/**
 * "Intended" answers that aren't on the default branch exactly as they are here: their findings
 * are treated like ignores new on this branch (no SARIF suppression; the gate names them).
 */
export function newIntendedAnswers(baseText: string | null, current: Profile): Set<string> {
  if (baseText === null) return new Set();
  const base = parseProfile(baseText);
  const known = new Set(
    base.answers.filter((a) => a.intended).map((a) => `${a.id}\n${a.reason}\n${a.rule ?? ""}`),
  );
  return new Set(
    current.answers
      .filter((a) => a.intended && !known.has(`${a.id}\n${a.reason}\n${a.rule ?? ""}`))
      .map((a) => a.id),
  );
}

/**
 * Ignore entries that aren't on the default branch exactly as they are here (new, or with a new
 * reason). Their findings get no SARIF suppression and the gate names them, until M10's
 * protected-files check has a human approve them. Null base: nothing to compare, none are new.
 */
export function newIgnoreEntries(
  baseText: string | null,
  current: Profile,
): Set<Profile["ignore"][number]> {
  if (baseText === null) return new Set();
  const base = parseProfile(baseText);
  const known = new Set(base.ignore.map((e) => `${ignoreKey(e)}\n${e.reason}`));
  return new Set(current.ignore.filter((e) => !known.has(`${ignoreKey(e)}\n${e.reason}`)));
}
