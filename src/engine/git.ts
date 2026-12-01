/**
 * Read-only git (SELF-DEFENCE §7): fixed argument arrays through execFile, never a shell, never
 * user text in a command, and repository settings that could start a program switched off.
 * Only these subcommands exist here: ls-files, rev-list, log, show, and `cat-file --batch` for
 * reading many stored files by object id in one process (`readBlobs`).
 */
import { execFile, execFileSync } from "node:child_process";

const SAFE_CONFIG = [
  "-c",
  "core.fsmonitor=false",
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "core.untrackedCache=false",
  "-c",
  "protocol.allow=never",
  "-c",
  "diff.external=",
  "-c",
  "core.pager=cat",
  "-c",
  "core.quotePath=false",
  "-c",
  "log.showSignature=false",
];

export type GitCommand = "ls-files" | "rev-list" | "log" | "show";
const ALLOWED: ReadonlySet<string> = new Set<GitCommand>(["ls-files", "rev-list", "log", "show"]);

const ENV = (): NodeJS.ProcessEnv => ({
  PATH: process.env.PATH ?? "/usr/bin:/bin",
  HOME: process.env.HOME ?? "/",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_OPTIONAL_LOCKS: "0",
  GIT_NO_REPLACE_OBJECTS: "1",
  LANG: "C",
});

const OBJECT_ID = /^[0-9a-f]{40}$/;

/** Splits `cat-file --batch` output ("<id> <type> <size>\\n<contents>\\n" or "<id> missing\\n"). */
function parseBatch(buf: Buffer, out: Map<string, string | null>): void {
  let at = 0;
  while (at < buf.length) {
    const nl = buf.indexOf(10, at);
    if (nl < 0) break;
    const header = buf.toString("utf8", at, nl);
    at = nl + 1;
    const missing = /^([0-9a-f]{40}) missing$/.exec(header);
    if (missing?.[1]) {
      out.set(missing[1], null);
      continue;
    }
    const m = /^([0-9a-f]{40}) (\w+) (\d+)$/.exec(header);
    if (!m?.[1]) continue;
    const size = Number(m[3]);
    // Like `show` with its 5 MB limit: a larger file reads as unreadable.
    out.set(
      m[1],
      m[2] === "blob" && size <= 5_000_000 ? buf.toString("utf8", at, at + size) : null,
    );
    at += size + 1;
  }
}

const BATCH = 500;
const batchArgs = (root: string) => [...SAFE_CONFIG, "-C", root, "cat-file", "--batch"];
const wantedIds = (ids: readonly string[]) => [...new Set(ids)].filter((id) => OBJECT_ID.test(id));

/**
 * Stored files by object id, many in one git process (`cat-file --batch`: raw contents, no text
 * converters or filters). Ids that aren't plain 40-character hex are never sent; an id git
 * doesn't have, or a file over 5 MB, maps to null. Ids a failed batch never answered are left out,
 * so callers fall back to reading those one at a time.
 */
export function readBlobs(root: string, ids: readonly string[]): Map<string, string | null> {
  const out = new Map<string, string | null>();
  const wanted = wantedIds(ids);
  for (let i = 0; i < wanted.length; i += BATCH) {
    try {
      const buf = execFileSync("git", batchArgs(root), {
        input: wanted.slice(i, i + BATCH).join("\n") + "\n",
        maxBuffer: 500_000_000,
        timeout: 60_000,
        stdio: ["pipe", "pipe", "ignore"],
        env: ENV(),
      });
      parseBatch(buf, out);
    } catch {
      // Left out: the caller reads these one at a time.
    }
  }
  return out;
}

/** `readBlobs` without blocking. */
export async function readBlobsAsync(
  root: string,
  ids: readonly string[],
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const wanted = wantedIds(ids);
  for (let i = 0; i < wanted.length; i += BATCH) {
    const buf = await new Promise<Buffer | null>((done) => {
      const child = execFile(
        "git",
        batchArgs(root),
        { encoding: "buffer", maxBuffer: 500_000_000, timeout: 60_000, env: ENV() },
        (err, stdout) => done(err ? null : stdout),
      );
      // If git exits before reading everything (a bad repository), writing gets EPIPE; that batch
      // is then left out like any failed one, rather than crashing the process.
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(wanted.slice(i, i + BATCH).join("\n") + "\n");
    });
    if (buf) parseBatch(buf, out);
  }
  return out;
}

export function git(
  root: string,
  command: GitCommand,
  args: readonly string[],
  maxBuffer = 50_000_000,
): string | null {
  if (!ALLOWED.has(command)) throw new Error(`git ${command} is not allowed`);
  // Never let a repository's own diff drivers or text converters run (they are commands).
  const safety = command === "show" || command === "log" ? ["--no-textconv", "--no-ext-diff"] : [];
  try {
    return execFileSync("git", [...SAFE_CONFIG, "-C", root, command, ...safety, ...args], {
      encoding: "utf8",
      maxBuffer,
      timeout: 30_000,
      stdio: ["ignore", "pipe", "ignore"],
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        HOME: process.env.HOME ?? "/",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_TERMINAL_PROMPT: "0",
        GIT_OPTIONAL_LOCKS: "0",
        GIT_NO_REPLACE_OBJECTS: "1",
        LANG: "C",
      },
    });
  } catch {
    return null;
  }
}

/** The same safe, read-only git, without blocking: for reading many files at once. */
export function gitAsync(
  root: string,
  command: GitCommand,
  args: readonly string[],
  maxBuffer = 50_000_000,
): Promise<string | null> {
  if (!ALLOWED.has(command)) return Promise.reject(new Error(`git ${command} is not allowed`));
  const safety = command === "show" || command === "log" ? ["--no-textconv", "--no-ext-diff"] : [];
  return new Promise((resolveOut) => {
    execFile(
      "git",
      [...SAFE_CONFIG, "-C", root, command, ...safety, ...args],
      {
        encoding: "utf8",
        maxBuffer,
        timeout: 30_000,
        env: {
          PATH: process.env.PATH ?? "/usr/bin:/bin",
          HOME: process.env.HOME ?? "/",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_TERMINAL_PROMPT: "0",
          GIT_OPTIONAL_LOCKS: "0",
          GIT_NO_REPLACE_OBJECTS: "1",
          LANG: "C",
        },
      },
      (err, stdout) => resolveOut(err ? null : stdout),
    ).stdin?.end();
  });
}

/** Files git tracks, relative to the root; null when the folder isn't a git repository. */
export function trackedFiles(root: string): Set<string> | null {
  const out = git(root, "ls-files", ["-z", "--", "."]);
  if (out === null) return null;
  return new Set(out.split("\0").filter(Boolean));
}
