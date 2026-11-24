/**
 * Walks the project without ever leaving it (SELF-DEFENCE §4): never follows symlinks outside the
 * root, skips files over 1 MB (with a note), stops after a fixed number of files.
 */
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { isIgnored, parseGitignore } from "./gitignore.js";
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

  const visit = (dirAbs: string, scopes: IgnoreScope[]): void => {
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
        nextScopes.push({
          base: dirAbs,
          rules: parseGitignore(readFileSync(join(dirAbs, ".gitignore"), "utf8")),
        });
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

      const gitignored = nextScopes.some((s) =>
        isIgnored(s.rules, toPosix(relative(s.base, abs)), isDir),
      );
      if (isDir) {
        visit(abs, nextScopes);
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

  visit(realRoot, []);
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
    let text: string | null;
    try {
      const buf = readFileSync(file.abs);
      text = buf.includes(0) ? null : buf.toString("utf8");
    } catch {
      text = null;
    }
    cache.set(file.abs, text);
    return text;
  };
}
