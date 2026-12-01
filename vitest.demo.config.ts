import { defineConfig } from "vitest/config";

/** `npm run demo` (ROADMAP M11): runs the scenarios and writes docs/DEMO.md. Not part of `npm test`. */
export default defineConfig({
  test: {
    include: ["tests/demo/**/*.demo.ts"],
    testTimeout: 3_600_000,
    hookTimeout: 120_000,
    setupFiles: ["tests/helpers/warm-db.ts"],
    pool: "forks",
    maxWorkers: 1,
  },
});
