/**
 * A project as it was at a commit, copied into a temporary folder through read-only git
 * (`show <commit>:<path>` only), or as it is now in the working tree. Only the files Himaya's
 * access map reads are copied: migrations, himaya.md, package.json, env and config, and code.
 */
import { createHash } from "node:crypto";
import {
  cpSync,
  readFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { blobsAsync, historyGit, historyShowAsync } from "../history/git.js";
import { pooled } from "../engine/pool.js";
import { readLog } from "../history/replay.js";
import { walkProject } from "../engine/files.js";

export const SNAPSHOT_FILES =
  /((^|\/)(himaya\.md|package\.json|\.env[^/]*|next\.config\.[a-z]+|\.gitignore|tsconfig\.json)|^\.himaya\/tripwires\.json|^supabase\/migrations\/[^/]+\.sql|\.(tsx?|jsx?|mjs|cjs))$/;
const SKIP = /(^|\/)(node_modules|\.next|dist|build|out|coverage|\.git)(\/|$)/;
const REF = /^[0-9A-Za-z._/-]{1,200}$/;
const MAX_FILES = 3000;

export type Snapshot = { dir: string; dispose: () => void; truncated?: boolean };

/**
 * The files a snapshot keeps, in the same order on both sides: migrations and himaya.md first,
 * then everything else by path; at most MAX_FILES.
 */
function choose<T extends { path: string }>(
  all: readonly T[],
  everything = false,
): { files: T[]; truncated: boolean } {
  const rank = (p: string) => (/^supabase\/migrations\/|(^|\/)himaya\.md$/.test(p) ? 0 : 1);
  const sorted = all
    .filter((f) => (everything || SNAPSHOT_FILES.test(f.path)) && !SKIP.test(f.path))
    .sort(
      (a, b) => rank(a.path) - rank(b.path) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
    );
  return { files: sorted.slice(0, MAX_FILES), truncated: sorted.length > MAX_FILES };
}

/**
 * Snapshot folders still on disk. They can hold copies of env files, so any left when the process
 * ends (a timeout that exits early) are removed then.
 */
const live = new Set<string>();
process.once("exit", () => {
  for (const d of live) rmSync(d, { recursive: true, force: true });
});
/** Snapshot folders still on disk (tests check none are left after a run). */
export const liveSnapshots = (): string[] => [...live];

function track(dir: string): Snapshot {
  live.add(dir);
  return {
    dir,
    dispose: () => {
      rmSync(dir, { recursive: true, force: true });
      live.delete(dir);
    },
  };
}

/** Resolves a ref (branch, tag, HEAD, sha) to a commit id with read-only git. */
export function resolveCommit(root: string, ref: string): string | null {
  if (!REF.test(ref) || ref.startsWith("-")) return null;
  const out = historyGit(root, "rev-list", ["--max-count=1", ref, "--"]);
  const sha = out?.trim() ?? "";
  return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
}

/** The newest commit on HEAD's history that the base ref also contains (the merge base). */
export function mergeBase(root: string, baseRef: string): string | null {
  const base = resolveCommit(root, baseRef);
  if (!base) return null;
  const ancestors = new Set((historyGit(root, "rev-list", [base, "--"]) ?? "").split("\n"));
  const head = (historyGit(root, "rev-list", ["HEAD", "--"]) ?? "").split("\n");
  return head.find((c) => ancestors.has(c)) ?? null;
}

/** The files at `commit` (path → blob id) when it is on HEAD's first-parent line, else null. */
export function treeFromLog(root: string, commit: string): Map<string, string> | null {
  const tree = new Map<string, string>();
  for (const c of readLog(root)) {
    for (const ch of c.changes) {
      if (ch.blob) tree.set(ch.path, ch.blob);
      else tree.delete(ch.path);
    }
    if (c.sha === commit) return tree;
  }
  return null;
}

/**
 * Copies the relevant files of `commit` into a temporary folder (every tracked file with
 * `everything`, as `verify` needs for the default branch).
 */
export async function snapshotAt(
  root: string,
  commit: string,
  everything = false,
): Promise<Snapshot> {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("A snapshot needs a full commit id.");
  const dir = mkdtempSync(join(tmpdir(), "himaya-snapshot-"));
  // The file list comes from one read of the history (path → blob id along HEAD's first-parent
  // line); a commit off that line falls back to listing its folders.
  const found: { path: string; spec: string }[] = [];
  const tree = treeFromLog(root, commit);
  if (tree) {
    for (const [path, blobId] of tree) found.push({ path, spec: blobId });
  } else {
    const walk = (prefix: string) => {
      const listing = historyGit(root, "show", [`${commit}:${prefix}`]);
      if (listing === null) return;
      for (const name of listing.split("\n").slice(2)) {
        if (!name || name.includes("\0") || name === "../" || name === "./") continue;
        const path = prefix + name;
        if (SKIP.test(path)) continue;
        if (name.endsWith("/")) walk(path);
        else found.push({ path, spec: `${commit}:${path}` });
      }
    };
    walk("");
  }
  const { files, truncated } = choose(found, everything);
  // Files known by blob id are read in one git process; the rest one `show` each.
  const byId = await blobsAsync(
    root,
    files.map((f) => f.spec).filter((spec) => /^[0-9a-f]{40}$/.test(spec)),
  );
  await pooled(
    files.map(({ path, spec }) => async () => {
      const text = byId.has(spec) ? (byId.get(spec) ?? null) : await historyShowAsync(root, spec);
      const dest = join(dir, path);
      if (text === null || !dest.startsWith(dir + "/")) return;
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, text);
    }),
  );
  return { ...track(dir), truncated };
}

/** Copies the relevant files of the working tree (read only; links are never followed). */
export function snapshotWorkingTree(root: string): Snapshot {
  const dir = mkdtempSync(join(tmpdir(), "himaya-snapshot-"));
  const { files, truncated } = choose(walkProject(root).files.filter((f) => !f.tooLarge));
  for (const f of files) {
    if (lstatSync(f.abs).isSymbolicLink()) continue;
    const dest = join(dir, f.path);
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(f.abs, dest);
  }
  return { ...track(dir), truncated };
}

/** Git's id for a file's content ("blob <size>\\0" + bytes, SHA-1), without running git. */
function blobId(content: Buffer): string {
  return createHash("sha1")
    .update(Buffer.concat([Buffer.from(`blob ${content.length}\0`), content]))
    .digest("hex");
}

/**
 * Whether every file the diff reads is the same in the working tree as at `commit` (compared by
 * git's own content ids, read-only). When it is, nothing Himaya compares can have changed.
 */
export function sameAsCommit(root: string, commit: string): boolean {
  const tree = treeFromLog(root, commit);
  if (!tree) return false;
  const atCommit = choose([...tree].map(([path, id]) => ({ path, id }))).files;
  const now = choose(walkProject(root).files.filter((f) => !f.tooLarge)).files;
  if (atCommit.length !== now.length) return false;
  const ids = new Map(atCommit.map((f) => [f.path, f.id]));
  return now.every((f) => ids.get(f.path) === blobId(readFileSync(f.abs)));
}
