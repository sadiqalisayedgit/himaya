/**
 * The exposure time machine (docs/ARCHITECTURE.md): replays the project's own git history to say
 * when each problem became possible and when it ended. Read-only: files at a commit are read
 * with `git show <blob>` into a temporary folder and scanned there; the working tree is never
 * touched. Only commits that changed relevant files are evaluated, and problem boundaries are
 * found by bisection rather than replaying every commit.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { scan } from "../engine/scan.js";
import { findSecrets } from "../engine/secret-formats.js";
import { maskValue } from "../engine/mask.js";
import { sha256 } from "../engine/hash.js";
import type { Profile } from "../engine/profile.js";
import { blob, hasHistory, historyGit } from "./git.js";

export const HISTORY_CHECKS = [
  "DATA-01",
  "DATA-02",
  "DATA-03",
  "DATA-04",
  "DATA-05",
  "SEC-01",
  "SEC-03",
] as const;

export type Commit = {
  sha: string;
  time: number;
  subject: string;
  author: string;
  changes: { path: string; blob: string | null; oldBlob: string | null }[];
};

export type Problem = { key: string; title: string; checkId: string; subject?: string };

export type Window = {
  problem: Problem;
  /** First commit where it was possible; null when it already was before the range began. */
  start: Commit | null;
  /** The commit that closed it; null while still open. */
  end: Commit | null;
  rangeStart: Commit;
  days: number;
  data: string[];
  breaksPromises: string[];
};

export type HistorySecret = {
  label: string;
  masked: string;
  path: string;
  committed: Commit | null;
  removed: Commit;
};

export type HistoryResult = {
  commitsInRange: number;
  relevantCommits: number;
  evaluated: number;
  open: Window[];
  closed: Window[];
  secrets: HistorySecret[];
  rangeStart: Commit;
  head: Commit;
  limits: string[];
};

export class NoHistory extends Error {}

const ZERO = /^0+$/;
const RELEVANT =
  /((^|\/)(himaya\.md|package\.json|\.env[^/]*|next\.config\.[a-z]+|\.gitignore)|^\.himaya\/tripwires\.json|^supabase\/migrations\/[^/]+\.sql|\.(tsx?|jsx?|mjs|cjs))$/;
const SKIP_DIR = /(^|\/)(node_modules|\.next|dist|build|out|coverage|\.git)\//;
const TEXT =
  /\.(tsx?|jsx?|mjs|cjs|json|ya?ml|toml|md|txt|sql|env|sh|py|rb|go|ini|cfg|conf|properties|xml|html?|css)$|(^|\/)\.env[^/]*$|(^|\/)[^./]+$/i;

const relevant = (p: string) => RELEVANT.test(p) && !SKIP_DIR.test(p);

export const LIMITS = [
  "Commit dates show when a change was written, not when it was deployed. Check deploy dates in your hosting dashboard.",
  "This shows what could have been read or changed, never that anyone did. Only your database and hosting logs can tell that.",
  "Changes made directly in the database dashboard, outside migrations, are invisible here.",
  "A problem that opened and closed between two commits Himaya didn't evaluate can be missed.",
];

/** The project's first-parent history, oldest first, with each commit's file changes. */
export function readLog(root: string): Commit[] {
  const out = historyGit(root, "log", [
    "--first-parent",
    "-m",
    "--reverse",
    "--raw",
    "--no-abbrev",
    "--no-renames",
    "--format=%x00%H %ct%n%an%n%s",
    "HEAD",
  ]);
  if (out === null) return [];
  const commits: Commit[] = [];
  for (const chunk of out.split("\0").filter((c) => c.trim())) {
    const [header = "", author = "", subject = "", ...lines] = chunk.split("\n");
    const m = /^([0-9a-f]{40}) (\d+)$/.exec(header);
    if (!m?.[1]) continue;
    const changes: Commit["changes"] = [];
    for (const line of lines) {
      const r = /^:(\d+) (\d+) ([0-9a-f]{40}) ([0-9a-f]{40}) [A-Z]\d*\t(.+)$/.exec(line);
      if (!r?.[5] || r[5].startsWith('"') || r[2] === "160000") continue;
      changes.push({
        path: r[5],
        blob: ZERO.test(r[4] ?? "") ? null : (r[4] ?? null),
        oldBlob: ZERO.test(r[3] ?? "") ? null : (r[3] ?? null),
      });
    }
    commits.push({ sha: m[1], time: Number(m[2]), author, subject, changes });
  }
  return commits;
}

