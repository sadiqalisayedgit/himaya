/**
 * Runs PGlite in a worker thread so a statement that never ends can be stopped by terminating the
 * thread (PGlite ignores statement_timeout). Self-contained on purpose: it imports nothing from
 * Himaya, so it can run from source in tests and from dist in the CLI.
 */
import { parentPort, workerData } from "node:worker_threads";
import { PGlite } from "@electric-sql/pglite";

type Request = {
  id: number;
  kind: "exec" | "query" | "close" | "base" | "dump";
  sql: string;
  params?: unknown[];
  snapshot?: ArrayBuffer;
};

/**
 * Starting an empty PGlite takes about two seconds; restoring a copy of one made earlier in the
 * same process takes a fraction of that. The copy is always of a fresh, empty database made by
 * this process (never from disk), and is taken before any project SQL runs.
 */
/** This worker's own copy, for the next database it opens after a close. */
let localSnapshot: ArrayBuffer | null = null;
/** A copy to start the next database from (the Supabase setup already applied), if asked. */
let nextBase: ArrayBuffer | null = null;

/**
 * PGlite's own start options plus a smaller memory budget: Himaya's databases hold a schema and a
 * few generated rows, and the default 128 MB of shared buffers only slows every start.
 */
const START_PARAMS = [
  ...PGlite.defaultStartParams,
  "-c",
  "shared_buffers=16MB",
  "-c",
  "max_connections=10",
];

async function open(port: NonNullable<typeof parentPort>): Promise<PGlite> {
  const data: unknown = workerData;
  const snapshot =
    data && typeof data === "object" && "snapshot" in data && data.snapshot instanceof ArrayBuffer
      ? data.snapshot
      : null;
  const copy = nextBase ?? snapshot ?? localSnapshot;
  if (copy) return PGlite.create({ loadDataDir: new Blob([copy]), startParams: START_PARAMS });
  const db = await PGlite.create({ startParams: START_PARAMS });
  // Postgres's two spare template databases are never used (Himaya works in one database), but
  // they hold most of the files every later copy has to recreate. Without them a copy opens about
  // a quarter faster. A migration that creates a database is then skipped with a note.
  for (const sql of [
    "alter database template1 is_template false",
    "drop database template1",
    "alter database template0 is_template false",
    "drop database template0",
    "checkpoint",
  ]) {
    try {
      await db.exec(sql);
    } catch {
      // Keep whatever was dropped; the copy still works with them.
    }
  }
  try {
    const blob = await db.dumpDataDir("none");
    localSnapshot = await blob.arrayBuffer();
    const bytes = localSnapshot.slice(0);
    port.postMessage({ id: 0, ok: true, snapshot: bytes }, [bytes]);
  } catch {
    // No copy: later databases start the slow way.
  }
  return db;
}

const port = parentPort;
if (port) {
  let ready: Promise<PGlite> | null = null;
  port.on("message", (msg: Request) => {
    // Chosen before anything opens the database, so it applies to the next one.
    if (msg.kind === "base") {
      nextBase = ready === null && msg.snapshot instanceof ArrayBuffer ? msg.snapshot : nextBase;
      return;
    }
    void (async () => {
      try {
        ready ??= open(port);
        const db = await ready;
        if (msg.kind === "close") {
          await db.close();
          // The next database this worker serves starts fresh from the empty copy.
          ready = null;
          nextBase = null;
          port.postMessage({ id: msg.id, ok: true });
          return;
        }
        if (msg.kind === "dump") {
          const bytes = await (await db.dumpDataDir("none")).arrayBuffer();
          port.postMessage({ id: msg.id, ok: true, snapshot: bytes }, [bytes]);
          return;
        }
        if (msg.kind === "exec") {
          await db.exec(msg.sql);
          port.postMessage({ id: msg.id, ok: true });
          return;
        }
        const r = await db.query(msg.sql, msg.params ?? []);
        port.postMessage({ id: msg.id, ok: true, rows: r.rows });
      } catch (e) {
        const code =
          typeof e === "object" && e !== null && "code" in e && typeof e.code === "string"
            ? e.code
            : undefined;
        port.postMessage({
          id: msg.id,
          ok: false,
          error: e instanceof Error ? e.message : String(e),
          ...(code ? { code } : {}),
        });
      }
    })();
  });
}
