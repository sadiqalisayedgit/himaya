import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["node_modules/**", "dist/**", "fixtures/**"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Starts the database engine once per process outside any test's time limit.
    setupFiles: ["tests/helpers/warm-db.ts"],
    pool: "forks",
    // Test files share worker processes, so each process starts its in-memory database engine
    // once (about 2.5 s) instead of once per file. Tests restore anything global they change.
    isolate: false,
    // Four cores on the build machine. Four test processes measured fastest (112 s against 122 s
    // with three); timing-sensitive tests allow for the load.
    maxWorkers: 4,
  },
});
