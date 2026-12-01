/**
 * `himaya diff [base] [head]`: both sides built through read-only git (or the working tree for
 * head), their access maps computed the same way, and only the differences reported.
 */
import { accessMap, openSide, tableFingerprints } from "./accessmap.js";
import { compareMaps, ident, type Change } from "./compare.js";
import {
  mergeBase,
  resolveCommit,
  snapshotAt,
  snapshotWorkingTree,
  type Snapshot,
} from "./snapshot.js";
import { hasHistory, historyGit } from "../history/git.js";
import { readFileSync } from "node:fs";
import { walkProject } from "../engine/files.js";
import { sha256 } from "../engine/hash.js";

export class DiffRefused extends Error {}

const DATABASE_FILES = /^supabase\/migrations\/|(^|\/)himaya\.md$/;
/** Code exposure also depends on himaya.md (tripwire lures, profile) and env files. */
const CODE_FILES = /^(?!supabase\/migrations\/)/;

/** Whether the files matching `which` are identical in two snapshot folders. */
function sameFiles(a: string, b: string, which: RegExp): boolean {
  const list = (dir: string) =>
    walkProject(dir)
      .files.filter((f) => which.test(f.path))
      .map((f) => `${f.path}\u0000${sha256(readFileSync(f.abs))}`)
      .sort()
      .join("\n");
  return list(a) === list(b);
}

export type DiffResult = {
  changes: Change[];
  unknown: string[];
  base: string;
  head: string;
  ms: number;
};

const DEFAULT_BASES = ["origin/HEAD", "origin/main", "main", "origin/master", "master"];

/**
 * Where this branch left the default branch (the merge base), or null without one. Three git calls:
 * which default names exist (in order of preference), HEAD's history, and the base's history.
 */
export function defaultBaseCommit(root: string): string | null {
  const listed = historyGit(root, "rev-list", [
    "--no-walk=unsorted",
    "--ignore-missing",
    ...DEFAULT_BASES,
    "--",
  ]);
  const first = (listed ?? "").split("\n").find((l) => /^[0-9a-f]{40}$/.test(l));
  if (!first) return null;
  const ancestors = new Set((historyGit(root, "rev-list", [first, "--"]) ?? "").split("\n"));
  const head = (historyGit(root, "rev-list", ["HEAD", "--"]) ?? "").split("\n");
  return head.find((c) => ancestors.has(c)) ?? null;
}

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
    // Each half is compared only when its files differ between the sides: identical migrations
    // and himaya.md can't change database access, identical code can't change code exposure.
    const parts = {
      database: !sameFiles(b.dir, h.dir, DATABASE_FILES),
      code: !sameFiles(b.dir, h.dir, CODE_FILES),
    };
    const left = await openSide(b.dir, parts.database);
    const right = await openSide(h.dir, parts.database).catch(async (e: unknown) => {
      await left.dispose();
      throw e;
    });
    let before;
    let after;
    try {
      // Only tables whose rules (or anything their rules could depend on) changed are tried.
      const fl = left.schema
        ? await tableFingerprints(left.schema, left.profileText)
        : new Map<string, string>();
      const fr = right.schema
        ? await tableFingerprints(right.schema, right.profileText)
        : new Map<string, string>();
      const changed = new Set([...fl.keys(), ...fr.keys()].filter((t) => fl.get(t) !== fr.get(t)));
      before = await accessMap(left, changed, parts);
      after = await accessMap(right, changed, parts);
    } finally {
      await left.dispose();
      await right.dispose();
    }
    // Every changed table Himaya couldn't check on either side is said, never hidden.
    const unknown = [...new Set([...Object.keys(before.unknown), ...Object.keys(after.unknown)])]
      .sort()
      .map((t) => {
        const why = after.unknown[t] ?? before.unknown[t] ?? "";
        const side =
          t in after.unknown
            ? t in before.unknown
              ? "on either side"
              : "after this change"
            : "before this change";
        // The name and the database's reason come from the project: nothing Markdown can act on.
        const reason = why.replace(/[`[\]()<>]/g, "'");
        return `Himaya couldn't check \`${ident(t)}\` ${side}, so it can't say what changed there: ${reason}`;
      });
    if (b.truncated || h.truncated)
      unknown.push(
        "This app has more files than Himaya compares (3,000), so some code wasn't compared.",
      );
    if (before.codeError || after.codeError)
      unknown.push(
        "Himaya's code checks couldn't run on one side, so code changes weren't compared.",
      );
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
