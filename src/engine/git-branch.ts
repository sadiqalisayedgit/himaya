/**
 * The only git writes Himaya makes: start a `himaya/…` branch from the current commit and commit
 * Himaya's own files to it (CLAUDE.md rule 3: never main, never merge, never push). Fixed argument
 * arrays, no shell, hooks, fsmonitor, global attributes and signing switched off, and files stored
 * with `hash-object --no-filters` and `update-index`, never `git add`. A repository's own
 * `.git/config` filters could still run while git refreshes its index: they can't come from a
 * clone, only from someone who already controls this machine's git settings.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const SAFE = [
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "commit.gpgsign=false",
  "-c",
  "protocol.allow=never",
  "-c",
  "core.pager=cat",
  "-c",
  "core.attributesFile=/dev/null",
];

export class GitRefused extends Error {}

function run(root: string, args: readonly string[], input?: string): string {
  try {
    return execFileSync("git", [...SAFE, "-C", root, ...args], {
      encoding: "utf8",
      timeout: 30_000,
      input,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        HOME: process.env.HOME ?? "/",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_ATTR_NOSYSTEM: "1",
        GIT_TERMINAL_PROMPT: "0",
        LANG: "C",
      },
    });
  } catch (e) {
    const stderr =
      typeof e === "object" && e !== null && "stderr" in e && typeof e.stderr === "string"
        ? e.stderr.split("\n")[0]
        : "";
    throw new GitRefused(`git ${args[0] ?? ""} failed${stderr ? `: ${stderr}` : ""}.`);
  }
}

/** Refuses unless the tracked files match the last commit and nothing is staged. */
export function assertClean(root: string): void {
  for (const args of [
    ["diff", "--quiet", "--no-ext-diff", "HEAD", "--"],
    ["diff", "--cached", "--quiet", "--no-ext-diff"],
  ]) {
    try {
      run(root, args);
    } catch {
      throw new GitRefused(
        "This project has uncommitted changes. Commit or stash them first, so Himaya's branch holds only its own files.",
      );
    }
  }
}

const BRANCH = /^himaya\/[a-z0-9][a-z0-9-]{0,40}$/;
const PROTECTED = new Set(["main", "master", "trunk", "develop", "production"]);

