/**
 * On a busy machine, a catalog or privilege read that runs out of time is asked once more (with the
 * catalog settings put back); a second failure is reported, never read as "nothing there" or "no".
 * A database whose rebuild failed runs nothing more.
 */
import { describe, expect, it } from "vitest";
import { catalogReader, type CatalogDb } from "../../src/engine/schema.js";
import { DatabaseBroken, DbError, SafeDb, StatementTimeout } from "../../src/engine/safe-db.js";

/** A stand-in database whose query answers come from a list, one per call. */
function fakeDb(answers: (Error | Record<string, unknown>[])[]) {
  const log: string[] = [];
  const db: CatalogDb = {
    query: <T>(sql: string): Promise<T[]> => {
      log.push(`query ${sql}`);
      const next = answers.shift() ?? [];
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next as T[]);
    },
    exec: (sql: string): Promise<void> => {
      log.push(`exec ${sql}`);
      return Promise.resolve();
    },
  };
  return { db, log };
}

describe("catalogReader", () => {
  it("asks once more after a timeout, with the catalog settings put back first", async () => {
    const { db, log } = fakeDb([new StatementTimeout("slow"), [{ name: "orders" }]]);
    const problems: string[] = [];
    const incomplete: string[] = [];
    const rows = await catalogReader(db, problems, incomplete).rows("tables", "select tables");
    expect(rows).toEqual([{ name: "orders" }]);
    expect(log).toEqual([
      "query select tables",
      "exec reset all; reset role; set search_path = pg_catalog, pg_temp;",
      "query select tables",
    ]);
    expect([...problems, ...incomplete]).toEqual([]);
  });

  it("a read that times out twice is incomplete (it blocks the gate), not an empty answer said quietly", async () => {
    const { db } = fakeDb([new StatementTimeout("slow"), new StatementTimeout("slow")]);
    const problems: string[] = [];
    const incomplete: string[] = [];
    expect(await catalogReader(db, problems, incomplete).rows("tables", "q")).toEqual([]);
    expect(problems).toEqual([]);
    expect(incomplete).toHaveLength(1);
    expect(incomplete[0]).toMatch(/^Couldn't read tables: took too long/);
  });

  it("a read Postgres refuses is a problem, asked only once", async () => {
    const { db, log } = fakeDb([new DbError('relation "storage.buckets" does not exist', "42P01")]);
    const problems: string[] = [];
    const incomplete: string[] = [];
    expect(await catalogReader(db, problems, incomplete).rows("buckets", "q")).toEqual([]);
    expect(problems).toHaveLength(1);
    expect(incomplete).toEqual([]);
    expect(log).toHaveLength(1);
  });

  it("a failed rebuild is incomplete, and is not asked again", async () => {
    const { db, log } = fakeDb([new DatabaseBroken("rebuild failed")]);
    const incomplete: string[] = [];
    await catalogReader(db, [], incomplete).rows("tables", "q");
    expect(incomplete).toHaveLength(1);
    expect(log).toHaveLength(1);
  });

  it("privilege: a refused question is no; a timed-out one is asked again; one that can't be answered throws", async () => {
    const no = fakeDb([new DbError("no such table", "42P01")]);
    expect(await catalogReader(no.db, [], []).privilege("q", [])).toBe(false);

    const again = fakeDb([new StatementTimeout("slow"), [{ ok: true }]]);
    expect(await catalogReader(again.db, [], []).privilege("q", [])).toBe(true);

    const never = fakeDb([new StatementTimeout("slow"), new StatementTimeout("slow")]);
    await expect(catalogReader(never.db, [], []).privilege("q", [])).rejects.toThrow(
      /didn't answer a privilege question/,
    );

    const broken = fakeDb([new DatabaseBroken("rebuild failed")]);
    await expect(catalogReader(broken.db, [], []).privilege("q", [])).rejects.toThrow(
      /didn't answer a privilege question/,
    );
  });
});

describe("SafeDb after a failed rebuild", () => {
  it("runs nothing more, so nothing reads a database missing the app's statements", async () => {
    const db = new SafeDb({ replayMs: 200 });
    await db.exec("create table public.kept (n int);", { remember: true });
    // Remembered, so it is replayed after a timeout, where it can't finish in 200 ms.
    await db.exec("select pg_sleep(1);", { remember: true, timeoutMs: 10_000 });
    await expect(db.query("select pg_sleep(30)", [], 300)).rejects.toBeInstanceOf(DatabaseBroken);
    expect(db.broken).toBe(true);
    await expect(db.query("select 1")).rejects.toBeInstanceOf(DatabaseBroken);
    await expect(db.exec("select 1")).rejects.toBeInstanceOf(DatabaseBroken);
    await db.close();
  }, 60_000);
});
