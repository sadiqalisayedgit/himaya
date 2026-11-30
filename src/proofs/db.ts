/**
 * Database probes (ARCHITECTURE: Proving fixes, DATA checks): PGlite with the Supabase stand-in, as
 * a visitor, user A, user B and the server, on rows generated to fit the schema. Every probe runs
 * inside one transaction that is rolled back, each action in its own savepoint.
 */
import { randomUUID } from "node:crypto";
import type { Schema, TableInfo } from "../engine/schema.js";
import type { ColumnPath } from "../promises/schema.js";
import {
  CantCheck,
  SERVER,
  VISITOR,
  World,
  q,
  signedIn,
  type Principal,
} from "../promises/world.js";
import type { FileEdit } from "../fixes/diff.js";
import type { Tree } from "./tree.js";
import type { ProbeResult } from "./types.js";

export type DbProbe = { name: string; legit: boolean; held: () => Promise<boolean> };

/** Runs probes built on a fresh world; a world Himaya can't build gives no probes (never a pass). */
export async function runDbProbes(
  tree: Tree,
  build: (w: World, schema: Schema) => Promise<DbProbe[]>,
): Promise<ProbeResult[]> {
  const schema = await tree.schema();
  if (!schema) return [];
  const w = new World(schema.db, schema, tree.ctx.profile.seed);
  await w.begin();
  try {
    let probes: DbProbe[];
    try {
      probes = await build(w, schema);
    } catch (e) {
      if (e instanceof CantCheck) return [];
      throw e;
    }
    const out: ProbeResult[] = [];
    for (const p of probes) {
      try {
        out.push({ name: p.name, legit: p.legit, held: await p.held() });
      } catch (e) {
        out.push({
          name: p.name,
          legit: p.legit,
          held: null,
          detail: e instanceof Error ? (e.message.split("\n")[0] ?? "") : "couldn't run",
        });
      }
    }
    return out;
  } finally {
    await w.end();
  }
}

const words = (s: string) => s.replace(/_/g, " ");

/** Who owns a table's rows: a column naming a user, or one hop through a foreign key. */
export function ownerPath(schema: Schema, table: string): ColumnPath | null {
  const t = schema.tables.find((x) => x.schema === "public" && x.name === table);
  if (!t) return null;
  const direct = (x: TableInfo) =>
    x.foreignKeys.find(
      (f) => f.refSchema === "auth" && f.refTable === "users" && f.columns.length === 1,
    )?.columns[0];
  const own = direct(t);
  if (own) return { column: own };
  for (const fk of t.foreignKeys) {
    if (fk.columns.length !== 1 || fk.refSchema !== "public") continue;
    const parent = schema.tables.find((x) => x.schema === "public" && x.name === fk.refTable);
    const parentOwner = parent && direct(parent);
    if (parentOwner)
      return { column: fk.columns[0] ?? "", via: { table: fk.refTable, column: parentOwner } };
  }
  return null;
}

/** The SQL that says "this row belongs to the signed-in user". */
export function ownerSql(table: string, path: ColumnPath): string {
  if (!path.via) return `${q(path.column)} = (select auth.uid())`;
  return `exists (select 1 from public.${q(path.via.table)} p where p.id = ${q(table)}.${q(path.column)} and p.${q(path.via.column)} = (select auth.uid()))`;
}

async function ownerValue(
  w: World,
  table: string,
  path: ColumnPath,
  user: string,
): Promise<unknown> {
  if (!path.via) return user;
  const parent = await w.insert(path.via.table, { [path.via.column]: user });
  const fk = w.table(table).foreignKeys.find((f) => f.columns[0] === path.column);
  return parent[fk?.refColumns[0] ?? w.pk(path.via.table)];
}

export type OwnerAction = "read" | "change" | "delete" | "add";

/**
 * The owner grid for one table: other customers and visitors trying to read, change, delete and
 * add a customer's rows (and to hand a row to someone else), plus the owner's own actions as
 * legitimate use. Names are stable, so a proof file can list them.
 */
