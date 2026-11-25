/**
 * `himaya diff [base] [head]`: both sides built through read-only git (or the working tree for
 * head), their access maps computed the same way, and only the differences reported.
 */
import { accessMap, openSide, tableFingerprints } from "./accessmap.js";
import { compareMaps, type Change } from "./compare.js";
import {
  mergeBase,
  resolveCommit,
  snapshotAt,
  snapshotWorkingTree,
  type Snapshot,
} from "./snapshot.js";
import { hasHistory } from "../history/git.js";

export class DiffRefused extends Error {}

export type DiffResult = {
  changes: Change[];
  unknown: string[];
  base: string;
  head: string;
  ms: number;
};

const DEFAULT_BASES = ["origin/HEAD", "origin/main", "main", "origin/master", "master"];

/** Base defaults to the merge base with the default branch; head defaults to the working tree. */
export async function consequenceDiff(
  root: string,
  baseRef?: string,
  headRef?: string,
): Promise<DiffResult> {
  const started = Date.now();
  if (!hasHistory(root))
    throw new DiffRefused("The consequence diff needs git history, and this folder has none.");
  const base = baseRef
    ? resolveCommit(root, baseRef)
    : (DEFAULT_BASES.map((b) => mergeBase(root, b)).find((x) => x !== null) ?? null);
  if (!base)
    throw new DiffRefused(`Himaya couldn't find the base ${baseRef ?? "branch"} to compare with.`);
  const head = headRef ? resolveCommit(root, headRef) : null;
  if (headRef && !head) throw new DiffRefused(`Himaya couldn't find ${headRef}.`);
  const sides: Snapshot[] = [];
  try {
    sides.push(await snapshotAt(root, base));
    sides.push(head ? await snapshotAt(root, head) : snapshotWorkingTree(root));
    const [b, h] = sides;
    if (!b || !h) throw new DiffRefused("Himaya couldn't read both sides.");
    const left = await openSide(b.dir);
    const right = await openSide(h.dir).catch(async (e: unknown) => {
      await left.dispose();
      throw e;
    });
    let before;
    let after;
    try {
      // Only tables whose rules (or anything their rules could depend on) changed are tried.
      const fl = left.schema
        ? tableFingerprints(left.schema, left.profileText)
        : new Map<string, string>();
      const fr = right.schema
        ? tableFingerprints(right.schema, right.profileText)
        : new Map<string, string>();
      const changed = new Set([...fl.keys(), ...fr.keys()].filter((t) => fl.get(t) !== fr.get(t)));
      before = await accessMap(left, changed);
      after = await accessMap(right, changed);
    } finally {
      await left.dispose();
      await right.dispose();
    }
    const unknown = Object.entries(after.unknown)
      .filter(([t, why]) => before.unknown[t] !== why)
      .map(([t, why]) => `Himaya couldn't check \`${t}\` on this side: ${why}`);
    return {
      changes: compareMaps(before, after),
      unknown,
      base: base.slice(0, 7),
      head: head ? head.slice(0, 7) : "working tree",
      ms: Date.now() - started,
    };
  } finally {
    for (const s of sides) s.dispose();
  }
}
