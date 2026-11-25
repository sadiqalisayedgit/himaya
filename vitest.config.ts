import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["node_modules/**", "dist/**", "fixtures/**"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    pool: "forks",
    // Four cores on the build machine. Four test processes measured fastest (112 s against 122 s
    // with three); timing-sensitive tests allow for the load.
    maxWorkers: 4,
  },
});