/** Problems Himaya finds in the project as it was at one commit (files given as path → blob). */
async function evaluate(
  root: string,
  tree: ReadonlyMap<string, string>,
  blobs: Map<string, string | null>,
): Promise<Map<string, Problem & { breaks: string[] }>> {
  const dir = mkdtempSync(join(tmpdir(), "himaya-history-"));
  try {
    let n = 0;
    for (const [path, sha] of tree) {
      if (!relevant(path) || n++ > 3000) continue;
      if (!blobs.has(sha)) blobs.set(sha, blob(root, sha));
      const text = blobs.get(sha);
      if (text === null || text === undefined) continue;
      const dest = join(dir, path);
      if (!dest.startsWith(dir + "/")) continue;
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, text);
    }
    const r = await scan(dir, {
      online: false,
      checks: HISTORY_CHECKS,
      promises: true,
      replay: true,
    });
    const out = new Map<string, Problem & { breaks: string[] }>();
    for (const f of r.findings) {
      const key = `${f.checkId}|${f.subject ?? f.title}`;
      out.set(key, {
        key,
        title: f.title,
        checkId: f.checkId,
        ...(f.subject ? { subject: f.subject } : {}),
        breaks: [...new Set([...(out.get(key)?.breaks ?? []), ...(f.breaksPromises ?? [])])],
      });
    }
    for (const p of r.promises)
      if (p.status === "broken" && p.mergedInto.length === 0)
        out.set(`PROMISE:${p.id}`, {
          key: `PROMISE:${p.id}`,
          title: `Your promise ${p.id} was broken: ${p.firstFailure ?? "a case failed"}.`,
          checkId: `PROMISE:${p.id}`,
          ...(p.subject ? { subject: p.subject } : {}),
          breaks: [p.id],
        });
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const DAY = 86_400;

export type HistoryOptions = { since?: Date; now?: Date; maxCommits?: number };

export async function history(
  root: string,
  profile: Profile,
  opts: HistoryOptions = {},
): Promise<HistoryResult> {
  if (!hasHistory(root))
    throw new NoHistory(
      "The time machine needs git history, and this folder isn't a git repository with commits.",
    );
  const all = readLog(root);
  const now = (opts.now ?? new Date()).getTime() / 1000;
  const since = (opts.since?.getTime() ?? (now - 365 * DAY) * 1000) / 1000;
  const firstInRange = Math.max(
    all.findIndex((c) => c.time >= since),
    all.length - (opts.maxCommits ?? 1000),
  );
  const startIndex = firstInRange < 0 ? all.length - 1 : firstInRange;
  const head = all[all.length - 1];
  const rangeStart = all[startIndex];
  if (!head || !rangeStart) throw new NoHistory("The time machine found no commits to read.");

  // Tree state at each commit, built forward from the first commit.
  const tree = new Map<string, string>();
  const snapshots: { index: number; tree: Map<string, string> }[] = [];
  all.forEach((c, i) => {
    for (const ch of c.changes) {
      if (ch.blob) tree.set(ch.path, ch.blob);
      else tree.delete(ch.path);
    }
    if (i >= startIndex && (i === startIndex || c.changes.some((ch) => relevant(ch.path))))
      snapshots.push({ index: i, tree: new Map(tree) });
  });

  const blobs = new Map<string, string | null>();
  const found = new Map<number, Map<string, Problem & { breaks: string[] }>>();
  const at = async (k: number) => {
    let r = found.get(k);
    if (!r) {
      const snap = snapshots[k];
      r = snap ? await evaluate(root, snap.tree, blobs) : new Map();
      found.set(k, r);
    }
    return r;
  };
  const last = snapshots.length - 1;
  const present = async (k: number, key: string) => (await at(k)).has(key);

  // First and last relevant commits, then bisection for each problem's boundaries.
  await at(last);
  await at(0);
  const boundary = async (lo: number, hi: number, key: string, presentAtHi: boolean) => {
    // Smallest k in (lo, hi] whose presence equals presentAtHi, given the opposite at lo.
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if ((await present(mid, key)) === presentAtHi) hi = mid;
      else lo = mid;
    }
    return hi;
  };

  const commitAt = (k: number) => all[snapshots[k]?.index ?? 0] ?? rangeStart;
  const sensitive = new Set(profile.sensitiveTables);
  const windows: Window[] = [];
  const done = new Set<string>();
  const describe = (
    p: Problem & { breaks: string[] },
    startK: number | null,
    endK: number | null,
  ): Window => {
    const start = startK === null ? null : commitAt(startK);
    const end = endK === null ? null : commitAt(endK);
    const from = (start ?? rangeStart).time;
    const to = end ? end.time : now;
    return {
      problem: {
        key: p.key,
        title: p.title,
        checkId: p.checkId,
        ...(p.subject ? { subject: p.subject } : {}),
      },
      start,
      end,
      rangeStart,
      days: Math.max(0, Math.round((to - from) / DAY)),
      data: p.subject && sensitive.has(p.subject) ? [p.subject] : [],
      breaksPromises: p.breaks,
    };
  };

  // Problems open now.
  for (const [key, p] of await at(last)) {
    const startK = (await present(0, key)) ? null : await boundary(0, last, key, true);
    windows.push(describe(p, startK === null && snapshots[0]?.index === 0 ? 0 : startK, null));
    done.add(key);
  }
  // Problems seen at any evaluated commit that are closed now: find where each began and ended.
  for (;;) {
    const seen = [...found.entries()].sort((a, b) => a[0] - b[0]);
    const next = seen
      .flatMap(([k, m]) => [...m.entries()].map(([key, p]) => ({ k, key, p })))
      .find((x) => !done.has(x.key));
    if (!next) break;
    done.add(next.key);
    const before = seen.filter(([k, m]) => k < next.k && !m.has(next.key)).pop()?.[0];
    const after = seen.find(([k, m]) => k > next.k && !m.has(next.key))?.[0] ?? last;
    const startK = before === undefined ? null : await boundary(before, next.k, next.key, true);
    const endK = await boundary(next.k, after, next.key, false);
    windows.push(describe(next.p, startK, endK));
  }

  return {
    commitsInRange: all.length - startIndex,
    relevantCommits: snapshots.length,
    evaluated: found.size,
    open: windows.filter((w) => w.end === null),
    closed: windows.filter((w) => w.end !== null),
    secrets: historySecrets(root, all, startIndex, blobs, lureHashes(tree, blobs, root)),
    rangeStart,
    head,
    limits: LIMITS,
  };
}

