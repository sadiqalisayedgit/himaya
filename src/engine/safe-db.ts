/**
 * An in-memory Postgres (PGlite) in a worker thread, with a time limit on every call. If a call
 * runs too long, the thread is terminated and the database is rebuilt by replaying the
 * statements that succeeded before it (SELF-DEFENCE §4: per-statement timeout for migrations).
 */
import { Worker } from "node:worker_threads";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { setFlagsFromString } from "node:v8";

/*
 * Node 24's V8 can abort the whole process (SIGTRAP, "Check failed: jit_page.has_value()") when a
 * worker thread running WebAssembly is terminated while wasm code is being garbage-collected
 * (nodejs/node#66366; the V8 fix isn't in a Node 24 release yet). Himaya terminates database
 * workers on purpose when a statement runs too long, so a scan could be killed outright. Turning
 * wasm code GC off before any worker starts avoids it; it is process-wide and harmless elsewhere
 * (the database engine's code is compiled once and kept).
 */
setFlagsFromString("--no-wasm-code-gc");

export class StatementTimeout extends Error {}

/**
 * The database thread stopped without answering (it crashed or was stopped by the system). Handled
 * like a timeout: the database is rebuilt from its journal before anything else runs.
 */
export class WorkerStopped extends StatementTimeout {}

/** Himaya's own database engine didn't start: no statement of the app's ran, and none is retried. */
export class EngineStartFailed extends Error {}

/**
 * The database couldn't be rebuilt after a timeout: it would be missing the app's migrations, so
 * every later statement refuses to run rather than read an incomplete database.
 */
export class DatabaseBroken extends Error {}

/** A statement Postgres refused, with its SQLSTATE code when known (42501: permission, P0001: raised). */
export class DbError extends Error {
  constructor(
    message: string,
    readonly code: string | undefined,
  ) {
    super(message);
  }
}

type Reply = {
  id: number;
  ok: boolean;
  rows?: unknown[];
  error?: string;
  code?: string;
  snapshot?: ArrayBuffer;
};

/** A copy of a fresh, empty database made by this process; see pg-worker.ts. */
let emptySnapshot: ArrayBuffer | null = null;

/** Copies of databases with a setup script already applied, by the script's text. */
const baseSnapshots = new Map<string, ArrayBuffer>();

/**
 * A few idle workers kept after their databases are closed. The next user gets a brand-new
 * database restored from the empty copy, so nothing carries over, but the worker's already-loaded
 * Postgres engine saves about half a second per database. Several, because a diff or a promise
 * grid holds more than one database at a time.
 */
const idle: Worker[] = [];
const MAX_IDLE = 3;

function workerUrl(): URL {
  const js = new URL("./pg-worker.js", import.meta.url);
  return existsSync(fileURLToPath(js)) ? js : new URL("./pg-worker.ts", import.meta.url);
}

export const DEFAULT_STATEMENT_MS = 10_000;
/**
 * How long a new worker may take to load the database engine and open its database, before any
 * statement's own time limit starts. Loading is ours, not the app's, and on a busy machine it can
 * take far longer than the 2.5 s it takes when quiet: counted against the first migration's limit,
 * it made the migration "time out" before it ran, and the scan then skipped it.
 */
const STARTUP_MS = 120_000;

