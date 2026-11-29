/**
 * The time machine's git: only `rev-list`, `log`, `show` and batched blob reads, read-only, through the engine's safe
 * runner (fixed argument arrays, no shell, no hooks, no text converters). Nothing here checks out,
 * stashes or changes the working tree (docs/ARCHITECTURE.md: Exposure time machine).
 */
import { git, gitAsync, readBlobs, readBlobsAsync } from "../engine/git.js";

export type HistoryCommand = "rev-list" | "log" | "show";
const ALLOWED: ReadonlySet<string> = new Set<HistoryCommand>(["rev-list", "log", "show"]);

export function historyGit(
  root: string,
  command: HistoryCommand,
  args: readonly string[],
  maxBuffer = 200_000_000,
): string | null {
  if (!ALLOWED.has(command)) throw new Error(`git ${String(command)} is not allowed in history`);
  return git(root, command, args, maxBuffer);
}

/** `show` without blocking, for reading many files at once. */
export function historyShowAsync(
  root: string,
  spec: string,
  maxBuffer = 5_000_000,
): Promise<string | null> {
  return gitAsync(root, "show", [spec], maxBuffer);
}

/** Whether this folder has git history at all. */
export function hasHistory(root: string): boolean {
  const head = historyGit(root, "rev-list", ["--max-count=1", "HEAD"]);
  return head !== null && head.trim().length > 0;
}

const SHA = /^[0-9a-f]{40}$/;

/** A blob's content by its object id (never a path the project chose). */
export function blob(root: string, sha: string): string | null {
  if (!SHA.test(sha)) return null;
  return historyGit(root, "show", [sha], 5_000_000);
}

/** Reads every blob in `shas` that `cache` doesn't hold yet, in one git process, into `cache`. */
export function prefetchBlobs(
  root: string,
  shas: Iterable<string>,
  cache: Map<string, string | null>,
): void {
  const missing = [...new Set(shas)].filter((s) => SHA.test(s) && !cache.has(s));
  if (!missing.length) return;
  for (const [sha, text] of readBlobs(root, missing)) cache.set(sha, text);
}

/** Blobs by id, many in one git process, without blocking. */
export function blobsAsync(
  root: string,
  shas: readonly string[],
): Promise<Map<string, string | null>> {
  return readBlobsAsync(
    root,
    shas.filter((s) => SHA.test(s)),
  );
}
