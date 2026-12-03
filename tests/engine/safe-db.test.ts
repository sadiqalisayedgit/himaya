import { describe, expect, it, vi } from "vitest";
import { DbError, SafeDb } from "../../src/engine/safe-db.js";

describe("SafeDb reuse", () => {
  it("a reused worker starts every database empty: nothing carries over", async () => {
    const a = new SafeDb();
    await a.exec(
      "create table public.leftover (secret text); insert into public.leftover values ('x');",
    );
    await a.exec("create role leftover_role;");
    await a.close();
    const b = new SafeDb();
    const [row] = await b.query<{ t: string | null; r: number }>(
      "select to_regclass('public.leftover')::text as t, (select count(*)::int from pg_roles where rolname = 'leftover_role') as r",
    );
    expect(row).toEqual({ t: null, r: 0 });
    await b.close();
  }, 60_000);

  it("reports Postgres error codes", async () => {
    const db = new SafeDb();
    await db.exec("create table public.t (n int check (n > 0));");
    const err = await db.query("insert into public.t values (0)").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DbError);
    expect((err as DbError).code).toBe("23514");
    await db.close();
  }, 60_000);

  it("databases started from the same setup copy share nothing, and a restart keeps the setup", async () => {
    const setup =
      "create schema himaya_setup; create table himaya_setup.marker (n int); insert into himaya_setup.marker values (1);";
    const a = new SafeDb();
    await a.useBase(setup);
    await a.exec("insert into himaya_setup.marker values (2); create table public.leak (x int);");
    await a.close();
    const b = new SafeDb();
    await b.useBase(setup);
    const rows = await b.query<{ n: number }>("select n from himaya_setup.marker order by n");
    expect(rows.map((r) => r.n)).toEqual([1]);
    expect(
      (await b.query<{ t: string | null }>("select to_regclass('public.leak')::text as t"))[0]?.t,
    ).toBeNull();
    // A statement that never ends is stopped; the rebuilt database still has the setup.
    await b.exec("create table public.kept (x int);", { remember: true });
    await expect(b.query("select pg_sleep(30)", [], 300)).rejects.toThrow();
    const after = await b.query<{ s: string | null; k: string | null }>(
      "select to_regclass('himaya_setup.marker')::text as s, to_regclass('public.kept')::text as k",
    );
    expect(after[0]).toEqual({ s: "himaya_setup.marker", k: "kept" });
    await b.close();
  }, 120_000);

  it("loading the engine in a new worker doesn't count against the first statement's limit, which still holds", async () => {
    // A fresh copy of the module: no idle workers and no saved empty database, so every worker
    // starts cold (about 2.5 s even on a quiet machine). The path that failed on CI: a second
    // database reusing a saved setup starts with no worker, and its first migration has 200 ms (a quiet start takes about 0.5 s; the statement, 3 ms).
    vi.resetModules();
    const fresh = await import("../../src/engine/safe-db.js");
    const setup = "create schema himaya_cold; create table himaya_cold.marker (k text);";
    const a = new fresh.SafeDb();
    await a.useBase(setup);
    const b = new fresh.SafeDb();
    await b.useBase(setup);
    await b.exec("create table public.t (n int);", { remember: true, timeoutMs: 200 });
    const slow = await b.query("select pg_sleep(5)", [], 500).catch((e: unknown) => e);
    expect(slow).toBeInstanceOf(fresh.StatementTimeout);
    await Promise.all([a.close(), b.close()]);
  }, 120_000);
});
