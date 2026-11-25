/**
 * "Open for N days (since 3 Oct)" on data and secrets Fix now items: when the line a finding
 * points at was last changed, from read-only `git log -L` (no patch printed). Ranking is unchanged.
 */
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { historyGit } from "./git.js";

export type OpenFor = { since: string; days: number };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function openSince(
  root: string,
  file: string,
  line: number,
  now = new Date(),
): OpenFor | null {
  if (!Number.isInteger(line) || line < 1 || file.startsWith("/") || file.includes("\n"))
    return null;
  // The line number is from the working tree; git knows only committed files.
  const committed = historyGit(root, "show", [`HEAD:${file}`], 5_000_000);
  const path = join(root, file);
  const current = existsSync(path) && lstatSync(path).isFile() ? readFileSync(path, "utf8") : null;
  if (committed === null || committed !== current) return null;
  const out = historyGit(root, "log", [
    "-s",
    "--no-show-signature",
    "--format=%ct",
    `-L${line},${line}:${file}`,
  ]);
  // Newest first: the line's current content dates from its most recent change.
  const newest = (out ?? "")
    .split("\n")
    .filter((l) => /^\d+$/.test(l))
    .map(Number)[0];
  if (newest === undefined) return null;
  const d = new Date(newest * 1000);
  return {
    since: `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()] ?? ""}`,
    days: Math.max(0, Math.floor((now.getTime() / 1000 - newest) / 86_400)),
  };
}
