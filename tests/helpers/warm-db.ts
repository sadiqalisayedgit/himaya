/**
 * Starts the in-memory database engine once per test process, before any test runs, with its own
 * generous limit. The first start costs about 2.5 s normally and over 30 s on a hot, throttled
 * laptop; without this, that cost lands inside whichever test happens to need the database first.
 * Later files in the same process reuse the copy kept here (test files share processes).
 */
import { beforeAll } from "vitest";
import { SafeDb } from "../../src/engine/safe-db.js";
import { SUPABASE_SHIM_SQL } from "../../src/engine/supabase-shim.js";

// Setup files run again before every test file, so the process remembers that it already warmed
// up: without this, each of the suite's test files paid for a fresh database it didn't use.
const warmed = globalThis as { __himayaDbWarmed?: boolean };

beforeAll(async () => {
  if (warmed.__himayaDbWarmed) return;
  const db = new SafeDb();
  await db.useBase(SUPABASE_SHIM_SQL);
  await db.close();
  warmed.__himayaDbWarmed = true;
}, 180_000);