/** Hashes of registered tripwire lure values: decoys, never reported as secrets. */
function lureHashes(
  tree: Map<string, string>,
  blobs: Map<string, string | null>,
  root: string,
): Set<string> {
  const sha = tree.get(".himaya/tripwires.json");
  if (!sha) return new Set();
  const text = blobs.get(sha) ?? blob(root, sha);
  try {
    const j: unknown = JSON.parse(text ?? "{}");
    const lures =
      typeof j === "object" && j !== null && "lures" in j && Array.isArray(j.lures)
        ? (j.lures as unknown[])
        : [];
    return new Set(
      lures.flatMap((l) =>
        typeof l === "object" && l !== null && "valueHash" in l && typeof l.valueHash === "string"
          ? [l.valueHash]
          : [],
      ),
    );
  } catch {
    return new Set();
  }
}

/**
 * Secret values committed and later removed: still in the git history, so they must be rotated.
 * Values are tracked per file from the start of the range; a value is "removed" when the last
 * file holding it changes without it.
 */
function historySecrets(
  root: string,
  all: readonly Commit[],
  startIndex: number,
  blobs: Map<string, string | null>,
  lures: ReadonlySet<string>,
): HistorySecret[] {
  const valuesOf = (sha: string | null, path: string): Map<string, string> => {
    const out = new Map<string, string>();
    if (!sha || !TEXT.test(path) || SKIP_DIR.test(path)) return out;
    if (!blobs.has(sha)) blobs.set(sha, blob(root, sha));
    const text = blobs.get(sha);
    if (!text) return out;
    for (const h of findSecrets(text)) if (!lures.has(sha256(h.value))) out.set(h.value, h.label);
    return out;
  };
  const holders = new Map<string, Set<string>>();
  const info = new Map<string, { label: string; path: string; committed: Commit | null }>();
  const tree = new Map<string, string>();
  const apply = (c: Commit, inRange: boolean, removed: HistorySecret[]) => {
    for (const ch of c.changes) {
      const before = inRange ? valuesOf(ch.oldBlob, ch.path) : new Map<string, string>();
      const after = inRange ? valuesOf(ch.blob, ch.path) : new Map<string, string>();
      for (const v of before.keys()) {
        if (after.has(v)) continue;
        const set = holders.get(v);
        set?.delete(ch.path);
        const i = info.get(v);
        if (set && set.size === 0 && i)
          removed.push({
            label: i.label,
            masked: maskValue(v),
            path: i.path,
            committed: i.committed,
            removed: c,
          });
      }
      for (const [v, label] of after) {
        if (!holders.has(v)) {
          holders.set(v, new Set());
          info.set(v, { label, path: ch.path, committed: c });
        }
        holders.get(v)?.add(ch.path);
      }
      if (ch.blob) tree.set(ch.path, ch.blob);
      else tree.delete(ch.path);
    }
  };
  const removed: HistorySecret[] = [];
  all.forEach((c, i) => {
    if (i === startIndex) {
      // Values already in the files when the range starts.
      for (const [path, sha] of tree)
        for (const [v, label] of valuesOf(sha, path)) {
          if (!holders.has(v)) {
            holders.set(v, new Set());
            info.set(v, { label, path, committed: null });
          }
          holders.get(v)?.add(path);
        }
    }
    apply(c, i >= startIndex, removed);
  });
  // A value removed and later re-added is still in the files now: not "removed".
  return removed
    .filter((s, i, list) => list.findIndex((x) => x.masked === s.masked && x.path === s.path) === i)
    .filter(
      (s) => ![...holders.entries()].some(([v, set]) => set.size > 0 && maskValue(v) === s.masked),
    );
}
