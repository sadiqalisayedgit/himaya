/**
 * "Open for N days (since 3 Oct)" on data and secrets Fix now items: when the line a finding
 * points at was last written, from read-only `git log -L` (no patch printed). Ranking is unchanged.
 */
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
  const out = historyGit(root, "log", ["-s", "--format=%ct", `-L${line},${line}:${file}`]);
  const times = (out ?? "")
    .split("\n")
    .filter((l) => /^\d+$/.test(l))
    .map(Number);
  const oldest = times[times.length - 1];
  if (oldest === undefined) return null;
  const d = new Date(oldest * 1000);
  return {
    since: `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()] ?? ""}`,
    days: Math.max(0, Math.floor((now.getTime() / 1000 - oldest) / 86_400)),
  };
}
