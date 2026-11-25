/**
 * Promise changes on a branch are reported first (docs/PROMISES.md: safety rules), the same way
 * ignore-list changes are: compared with himaya.md on the default branch, through read-only git.
 * Only ids, kinds and parameters are compared; the owner's sentence is never read.
 */
import { git } from "../engine/git.js";
import { parseProfile } from "../engine/profile.js";
import { parsePromises, type PromiseSpec } from "./schema.js";

const DEFAULT_BRANCHES = ["origin/HEAD", "origin/main", "main", "origin/master", "master"];

function specKey(p: PromiseSpec): string {
  return JSON.stringify(p);
}

/** himaya.md as it is on the default branch, or null when there's no git history to compare. */
export function defaultBranchProfile(root: string): string | null {
  for (const ref of DEFAULT_BRANCHES) {
    const text = git(root, "show", [`${ref}:./himaya.md`], 2_000_000);
    if (text !== null) return text;
  }
  return null;
}

export function promiseChanges(root: string, current: readonly unknown[]): string[] {
  const baseText = defaultBranchProfile(root);
  if (baseText === null) return [];
  const before = parsePromises(parseProfile(baseText).promises).promises;
  const after = parsePromises(current).promises;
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
  return out;
}
