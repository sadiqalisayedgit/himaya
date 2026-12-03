/**
 * On a busy machine: loading the database engine doesn't count against the migrations' time, a
 * whole migration file that runs out of time still leaves time to apply it statement by statement,
 * a database thread that stops fails its statements at once (and the database is rebuilt), and
 * migrations cut short by their time limit are a time-limit note the CI gate blocks on.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Worker } from "node:worker_threads";
import { loadSchema, MIGRATION_TIME_LIMIT } from "../../src/engine/schema.js";
import { EngineStartFailed, SafeDb, WorkerStopped } from "../../src/engine/safe-db.js";
import { schemaNotes } from "../../src/engine/scan.js";
import { INCOMPLETE_KINDS } from "../../src/report/gate.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("migration time budget", () => {
  it("starts after the database engine is ready, not before", async () => {
    // Start-up made slow on purpose: longer than the whole time budget below.
    const opened = vi.spyOn(SafeDb.prototype, "open").mockImplementation(async function (
      this: SafeDb,
    ) {
      await new Promise((r) => setTimeout(r, 1_500));
      await (this as unknown as { ready(): Promise<unknown> }).ready();
    });
    const sql =
      "create table public.first (id int);\nselect no_such_function();\ncreate table public.after_failure (id int);\n";
    const s = await loadSchema([{ path: "m.sql", text: sql }], { timeLimitMs: 1_000 });
    try {
      expect(s.skipped.map((x) => x.reason)).not.toContain(MIGRATION_TIME_LIMIT);
      expect(s.tables.map((t) => t.name)).toContain("after_failure");
      expect(opened).toHaveBeenCalledTimes(1);
    } finally {
      await s.close();
    }
  }, 60_000);

  it("a whole file that runs out of time still gets one statement's limit to apply it statement by statement", async () => {
    const sql = "create table public.kept (id int);\nselect pg_sleep(2);\n";
    // The whole file stops at 1.2 s, long after the 50 ms budget; the table still gets made.
    const s = await loadSchema([{ path: "m.sql", text: sql }], {
      timeLimitMs: 50,
      statementMs: 600,
    });
    try {
      expect(s.tables.map((t) => t.name)).toContain("kept");
      expect(s.skipped.map((x) => x.line)).toEqual([2]);
    } finally {
      await s.close();
    }
  }, 60_000);

  it("no migration file starts once the time is up, so slow files can't run on unbounded", async () => {
    const slow = (t: string) => `create table public.${t} (id int);\nselect pg_sleep(2);\n`;
    const s = await loadSchema(
      [
        { path: "a.sql", text: slow("first_file") },
        { path: "b.sql", text: slow("second_file") },
      ],
      { timeLimitMs: 50, statementMs: 600 },
    );
    try {
      const names = s.tables.map((t) => t.name);
      expect(names).toContain("first_file");
      expect(names).not.toContain("second_file");
      expect(s.skipped.filter((x) => x.file === "b.sql").map((x) => x.reason)).toEqual([
        MIGRATION_TIME_LIMIT,
      ]);
    } finally {
      await s.close();
    }
  }, 60_000);

  it("migrations cut short by the time limit are a time-limit note, which blocks the gate", () => {
    const notes = schemaNotes({
      skipped: [{ file: "m.sql", line: 3, reason: MIGRATION_TIME_LIMIT }],
      problems: [],
      incomplete: [],
    });
    expect(notes.map((n) => n.kind)).toEqual(["migration-skipped", "time-limit"]);
    expect(INCOMPLETE_KINDS.has("time-limit")).toBe(true);
    // Himaya's own database stopping is Himaya's failure, and blocks the gate too.
    const own = schemaNotes({
      skipped: [{ file: "m.sql", line: 3, reason: "Himaya's own database stopped", himaya: true }],
      problems: [],
      incomplete: [],
    });
    expect(own.map((n) => n.kind)).toEqual(["migration-skipped", "schema-incomplete"]);
    expect(INCOMPLETE_KINDS.has("schema-incomplete")).toBe(true);
    // A statement skipped for its own error is not a time limit.
    expect(
      schemaNotes({
        skipped: [{ file: "m.sql", line: 3, reason: "syntax error" }],
        problems: [],
        incomplete: [],
      }).map((n) => n.kind),
    ).toEqual(["migration-skipped"]);
  });
});

describe("a database thread that stops", () => {
  it("fails the waiting statement at once, and the database is rebuilt with what it had", async () => {
    const db = new SafeDb();
    await db.exec("create table public.kept (id int);", { remember: true });
    const slow = db.query("select pg_sleep(20)", [], 60_000);
    await new Promise((r) => setTimeout(r, 500));
    const started = Date.now();
    // Stopped from outside, as the system might.
    await (db as unknown as { worker: Worker }).worker.terminate();
    await expect(slow).rejects.toBeInstanceOf(WorkerStopped);
    expect(Date.now() - started).toBeLessThan(10_000);
    const rows = await db.query<{ t: string | null }>(
      "select to_regclass('public.kept')::text as t",
    );
    expect(rows).toEqual([{ t: "kept" }]);
    await db.close();
  }, 60_000);

  it("a thread that crashes is handled the same way: the database is rebuilt", async () => {
    const db = new SafeDb();
    await db.exec("create table public.kept (id int);", { remember: true });
    const slow = db.query("select pg_sleep(20)", [], 60_000);
    await new Promise((r) => setTimeout(r, 500));
    (db as unknown as { worker: Worker }).worker.emit("error", new Error("simulated crash"));
    await expect(slow).rejects.toBeInstanceOf(WorkerStopped);
    const rows = await db.query<{ t: string | null }>(
      "select to_regclass('public.kept')::text as t",
    );
    expect(rows).toEqual([{ t: "kept" }]);
    await db.close();
  }, 60_000);

  it("statements that fail together wait for one rebuild, and the database still works", async () => {
    const db = new SafeDb();
    await db.exec("create table public.kept (id int);", { remember: true });
    const a = db.query("select pg_sleep(20)", [], 60_000);
    const b = db.query("select pg_sleep(20)", [], 60_000);
    await new Promise((r) => setTimeout(r, 500));
    await (db as unknown as { worker: Worker }).worker.terminate();
    await expect(a).rejects.toBeInstanceOf(WorkerStopped);
    await expect(b).rejects.toBeInstanceOf(WorkerStopped);
    expect(db.broken).toBe(false);
    const rows = await db.query<{ t: string | null }>(
      "select to_regclass('public.kept')::text as t",
    );
    expect(rows).toEqual([{ t: "kept" }]);
    await db.close();
  }, 60_000);

  it("a thread that stops while the engine loads is Himaya's start-up failure", async () => {
    const db = new SafeDb();
    const first = db.query("select 1");
    void (db as unknown as { worker: Worker }).worker.terminate();
    await expect(first).rejects.toBeInstanceOf(EngineStartFailed);
    await db.close();
  }, 60_000);

  it("an idle thread that stopped is never handed to the next database", async () => {
    const a = new SafeDb();
    await a.query("select 1");
    const pooled = (a as unknown as { worker: Worker }).worker;
    await a.close();
    await pooled.terminate();
    const b = new SafeDb();
    const started = Date.now();
    expect(await b.query<{ n: number }>("select 1 as n")).toEqual([{ n: 1 }]);
    // A dead thread would leave this waiting for the 120 s start-up limit.
    expect(Date.now() - started).toBeLessThan(30_000);
    await b.close();
  }, 60_000);
});
