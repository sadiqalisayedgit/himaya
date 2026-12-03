import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

/**
 * On macOS, /usr/bin/git is Apple's launcher: it finds the developer tools and starts their git,
 * which adds about 17 ms to every call (24 ms against 7 ms measured on the build machine, and far
 * more under load). The suite makes about 3,400 git calls, so tests put the real git first on PATH.
 * It is the same program the launcher would start; nothing else changes, and on Linux (CI) this is
 * a no-op.
 */
function developerGitDir(): string | null {
  if (process.platform !== "darwin") return null;
  try {
    const dev = execFileSync("xcode-select", ["-p"], { encoding: "utf8" }).trim();
    const dir = `${dev}/usr/bin`;
    return existsSync(`${dir}/git`) ? dir : null;
  } catch {
    return null;
  }
}
const gitDir = developerGitDir();

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["node_modules/**", "dist/**", "fixtures/**"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Starts the database engine once per process outside any test's time limit.
    setupFiles: ["tests/helpers/warm-db.ts"],
    // Git starts background maintenance after commits (newer versions, e.g. on CI's Linux
    // runners), which adds and removes lock files in a test repository while a test copies it.
    // Every git a test starts, directly or through Himaya, inherits these settings.
    env: {
      GIT_CONFIG_COUNT: "2",
      GIT_CONFIG_KEY_0: "maintenance.auto",
      GIT_CONFIG_VALUE_0: "false",
      GIT_CONFIG_KEY_1: "gc.auto",
      GIT_CONFIG_VALUE_1: "0",
      ...(gitDir ? { PATH: `${gitDir}:${process.env.PATH ?? ""}` } : {}),
    },
    pool: "forks",
    // Test files share worker processes, so each process starts its in-memory database engine
    // once (about 2.5 s) instead of once per file. Tests restore anything global they change.
    isolate: false,
    // Four cores on the build machine. Four test processes measured fastest (3 Dec 2026: 3:37
    // against 3:51 with three and 3:47 with six); timing-sensitive tests allow for the load.
    maxWorkers: 4,
    // Check test files whose tests each scan their own temporary project run their tests
    // concurrently (describe.concurrent): while one test waits for its database thread, another
    // reads files. At most three at a time per process, to keep memory in check.
    maxConcurrency: 3,
  },
});
