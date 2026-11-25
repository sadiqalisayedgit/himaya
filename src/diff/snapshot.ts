/**
 * A project as it was at a commit, copied into a temporary folder through read-only git
 * (`show <commit>:<path>` only), or as it is now in the working tree. Only the files Himaya's
 * access map reads are copied: migrations, himaya.md, package.json, env and config, and code.
 */
import { cpSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { historyGit } from "../history/git.js";
import { walkProject } from "../engine/files.js";

export const SNAPSHOT_FILES =
  /((^|\/)(himaya\.md|package\.json|\.env[^/]*|next\.config\.[a-z]+|\.gitignore|tsconfig\.json)|^\.himaya\/tripwires\.json|^supabase\/migrations\/[^/]+\.sql|\.(tsx?|jsx?|mjs|cjs))$/;
const SKIP = /(^|\/)(node_modules|\.next|dist|build|out|coverage|\.git)(\/|$)/;
const REF = /^[0-9A-Za-z._/-]{1,200}$/;
const MAX_FILES = 3000;

export type Snapshot = { dir: string; dispose: () => void };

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

/** Copies the relevant files of `commit` into a temporary folder. */
export function snapshotAt(root: string, commit: string): Snapshot {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("A snapshot needs a full commit id.");
  const dir = mkdtempSync(join(tmpdir(), "himaya-snapshot-"));
  let n = 0;
  const walk = (prefix: string) => {
    const listing = historyGit(root, "show", [`${commit}:${prefix}`]);
    if (listing === null) return;
    for (const name of listing.split("\n").slice(2)) {
      if (!name || name.includes("\0") || name === "../" || name === "./") continue;
      const path = prefix + name;
      if (SKIP.test(path)) continue;
      if (name.endsWith("/")) walk(path);
      else if (SNAPSHOT_FILES.test(path) && n++ < MAX_FILES) {
        const text = historyGit(root, "show", [`${commit}:${path}`], 5_000_000);
        const dest = join(dir, path);
        if (text === null || !dest.startsWith(dir + "/")) continue;
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, text);
      }
    }
  };
  walk("");
  return { dir, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Copies the relevant files of the working tree (read only; links are never followed). */
export function snapshotWorkingTree(root: string): Snapshot {
  const dir = mkdtempSync(join(tmpdir(), "himaya-snapshot-"));
  let n = 0;
  for (const f of walkProject(root).files) {
    if (!SNAPSHOT_FILES.test(f.path) || SKIP.test(f.path) || f.tooLarge || n++ >= MAX_FILES)
      continue;
    if (lstatSync(f.abs).isSymbolicLink()) continue;
    const dest = join(dir, f.path);
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(f.abs, dest);
  }
  return { dir, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}
