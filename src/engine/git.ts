/**
 * Read-only git (SELF-DEFENCE §7): fixed argument arrays through execFile, never a shell, never
 * user text in a command, and repository settings that could start a program switched off.
 * Only these subcommands exist here: ls-files, rev-list, log, show.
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
