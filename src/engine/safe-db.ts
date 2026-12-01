/**
 * An in-memory Postgres (PGlite) in a worker thread, with a time limit on every call. If a call
 * runs too long, the thread is terminated and the database is rebuilt by replaying the
 * statements that succeeded before it (SELF-DEFENCE §4: per-statement timeout for migrations).
 */
import { Worker } from "node:worker_threads";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export class StatementTimeout extends Error {}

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

export class SafeDb {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void }>();
  /** Statements to replay after a restart, in order. */
  private journal: string[] = [];
  /** The copy this database starts from (and restarts from), when set up with `useBase`. */
  private base: ArrayBuffer | null = null;

  private start(): Worker {
    const w =
      idle.pop() ??
      new Worker(workerUrl(), emptySnapshot ? { workerData: { snapshot: emptySnapshot } } : {});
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
    w.on("error", (e) => {
      for (const p of this.pending.values()) p.reject(e);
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

  private send(
    kind: "exec" | "query" | "close" | "dump",
    sql: string,
    params: unknown[] | undefined,
    timeoutMs: number,
  ): Promise<Reply> {
    const w = this.worker ?? this.start();
    const id = this.nextId++;
    return new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        void w.terminate();
        this.worker = null;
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
  private async restart(): Promise<void> {
    for (const sql of this.journal) {
      const r = await this.send("exec", sql, undefined, DEFAULT_STATEMENT_MS * 3);
      if (!r.ok) throw new Error("Could not rebuild the database after a timeout.");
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
    if (closed && idle.length < MAX_IDLE) idle.push(w);
    else await w.terminate();
  }
}
