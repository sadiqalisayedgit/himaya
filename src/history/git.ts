/**
 * The time machine's git: only `rev-list`, `log` and `show`, read-only, through the engine's safe
 * runner (fixed argument arrays, no shell, no hooks, no text converters). Nothing here checks out,
 * stashes or changes the working tree (docs/ARCHITECTURE.md: Exposure time machine).
 */
import { git, gitAsync } from "../engine/git.js";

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