export function currentBranch(root: string): string | null {
  try {
    return run(root, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  } catch {
    return null;
  }
}

/** Starts `name` (which must be `himaya/…`) at the current commit and switches to it. */
export function startBranch(root: string, name: string): void {
  if (!BRANCH.test(name) || PROTECTED.has(name))
    throw new GitRefused(`Himaya only writes to its own himaya/ branches, not ${name}.`);
  if (currentBranch(root) === null) throw new GitRefused("This folder isn't a git repository.");
  let exists = true;
  try {
    run(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`]);
  } catch {
    exists = false;
  }
  if (exists) throw new GitRefused(`The branch ${name} already exists; review or delete it first.`);
  run(root, ["switch", "--quiet", "-c", name]);
}

/** Commits exactly these files (paths relative to the root; a missing one is committed as removed) on the current himaya/ branch. */
export function commitFiles(root: string, paths: readonly string[], message: string): void {
  const branch = currentBranch(root);
  if (!branch || !BRANCH.test(branch) || PROTECTED.has(branch))
    throw new GitRefused("Himaya commits only on its own himaya/ branches.");
  try {
    run(root, ["diff", "--cached", "--quiet", "--no-ext-diff"]);
  } catch {
    throw new GitRefused("Some changes are already staged; commit or unstage them first.");
  }
  for (const p of paths)
    // git C-unquotes a line starting with a quote and drops a trailing carriage return, so those
    // (and every other control character) are refused too.
    if (
      p.startsWith("/") ||
      p.startsWith('"') ||
      p.split("/").includes("..") ||
      [...p].some((ch) => (ch.codePointAt(0) ?? 0) < 0x20 || ch === "\u007f")
    )
      throw new GitRefused(`Refusing to commit ${p}.`);
  // Files Himaya removed (a shield taken out) are staged as removals.
  const present = paths.filter((p) => existsSync(join(root, p)));
  const removed = paths.filter((p) => !existsSync(join(root, p)));
  let shas: string[] = [];
  if (present.length) {
    // Two git processes for all the files: store their contents, then stage them by id.
    shas = run(
      root,
      ["hash-object", "-w", "--no-filters", "--stdin-paths"],
      present.join("\n") + "\n",
    )
      .trim()
      .split("\n");
    if (shas.length !== present.length || !shas.every((x) => /^[0-9a-f]{40}$/.test(x)))
      throw new GitRefused("git hash-object failed.");
  }
  if (paths.length)
    run(
      root,
      ["update-index", "--add", "--index-info"],
      [
        ...present.map((p, i) => `100644 ${shas[i] ?? ""}\t${p}\n`),
        // Mode 0 with an all-zero id removes the entry.
        ...removed.map((p) => `0 ${"0".repeat(40)}\t${p}\n`),
      ].join(""),
    );
  // Use the owner's own git identity; a placeholder only when none is set up.
  let identity: string[] = [];
  try {
    run(root, ["config", "user.email"]);
  } catch {
    identity = ["-c", "user.name=Himaya", "-c", "user.email=himaya@localhost.invalid"];
  }
  run(root, [...identity, "commit", "--quiet", "--no-verify", "-m", message]);
}

/** Whether git ignores this path (so a value written there is never committed). */
export function ignoredByGit(root: string, path: string): boolean {
  try {
    run(root, ["check-ignore", "-q", "--", path]);
    return true;
  } catch {
    return false;
  }
}

// ---------- verify --together: a temporary worktree outside the project ----------

const IDENTITY = ["-c", "user.name=Himaya", "-c", "user.email=himaya@localhost.invalid"];
const REFNAME = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/;

/** A detached worktree of `commit` at `dir` (outside the project); the user's branches don't move. */
export function addWorktree(root: string, dir: string, commit: string): void {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new GitRefused("A worktree needs a full commit id.");
  run(root, ["worktree", "add", "--quiet", "--detach", dir, commit]);
}

export function removeWorktree(root: string, dir: string): void {
  try {
    run(root, ["worktree", "remove", "--force", dir]);
  } catch {
    // Already gone; prune any record of it.
  }
  try {
    run(root, ["worktree", "prune"]);
  } catch {
    // Nothing to prune.
  }
}

/**
 * Merges a branch into the temporary worktree's detached HEAD (never into a branch). Returns the
 * files left in conflict, empty when the merge went through.
 */
export function mergeInWorktree(dir: string, branch: string): string[] {
  if (!REFNAME.test(branch) || branch.includes(".."))
    throw new GitRefused(`Not a branch name: ${branch}.`);
  try {
    run(dir, [
      ...IDENTITY,
      "merge",
      "--quiet",
      "--no-ff",
      "--no-edit",
      "--no-verify",
      `refs/heads/${branch}`,
    ]);
    return [];
  } catch {
    const out = run(dir, ["diff", "--name-only", "--diff-filter=U"]);
    return out.split("\n").filter(Boolean);
  }
}

/** Stages files after Himaya resolved them in the temporary worktree, and finishes the merge. */
export function finishWorktreeMerge(dir: string, paths: readonly string[]): void {
  run(dir, ["add", "--", ...paths]);
  run(dir, [...IDENTITY, "commit", "--quiet", "--no-verify", "--no-edit"]);
}

/** A file as it is on a branch (read only). */
export function showOnBranch(root: string, branch: string, path: string): string | null {
  if (!REFNAME.test(branch) || branch.includes("..")) return null;
  try {
    return run(root, ["show", `refs/heads/${branch}:${path}`]);
  } catch {
    return null;
  }
}
