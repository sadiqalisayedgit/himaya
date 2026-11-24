/**
 * Walks the project without ever leaving it (SELF-DEFENCE §4): never follows symlinks outside the
 * root, skips files over 1 MB (with a note), stops after a fixed number of files.
 */
import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { join, relative, sep } from "node:path";
import { decide, parseGitignore, MAX_GITIGNORE_BYTES } from "./gitignore.js";
import { toPosix } from "./text.js";

export const MAX_FILE_BYTES = 1_000_000;
export const MAX_FILES = 20_000;

const ALWAYS_SKIP = new Set([
  ".git",
  "node_modules",
  ".next",
  ".turbo",
  ".vercel",
  "coverage",
  ".svelte-kit",
]);

export type ProjectFile = {
  /** Path relative to the project root, with forward slashes. */
  path: string;
  abs: string;
  size: number;
  /** Matched by a .gitignore in the project. */
  gitignored: boolean;
  /** Over the size limit: listed by name, never read. */
  tooLarge: boolean;
};

export type ScanNote = { kind: string; message: string; file?: string };

export type WalkResult = { files: ProjectFile[]; notes: ScanNote[] };

type IgnoreScope = { base: string; rules: ReturnType<typeof parseGitignore> };

export function walkProject(root: string): WalkResult {
  const realRoot = realpathSync(root);
  const files: ProjectFile[] = [];
  const notes: ScanNote[] = [];
  let stopped = false;

  const visit = (dirAbs: string, scopes: IgnoreScope[], parentIgnored: boolean): void => {
    if (stopped) return;
    let entries;
    try {
      entries = readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    const localIgnore = entries.find((e) => e.isFile() && e.name === ".gitignore");
    const nextScopes = [...scopes];
    if (localIgnore) {
      try {
        // Only a real, reasonably sized file: never a link, FIFO or huge file.
        const st = lstatSync(join(dirAbs, ".gitignore"));
        if (st.isFile() && st.size <= MAX_GITIGNORE_BYTES * 4) {
          nextScopes.push({
            base: dirAbs,
            rules: parseGitignore(readFileSync(join(dirAbs, ".gitignore"), "utf8")),
          });
        }
      } catch {
        // Unreadable .gitignore: ignore it.
      }
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.length >= MAX_FILES) {
        if (!stopped)
          notes.push({ kind: "file-limit", message: `Stopped after ${MAX_FILES} files.` });
        stopped = true;
        return;
      }
      const abs = join(dirAbs, entry.name);
      const rel = toPosix(relative(realRoot, abs));
      if (ALWAYS_SKIP.has(entry.name)) continue;

      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        let target: string;
        try {
          target = realpathSync(abs);
        } catch {
          continue;
        }
        if (target !== realRoot && !target.startsWith(realRoot + sep)) {
          notes.push({
            kind: "symlink-outside",
            message: "Skipped a link that points outside the project.",
            file: rel,
          });
          continue;
        }
        const st = statSync(target);
        if (st.isDirectory()) {
          notes.push({
            kind: "symlink-dir",
            message: "Skipped a folder link (to avoid loops).",
            file: rel,
          });
          continue;
        }
        isDir = false;
        isFile = st.isFile();
      }

      // Git's rules: deeper .gitignore files override shallower ones, and nothing inside an
      // ignored folder can be re-included.
      let gitignored = parentIgnored;
      if (!parentIgnored) {
        for (const scope of nextScopes) {
          const verdict = decide(scope.rules, toPosix(relative(scope.base, abs)), isDir);
          if (verdict !== null) gitignored = verdict;
        }
      }
      if (isDir) {
        visit(abs, nextScopes, gitignored);
      } else if (isFile) {
        const size = lstatSync(abs).isSymbolicLink() ? statSync(abs).size : lstatSync(abs).size;
        const tooLarge = size > MAX_FILE_BYTES;
        if (tooLarge) {
          notes.push({ kind: "file-too-large", message: "Skipped a file over 1 MB.", file: rel });
        }
        files.push({ path: rel, abs, size, gitignored, tooLarge });
      }
    }
  };

  visit(realRoot, [], false);
  return { files, notes };
}

export type TextReader = (file: ProjectFile) => string | null;

/** A per-scan reader: UTF-8 text, cached. Returns null for large or binary files. */
export function createTextReader(): TextReader {
  const cache = new Map<string, string | null>();
  return (file) => {
    if (file.tooLarge) return null;
    const cached = cache.get(file.abs);
    if (cached !== undefined) return cached;
    let text: string | null = null;
    let fd: number | null = null;
    try {
      // Read at most the size limit (a file may have grown since the walk), never block on non-files.
      fd = openSync(file.abs, "r");
      if (fstatSync(fd).isFile()) {
        const buf = Buffer.alloc(MAX_FILE_BYTES + 1);
        const n = readSync(fd, buf, 0, buf.length, 0);
        const data = buf.subarray(0, n);
        text = n > MAX_FILE_BYTES || data.includes(0) ? null : data.toString("utf8");
      }
    } catch {
      text = null;
    } finally {
      if (fd !== null) closeSync(fd);
    }
    cache.set(file.abs, text);
    return text;
  };
}
