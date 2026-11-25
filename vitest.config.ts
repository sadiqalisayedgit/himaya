import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["node_modules/**", "dist/**", "fixtures/**"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    pool: "forks",
    // Four cores on the build machine: three test processes leave room for the PGlite workers and
    // the child processes the tests start, so timing-sensitive tests aren't starved.
    maxWorkers: 3,
  },
});
