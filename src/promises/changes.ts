/**
 * Promise changes on a branch are reported first (docs/PROMISES.md: safety rules), the same way
 * ignore-list changes are: compared with himaya.md on the default branch, through read-only git.
 * Only ids, kinds and parameters are compared (never the owner's sentence), plus the profile
 * settings the grids depend on.
 */
import { git } from "../engine/git.js";
import { parseProfile, type Profile } from "../engine/profile.js";
import { parsePromises, type PromiseSpec } from "./schema.js";

const DEFAULT_BRANCHES = ["origin/HEAD", "origin/main", "main", "origin/master", "master"];

function specKey(p: PromiseSpec): string {
  return JSON.stringify(p);
}

/** himaya.md as it is on the default branch, or null when there's no git history to compare. */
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
  for (const sha of new Set(listed.split("\n").filter((l) => /^[0-9a-f]{40}$/.test(l)))) {
    const text = git(root, "show", [`${sha}:./himaya.md`], 2_000_000);
    if (text !== null) return text;
  }
  return null;
}

export function promiseChanges(root: string, current: Profile): string[] {
  const baseText = defaultBranchProfile(root);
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
  for (const key of ["sensitiveTables", "publicTables"] as const)
    if (stable([...base[key]].sort()) !== stable([...current[key]].sort()))
      out.push(
        `The list of ${key === "sensitiveTables" ? "sensitive" : "public"} tables was changed on this branch.`,
      );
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
