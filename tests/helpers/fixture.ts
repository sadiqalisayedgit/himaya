/**
 * Test helper: a temporary, committed copy of a fixture with its planted files copied into place.
 * Planted files only ever become live inside these temporary folders (CLAUDE.md product rule 9).
 */
import { execFileSync } from "node:child_process";
import {
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const FIXTURES = resolve(import.meta.dirname, "..", "..", "fixtures");

type Manifest = { files: { from: string; to: string; hiddenSuffix?: string }[] };

/** Encodes text as invisible Unicode tag characters (generated here, never stored in the repo). */
export function toTagCharacters(text: string): string {
  return [...text].map((ch) => String.fromCodePoint(0xe0000 + (ch.codePointAt(0) ?? 0))).join("");
}

export type TempFixture = { dir: string; cleanup(): void };

/**
 * Ready-made copies (planted files in place, committed when asked), one per fixture and options per
 * test process: copying a finished folder, `.git` included, is far cheaper than committing again.
 */
const templates = new Map<string, string>();

export function tempFixture(
  name: string,
  opts: { planted?: boolean; git?: boolean } = {},
): TempFixture {
  const key = `${name}|${String(opts.planted ?? true)}|${String(opts.git ?? true)}`;
  let template = templates.get(key);
  if (!template) {
    template = scratchDir(`himaya-fxt-${name}-`);
    buildFixture(name, template, opts);
    templates.set(key, template);
  }
  const dir = mkdtempSync(join(tmpdir(), `himaya-fx-${name}-`));
  copyTree(template, dir);
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/**
 * Copies a folder, `.git` included, file by file. A file that disappears while it's being copied
 * (a git lock file) is skipped: copies failed on CI when git's background maintenance, started by
 * the template's commit, removed `.git/objects/maintenance.lock` mid-copy. The test config also
 * switches that maintenance off (vitest.config.ts).
 */
function copyTree(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const e of readdirSync(from, { withFileTypes: true })) {
    const a = join(from, e.name);
    const b = join(to, e.name);
    if (e.isDirectory()) copyTree(a, b);
    else if (e.isSymbolicLink()) symlinkSync(readlinkSync(a), b);
    else if (e.isFile()) {
      try {
        // A copy-on-write clone where the file system supports it (APFS), else a plain copy.
        copyFileSync(a, b, constants.COPYFILE_FICLONE);
      } catch (err) {
        if (!(err instanceof Error && "code" in err && err.code === "ENOENT")) throw err;
      }
    }
  }
}

function buildFixture(name: string, dir: string, opts: { planted?: boolean; git?: boolean }): void {
  cpSync(join(FIXTURES, name), dir, { recursive: true });
  const manifestPath = join(dir, "_planted", "MANIFEST.json");
  if ((opts.planted ?? true) && existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest;
    for (const f of manifest.files) {
      const dest = join(dir, f.to);
      mkdirSync(dirname(dest), { recursive: true });
      // Fake tokens are stored split ("{{join:sbp_|FAKE…}}") so this repository never holds one
      // whole; they become whole only in the temporary copy a test makes.
      const text = readFileSync(join(dir, "_planted", f.from), "utf8").replace(
        /\{\{join:([^}]*)\}\}/g,
        (_m, parts: string) => parts.split("|").join(""),
      );
      writeFileSync(
        dest,
        f.hiddenSuffix ? `${text.trimEnd()} ${toTagCharacters(f.hiddenSuffix)}\n` : text,
      );
    }
  }
  if (opts.git ?? true) {
    const g = (...args: string[]) =>
      execFileSync(
        "git",
        [
          "-c",
          "user.name=Himaya Test",
          "-c",
          "user.email=test@example.invalid",
          "-c",
          "commit.gpgsign=false",
          "-c",
          "maintenance.auto=false",
          "-c",
          "gc.auto=0",
          ...args,
        ],
        {
          cwd: dir,
          stdio: "ignore",
        },
      );
    g("init", "-q", "-b", "main");
    g("add", "-A");
    g("commit", "-q", "-m", "fixture");
  }
}

/** Temp folders a test makes for itself; all removed when the test process ends. */
const scratch = new Set<string>();
process.once("exit", () => {
  for (const d of scratch) rmSync(d, { recursive: true, force: true });
});
export function scratchDir(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  scratch.add(d);
  return d;
}
