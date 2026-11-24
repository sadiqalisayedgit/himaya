/**
 * Runs PGlite in a worker thread so a statement that never ends can be stopped by terminating the
 * thread (PGlite ignores statement_timeout). Self-contained on purpose: it imports nothing from
 * Himaya, so it can run from source in tests and from dist in the CLI.
 */
import { parentPort } from "node:worker_threads";
import { PGlite } from "@electric-sql/pglite";

type Request = { id: number; kind: "exec" | "query" | "close"; sql: string; params?: unknown[] };

const port = parentPort;
if (port) {
  let db: PGlite | null = null;
  port.on("message", (msg: Request) => {
    void (async () => {
      try {
        db ??= new PGlite();
        if (msg.kind === "close") {
          await db.close();
          port.postMessage({ id: msg.id, ok: true });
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
        port.postMessage({
          id: msg.id,
          ok: false,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    })();
  });
}
