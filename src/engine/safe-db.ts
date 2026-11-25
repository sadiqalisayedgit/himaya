/**
 * An in-memory Postgres (PGlite) in a worker thread, with a time limit on every call. If a call
 * runs too long, the thread is terminated and the database is rebuilt by replaying the
 * statements that succeeded before it (SELF-DEFENCE §4: per-statement timeout for migrations).
 */
import { Worker } from "node:worker_threads";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export class StatementTimeout extends Error {}

type Reply = {
  id: number;
  ok: boolean;
  rows?: unknown[];
  error?: string;
  snapshot?: ArrayBuffer;
};

/** A copy of a fresh, empty database made by this process; see pg-worker.ts. */
let emptySnapshot: ArrayBuffer | null = null;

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

  private start(): Worker {
    const w = new Worker(
      workerUrl(),
      emptySnapshot ? { workerData: { snapshot: emptySnapshot } } : {},
    );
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
    return w;
  }

  private send(
    kind: "exec" | "query" | "close",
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
      if (!r.ok) throw new Error(r.error ?? "SQL failed");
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
      if (!r.ok) throw new Error(r.error ?? "SQL failed");
      return (r.rows ?? []) as T[];
    } catch (e) {
      if (e instanceof StatementTimeout) await this.restart();
      throw e;
    }
  }

  async close(): Promise<void> {
    const w = this.worker;
    if (!w) return;
    try {
      await this.send("close", "", undefined, 5_000);
    } catch {
      // Terminated below either way.
    }
    await w.terminate();
    this.worker = null;
  }
}
