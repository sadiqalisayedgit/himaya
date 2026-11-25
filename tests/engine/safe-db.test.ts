import { describe, expect, it } from "vitest";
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
});
