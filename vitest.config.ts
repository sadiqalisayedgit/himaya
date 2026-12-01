import { defineConfig } from "vitest/config";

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
    },
    pool: "forks",
    // Test files share worker processes, so each process starts its in-memory database engine
    // once (about 2.5 s) instead of once per file. Tests restore anything global they change.
    isolate: false,
    // Four cores on the build machine. Four test processes measured fastest (112 s against 122 s
    // with three); timing-sensitive tests allow for the load.
    maxWorkers: 4,
  },
});