export class SafeDb {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void }>();
  /** Statements to replay after a restart, in order. */
  private journal: string[] = [];
  /** The copy this database starts from (and restarts from), when set up with `useBase`. */
  private base: ArrayBuffer | null = null;
  /** A new worker's start, while it is loading (statements wait for it, untimed by their own limit). */
  private starting: Promise<void> | null = null;
  /** The rebuild in progress after a timeout, if any. */
  private restarting: Promise<void> | null = null;
  /** Set when a rebuild failed; nothing runs on this database after that. */
  private brokenAfterRebuild = false;
  /** The limit for each replayed statement during a rebuild. */
  private readonly replayMs: number;

  constructor(opts: { replayMs?: number } = {}) {
    this.replayMs = opts.replayMs ?? DEFAULT_STATEMENT_MS * 3;
  }

  /** True once a rebuild after a timeout has failed. */
  get broken(): boolean {
    return this.brokenAfterRebuild;
  }

  private start(): Worker {
    let reused = idle.pop();
    // An idle thread that has stopped since is dropped (its exit listener normally removes it).
    while (reused && reused.threadId === -1) reused = idle.pop();
    const w =
      reused ??
      new Worker(workerUrl(), emptySnapshot ? { workerData: { snapshot: emptySnapshot } } : {});
    w.removeAllListeners("exit");
    w.on("message", (r: Reply) => {
      if (r.id === 0) {
        if (r.snapshot instanceof ArrayBuffer) emptySnapshot ??= r.snapshot;
        return;
      }
      const p = this.pending.get(r.id);
      if (p) {
        this.pending.delete(r.id);
        p.resolve(r);
      }
    });
    // A thread that crashes (an uncaught error, out of memory) is handled like one that stops:
    // its statements fail as WorkerStopped, so the database is rebuilt before anything else runs.
    w.on("error", (e) => {
      if (this.worker === w) this.worker = null;
      void w.terminate();
      for (const p of this.pending.values())
        p.reject(new WorkerStopped("Himaya's database thread stopped unexpectedly.", { cause: e }));
      this.pending.clear();
    });
    // A thread that stops while statements wait would otherwise leave them waiting out their
    // whole time limit; they fail at once instead, and the database is rebuilt.
    w.on("exit", () => {
      if (this.worker !== w) return;
      this.worker = null;
      for (const p of this.pending.values())
        p.reject(new WorkerStopped("Himaya's database thread stopped unexpectedly."));
      this.pending.clear();
    });
    w.unref();
    this.worker = w;
    // Messages are handled in order, so the base is chosen before the database opens.
    if (this.base) w.postMessage({ id: -1, kind: "base", sql: "", snapshot: this.base });
    return w;
  }

  /**
   * Starts this database from `setupSql` already applied: from a copy made earlier in this
   * process when there is one, otherwise by running it once and keeping a copy. Call it first.
   * The first run also starts the database engine, which takes a while on a slow or hot laptop,
   * so it gets a generous limit; it runs once per process.
   */
  async useBase(setupSql: string, timeoutMs = 120_000): Promise<void> {
    const saved = baseSnapshots.get(setupSql);
    if (saved && !this.worker) {
      this.base = saved;
      return;
    }
    await this.exec(setupSql, { remember: true, timeoutMs });
    const r = await this.send("dump", "", undefined, timeoutMs);
    if (r.ok && r.snapshot instanceof ArrayBuffer && !baseSnapshots.has(setupSql))
      baseSnapshots.set(setupSql, r.snapshot);
  }

  /**
   * Starts the database engine and opens the database now (statements otherwise start it on first
   * use), so that a caller's own time budget doesn't include loading the engine.
   */
  async open(): Promise<void> {
    if (this.brokenAfterRebuild)
      throw new DatabaseBroken("Himaya's database couldn't be rebuilt, so this wasn't run.");
    await this.ready();
  }

  /** A worker that has loaded the database engine and opened its database. */
  private async ready(): Promise<Worker> {
    if (!this.worker) {
      const w = this.start();
      const starting = this.post(w, "query", "select 1", undefined, STARTUP_MS).then((r) => {
        if (!r.ok) throw new Error(r.error ?? "open failed");
      });
      this.starting = starting;
      try {
        await starting;
      } catch {
        if (this.worker === w) this.worker = null;
        void w.terminate();
        throw new EngineStartFailed("Himaya's database engine didn't start, so this wasn't run.");
      } finally {
        if (this.starting === starting) this.starting = null;
      }
    } else if (this.starting) {
      await this.starting.catch(() => {
        throw new EngineStartFailed("Himaya's database engine didn't start, so this wasn't run.");
      });
    }
    const w = this.worker;
    if (!w)
      throw new EngineStartFailed("Himaya's database engine didn't start, so this wasn't run.");
    return w;
  }

  private async send(
    kind: "exec" | "query" | "close" | "dump",
    sql: string,
    params: unknown[] | undefined,
    timeoutMs: number,
  ): Promise<Reply> {
    if (this.brokenAfterRebuild && kind !== "close")
      throw new DatabaseBroken(
        "Himaya's database couldn't be rebuilt after a slow statement, so this wasn't run.",
      );
    return this.post(await this.ready(), kind, sql, params, timeoutMs);
  }

  private post(
    w: Worker,
    kind: "exec" | "query" | "close" | "dump",
    sql: string,
    params: unknown[] | undefined,
    timeoutMs: number,
  ): Promise<Reply> {
    const id = this.nextId++;
    return new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        void w.terminate();
        if (this.worker === w) this.worker = null;
        reject(new StatementTimeout(`Stopped after ${Math.round(timeoutMs / 1000)} s.`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (r) => {
          clearTimeout(timer);
          resolve(r);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      w.postMessage({ id, kind, sql, ...(params ? { params } : {}) });
    });
  }

  /** Rebuilds the database in a fresh thread from the journal. */
  private restart(): Promise<void> {
    // One rebuild at a time: statements that fail together all wait for the same one.
    this.restarting ??= this.rebuild().finally(() => {
      this.restarting = null;
    });
    return this.restarting;
  }

  private async rebuild(): Promise<void> {
    try {
      for (const sql of this.journal) {
        const r = await this.send("exec", sql, undefined, this.replayMs);
        if (!r.ok) throw new Error("a replayed statement failed");
      }
    } catch (e) {
      this.brokenAfterRebuild = true;
      const w = this.worker;
      this.worker = null;
      if (w) void w.terminate();
      throw new DatabaseBroken(
        "Himaya's database couldn't be rebuilt after a slow statement, so the rest wasn't checked.",
        { cause: e },
      );
    }
  }

  /**
   * Runs SQL. With `remember`, a successful run is replayed after any later restart
   * (use it for the shim and for migrations, not for test queries).
   */
  async exec(sql: string, opts: { timeoutMs?: number; remember?: boolean } = {}): Promise<void> {
    try {
      const r = await this.send("exec", sql, undefined, opts.timeoutMs ?? DEFAULT_STATEMENT_MS);
      if (!r.ok) throw new DbError(r.error ?? "SQL failed", r.code);
      if (opts.remember) this.journal.push(sql);
    } catch (e) {
      if (e instanceof StatementTimeout) await this.restart();
      throw e;
    }
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
    timeoutMs = DEFAULT_STATEMENT_MS,
  ): Promise<T[]> {
    try {
      const r = await this.send("query", sql, params, timeoutMs);
      if (!r.ok) throw new DbError(r.error ?? "SQL failed", r.code);
      return (r.rows ?? []) as T[];
    } catch (e) {
      if (e instanceof StatementTimeout) await this.restart();
      throw e;
    }
  }

  async close(): Promise<void> {
    const w = this.worker;
    if (!w) return;
    let closed = false;
    try {
      closed = (await this.send("close", "", undefined, 5_000)).ok;
    } catch {
      // Terminated below.
    }
    this.worker = null;
    w.removeAllListeners("message");
    w.removeAllListeners("error");
    w.removeAllListeners("exit");
    if (closed && idle.length < MAX_IDLE) {
      idle.push(w);
      w.once("exit", () => {
        const i = idle.indexOf(w);
        if (i !== -1) idle.splice(i, 1);
      });
    } else await w.terminate();
  }
}
