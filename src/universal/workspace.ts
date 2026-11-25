/**
 * Throwaway copies of a project where reproductions, variants and tests run. Gitignored files
 * (.env, .env.local and other local secrets) are never copied; dependency folders are linked so
 * the project's own tests can run.
 */
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { walkProject } from "../engine/files.js";
import { REPRO_DIR, safeRelativePath } from "./schemas.js";

/** Installed dependencies, linked rather than copied. */
export const LINKED_DIRS = ["node_modules", ".venv", "venv", "vendor"];

export type Workspace = { dir: string; dispose(): void };

export function createWorkspace(projectRoot: string, label = "ws"): Workspace {
  const root = resolve(projectRoot);
  const dir = mkdtempSync(join(tmpdir(), `himaya-${label}-`));
  const { files } = walkProject(root);
  for (const f of files) {
    if (f.gitignored || f.tooLarge || f.path.startsWith(`${REPRO_DIR}/`)) continue;
    const dest = join(dir, f.path);
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(f.abs, dest, { dereference: true });
  }
  for (const d of LINKED_DIRS) {
    const src = join(root, d);
    if (existsSync(src) && lstatSync(src).isDirectory()) symlinkSync(src, join(dir, d), "dir");
  }
  return { dir, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Writes files into a workspace (a fix's changed files). Paths are checked again here. */
export function overlay(ws: Workspace, files: readonly { path: string; content: string }[]): void {
  for (const f of files) {
    if (!safeRelativePath(f.path) || LINKED_DIRS.includes(f.path.split("/")[0] ?? ""))
      throw new Error(`Refused a path outside the workspace: ${f.path}`);
    // Never write through a link: every existing part of the path must be a real folder or file.
    const parts = f.path.split("/");
    let at = ws.dir;
    for (const part of parts) {
      at = join(at, part);
      if (existsSync(at) && lstatSync(at).isSymbolicLink())
        throw new Error(`Refused a path through a link: ${f.path}`);
    }
    const dest = join(ws.dir, f.path);
    mkdirSync(dirname(dest), { recursive: true });
    if (!realpathSync(dirname(dest)).startsWith(realpathSync(ws.dir) + sep))
      throw new Error(`Refused a path outside the workspace: ${f.path}`);
    writeFileSync(dest, f.content, { flag: existsSync(dest) ? "w" : "wx" });
  }
}

/** Places one test file in the workspace's repro folder; returns its relative path and a remover. */
export function placeTest(
  ws: Workspace,
  file: string,
  content: string,
): { rel: string; remove(): void } {
  const rel = `${REPRO_DIR}/${file}`;
  const dest = join(ws.dir, rel);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, content);
  return {
    rel,
    remove: () => {
      rmSync(dest, { force: true });
      rmSync(join(ws.dir, REPRO_DIR, "__pycache__"), { recursive: true, force: true });
    },
  };
}

export function clearRepro(ws: Workspace): void {
  rmSync(join(ws.dir, REPRO_DIR), { recursive: true, force: true });
}
