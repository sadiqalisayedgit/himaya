/**
 * The exposure time machine (docs/ARCHITECTURE.md): replays the project's own git history to say
 * when each problem became possible and when it ended. Read-only: files at a commit are read
 * with `git show <blob>` into a temporary folder and scanned there; the working tree is never
 * touched. Only commits that changed relevant files are evaluated, and problem boundaries are
 * found by bisection rather than replaying every commit.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { scan } from "../engine/scan.js";
import { findSecrets } from "../engine/secret-formats.js";
import { maskValue } from "../engine/mask.js";
import { sha256 } from "../engine/hash.js";
import type { Profile } from "../engine/profile.js";
import { blob, hasHistory, historyGit, prefetchBlobs } from "./git.js";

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
];

/** The project's first-parent history, oldest first, with each commit's file changes. */
export function readLog(root: string): Commit[] {
  const out = historyGit(root, "log", [
    "--first-parent",
    "-m",
    "--root",
    "--no-show-signature",
    "--no-color",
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

type Found = Map<string, Problem & { breaks: string[] }>;

/**
 * The two halves of a replay. Each reads only the files its checks depend on, so a commit that
 * changed only code reuses the database half from an earlier commit, and the other way round.
 */
const HALVES = {
  database: {
    files: /((^|\/)(himaya\.md|package\.json)|^supabase\/migrations\/[^/]+\.sql)$/,
    checks: ["DATA-01", "DATA-02", "DATA-03", "DATA-04", "DATA-05"],
  },
  code: {
    files:
      /((^|\/)(himaya\.md|package\.json|\.env[^/]*|next\.config\.[a-z]+|\.gitignore|tsconfig\.json)|^\.himaya\/tripwires\.json|\.(tsx?|jsx?|mjs|cjs))$/,
    checks: ["SEC-01", "SEC-03"],
  },
} as const;

/** Problems Himaya finds in one half of the project as it was at one commit (path → blob). */
async function evaluateHalf(
  root: string,
  tree: ReadonlyMap<string, string>,
  blobs: Map<string, string | null>,
  half: keyof typeof HALVES,
): Promise<Found> {
  const dir = mkdtempSync(join(tmpdir(), "himaya-history-"));
  try {
    const wanted = [...tree]
      .filter(([path]) => relevant(path) && HALVES[half].files.test(path))
      .slice(0, 3001);
    // One git process for every file this commit needs that an earlier commit didn't share.
    prefetchBlobs(
      root,
      wanted.map(([, sha]) => sha),
      blobs,
    );
    for (const [path, sha] of wanted) {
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
      checks: HALVES[half].checks,
      promises: true,
      promiseKinds: half,
      replay: true,
    });
    const out: Found = new Map();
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

/** Both halves at one commit, reusing a half whose files are the same as at an earlier commit. */
async function evaluate(
  root: string,
  tree: ReadonlyMap<string, string>,
  blobs: Map<string, string | null>,
  cache: Map<string, Found>,
): Promise<Found> {
  const out: Found = new Map();
  for (const half of ["database", "code"] as const) {
    const key = `${half}:${sha256(
      [...tree]
        .filter(([p]) => relevant(p) && HALVES[half].files.test(p))
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([p, s]) => `${p}\u0000${s}`)
        .join("\n"),
    )}`;
    let found = cache.get(key);
    if (!found) {
      found = await evaluateHalf(root, tree, blobs, half);
      cache.set(key, found);
    }
    for (const [k, v] of found) out.set(k, v);
  }
  return out;
}

const DAY = 86_400;

export type HistoryOptions = {
  since?: Date;
  now?: Date;
  maxCommits?: number;
  /** Replays every relevant commit up to this many; beyond it, samples and bisects. */
  maxEvaluations?: number;
};

const MAX_EVALUATIONS = 40;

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
  const firstSince = all.findIndex((c) => c.time >= since);
  if (firstSince < 0)
    throw new NoHistory(
      `There are no commits since ${new Date(since * 1000).toISOString().slice(0, 10)}.`,
    );
  const startIndex = Math.max(firstSince, all.length - (opts.maxCommits ?? 1000));
  const head = all[all.length - 1];
  const rangeStart = all[startIndex];
  if (!head || !rangeStart) throw new NoHistory("The time machine found no commits to read.");
  // In a shallow clone the oldest commit Himaya can see isn't where the project began.
  const shallow = existsSync(join(root, ".git", "shallow"));

  // Tree state at each relevant commit, built forward from the first commit.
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
  const halves = new Map<string, Found>();
  const found = new Map<number, Found>();
  const at = async (k: number) => {
    let r = found.get(k);
    if (!r) {
      const snap = snapshots[k];
      r = snap ? await evaluate(root, snap.tree, blobs, halves) : new Map();
      found.set(k, r);
    }
    return r;
  };
  const last = snapshots.length - 1;
  const cap = opts.maxEvaluations ?? MAX_EVALUATIONS;
  const sampled = snapshots.length > cap;
  if (!sampled) {
    // Every relevant commit is replayed: windows are exact, including ones that closed and reopened.
    for (let k = 0; k <= last; k++) await at(k);
  } else {
    // Too many to replay: evenly spaced samples, then bisection wherever two neighbouring
    // samples disagree about any problem, until every change sits between adjacent commits.
    const step = last / Math.max(1, Math.floor(cap / 2) - 1);
    for (let i = 0; i * step < last; i++) await at(Math.round(i * step));
    await at(last);
    const same = (a: Map<string, unknown>, b: Map<string, unknown>) =>
      a.size === b.size && [...a.keys()].every((k) => b.has(k));
    for (;;) {
      const ks = [...found.keys()].sort((x, y) => x - y);
      const gap = ks.findIndex((k, i) => {
        const next = ks[i + 1];
        const a = found.get(k);
        const b = next === undefined ? undefined : found.get(next);
        return (
          next !== undefined && next - k > 1 && a !== undefined && b !== undefined && !same(a, b)
        );
      });
      const lo = ks[gap];
      const hi = ks[gap + 1];
      if (gap < 0 || lo === undefined || hi === undefined) break;
      await at(Math.floor((lo + hi) / 2));
    }
  }

  const commitAt = (k: number) => all[snapshots[k]?.index ?? 0] ?? rangeStart;
  const sensitive = new Set(profile.sensitiveTables);
  const ks = [...found.keys()].sort((x, y) => x - y);
  const keys = new Map<string, Problem & { breaks: string[] }>();
  for (const k of ks) for (const [key, p] of found.get(k) ?? []) keys.set(key, p);
  const windows: Window[] = [];
  for (const [key, p] of keys) {
    let i = 0;
    while (i < ks.length) {
      if (!found.get(ks[i] ?? -1)?.has(key)) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < ks.length && found.get(ks[j + 1] ?? -1)?.has(key)) j++;
      const startK = ks[i] ?? 0;
      // Present at the first commit Himaya read: it began there only if that is where the
      // project itself began (and the clone isn't shallow).
      const start =
        i === 0 && !(snapshots[0]?.index === 0 && startIndex === 0 && !shallow)
          ? null
          : commitAt(startK);
      const endK = ks[j + 1];
      const end = endK === undefined ? null : commitAt(endK);
      const from = (start ?? rangeStart).time;
      const to = end ? end.time : now;
      windows.push({
        problem: {
          key: p.key,
          title: p.title,
          checkId: p.checkId,
          ...(p.subject ? { subject: p.subject } : {}),
        },
        start,
        end,
        rangeStart,
        days: Math.max(0, Math.floor((to - from) / DAY)),
        data: p.subject && sensitive.has(p.subject) ? [p.subject] : [],
        breaksPromises: p.breaks,
      });
      i = j + 1;
    }
  }

  const limits = [...LIMITS];
  if (startIndex > 0)
    limits.push(
      `Only history since ${new Date(rangeStart.time * 1000).toISOString().slice(0, 10)} was read (the last 12 months or 1,000 commits, or --since); older problems and secrets aren't listed.`,
    );
  if (shallow)
    limits.push("This is a shallow clone, so history before its oldest commit is missing.");
  if (sampled)
    limits.push(
      `There were ${snapshots.length} commits that changed files Himaya checks; it replayed ${found.size} of them and bisected the rest, so a problem that opened and closed between two of those commits can be missed.`,
    );
  return {
    commitsInRange: all.length - startIndex,
    relevantCommits: snapshots.length,
    evaluated: found.size,
    open: windows.filter((w) => w.end === null),
    closed: windows.filter((w) => w.end !== null),
    secrets: historySecrets(root, all, startIndex, blobs, lureHashes(tree, blobs, root)),
    rangeStart,
    head,
    limits,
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
  // Every text file version the range touches, read in one git process.
  prefetchBlobs(
    root,
    all.flatMap((c, i) =>
      i < startIndex
        ? []
        : c.changes
            .filter((ch) => TEXT.test(ch.path) && !SKIP_DIR.test(ch.path))
            .flatMap((ch) => [ch.blob, ch.oldBlob].filter((x): x is string => x !== null)),
    ),
    blobs,
  );
  const holders = new Map<string, Set<string>>();
  const info = new Map<string, { label: string; path: string; committed: Commit | null }>();
  const tree = new Map<string, string>();
  const apply = (c: Commit, inRange: boolean, removed: HistorySecret[]) => {
    // All of a commit's changes first, then removals: a value moved to another file in the same
    // commit is still in the files.
    const touched = new Set<string>();
    for (const ch of c.changes) {
      const before = inRange ? valuesOf(ch.oldBlob, ch.path) : new Map<string, string>();
      const after = inRange ? valuesOf(ch.blob, ch.path) : new Map<string, string>();
      for (const v of before.keys())
        if (!after.has(v)) {
          holders.get(v)?.delete(ch.path);
          touched.add(v);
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
    for (const v of touched) {
      const i = info.get(v);
      if (i && holders.get(v)?.size === 0)
        removed.push({
          label: i.label,
          masked: maskValue(v),
          path: i.path,
          committed: i.committed,
          removed: c,
        });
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
    .filter(
      (s, i, list) => list.findLastIndex((x) => x.masked === s.masked && x.path === s.path) === i,
    )
    .filter(
      (s) => ![...holders.entries()].some(([v, set]) => set.size > 0 && maskValue(v) === s.masked),
    );
}
