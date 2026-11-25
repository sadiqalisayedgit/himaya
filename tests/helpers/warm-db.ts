/**
 * Starts the in-memory database engine once per test process, before any test runs, with its own
 * generous limit. The first start costs about 2.5 s normally and over 30 s on a hot, throttled
 * laptop; without this, that cost lands inside whichever test happens to need the database first.
 * Later files in the same process reuse the copy kept here (test files share processes).
 */
import { beforeAll } from "vitest";
import { SafeDb } from "../../src/engine/safe-db.js";
import { SUPABASE_SHIM_SQL } from "../../src/engine/supabase-shim.js";

beforeAll(async () => {
  const db = new SafeDb();
  await db.useBase(SUPABASE_SHIM_SQL);
  await db.close();
}, 180_000);