export async function ownerGrid(
  w: World,
  table: string,
  path: ColumnPath,
  legit: readonly OwnerAction[],
  /** The profile says everyone may read this table (public_tables): reads aren't attacks. */
  publicRead = false,
): Promise<DbProbe[]> {
  const pk = w.pk(table);
  const a = await w.user("user-a");
  const b = await w.user("user-b");
  const ownA = await ownerValue(w, table, path, a);
  const ownB = await ownerValue(w, table, path, b);
  const row = await w.insert(table, { [path.column]: ownA });
  const id = row[pk];
  const A = signedIn("user A", a);
  const B = signedIn("user B", b);
  const change = await w.changeFor(table, id, [path.column]);
  const fresh = await w.values(table, { [path.column]: ownA });
  delete fresh[pk];
  const mine = await w.values(table, { [path.column]: ownA });
  delete mine[pk];
  const t = words(table);
  const probes: DbProbe[] = [
    {
      name: `another signed-in customer could read a customer's ${t}`,
      legit: false,
      held: async () => (await w.visible(B, table, [id])) === 0,
    },
    {
      name: `a visitor who isn't signed in could read a customer's ${t}`,
      legit: false,
      held: async () => (await w.visible(VISITOR, table, [id])) === 0,
    },
    {
      name: `another signed-in customer could change a customer's ${t}`,
      legit: false,
      held: async () => (await w.update(B, table, id, change.sql, change.params)) === 0,
    },
    {
      name: `another signed-in customer could delete a customer's ${t}`,
      legit: false,
      held: async () => (await w.remove(B, table, id)) === 0,
    },
    {
      name: `a visitor who isn't signed in could change a customer's ${t}`,
      legit: false,
      held: async () => (await w.update(VISITOR, table, id, change.sql, change.params)) === 0,
    },
    {
      name: `a visitor who isn't signed in could delete a customer's ${t}`,
      legit: false,
      held: async () => (await w.remove(VISITOR, table, id)) === 0,
    },
    {
      name: `another signed-in customer could add ${t} rows owned by someone else`,
      legit: false,
      held: async () => !(await w.canInsert(B, table, fresh)),
    },
    {
      name: `a visitor who isn't signed in could add ${t} rows for a customer`,
      legit: false,
      held: async () => !(await w.canInsert(VISITOR, table, fresh)),
    },
  ];
  if (publicRead) {
    probes.splice(0, probes.length, ...probes.filter((p) => !/could read/.test(p.name)));
    probes.push({
      name: `a visitor can still read ${t}`,
      legit: true,
      held: async () => (await w.visible(VISITOR, table, [id])) === 1,
    });
  }
  if (!path.via)
    probes.push({
      name: `a customer could hand their ${t} row to another customer`,
      legit: false,
      held: async () => (await w.update(A, table, id, `${q(path.column)} = $1`, [ownB])) === 0,
    });
  const own: Record<OwnerAction, DbProbe> = {
    read: {
      name: `a customer can read their own ${t}`,
      legit: true,
      held: async () => (await w.visible(A, table, [id])) === 1,
    },
    change: {
      name: `a customer can change their own ${t}`,
      legit: true,
      held: async () => (await w.update(A, table, id, change.sql, change.params)) === 1,
    },
    delete: {
      name: `a customer can delete their own ${t}`,
      legit: true,
      held: async () => (await w.remove(A, table, id)) === 1,
    },
    add: {
      name: `a customer can add their own ${t}`,
      legit: true,
      held: async () => w.canInsert(A, table, mine),
    },
  };
  return [...probes, ...legit.map((x) => own[x])];
}

/** Probes for a table with no owner column: nobody but the server reaches it. */
export async function serverOnlyGrid(w: World, table: string): Promise<DbProbe[]> {
  const pk = w.pk(table);
  const row = await w.insert(table, {});
  const id = row[pk];
  const a = signedIn("user A", await w.user("user-a"));
  const change = await w.changeFor(table, id, []);
  const fresh = await w.values(table, {});
  delete fresh[pk];
  const t = words(table);
  return [
    ...[VISITOR, a].flatMap((who): DbProbe[] => {
      const name = who === VISITOR ? "a visitor who isn't signed in" : "a signed-in customer";
      return [
        {
          name: `${name} could read ${t}`,
          legit: false,
          held: async () => (await w.visible(who, table, [id])) === 0,
        },
        {
          name: `${name} could change ${t}`,
          legit: false,
          held: async () => (await w.update(who, table, id, change.sql, change.params)) === 0,
        },
        {
          name: `${name} could delete ${t}`,
          legit: false,
          held: async () => (await w.remove(who, table, id)) === 0,
        },
        {
          name: `${name} could add ${t} rows`,
          legit: false,
          held: async () => !(await w.canInsert(who, table, fresh)),
        },
      ];
    }),
    {
      name: `the app's server can still read ${t}`,
      legit: true,
      held: async () => (await w.visible(SERVER, table, [id])) === 1,
    },
  ];
}

/** Rows returned by a no-argument function or a view, as `who`, that include `id` (0 when refused). */
export async function seesThrough(
  w: World,
  who: Principal,
  source: string,
  idColumn: string,
  id: unknown,
): Promise<number> {
  const r = await w.as(who, () =>
    w.db.query<{ n: number }>(
      `select count(*)::int as n from ${source} x where x.${q(idColumn)} = $1`,
      [id],
    ),
  );
  return r === "refused" ? 0 : (r[0]?.n ?? 0);
}

export { randomUUID };

/** The name of the next migration file: one second after the newest, so it always sorts last. */
export function nextMigration(tree: Tree, slug: string): string {
  const names = tree.ctx.discovered.supabase.migrations.map((m) => m.split("/").pop() ?? "");
  const stamps = names
    .map((n) => /^(\d{14})_/.exec(n)?.[1])
    .filter((s): s is string => !!s)
    .sort();
  const last = stamps[stamps.length - 1];
  let next = "20260101000000";
  if (last) {
    const d = new Date(
      Date.UTC(
        Number(last.slice(0, 4)),
        Number(last.slice(4, 6)) - 1,
        Number(last.slice(6, 8)),
        Number(last.slice(8, 10)),
        Number(last.slice(10, 12)),
        Number(last.slice(12, 14)) + 1,
      ),
    );
    const p = (x: number, w = 2) => String(x).padStart(w, "0");
    next = `${p(d.getUTCFullYear(), 4)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
  }
  return `supabase/migrations/${next}_himaya_${slug}.sql`;
}

export function newMigration(tree: Tree, slug: string, lines: readonly string[]): FileEdit {
  return { path: nextMigration(tree, slug), before: null, after: lines.join("\n") + "\n" };
}
