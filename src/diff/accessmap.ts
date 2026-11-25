/**
 * The access map (docs/ARCHITECTURE.md: Consequence diff): for every table, who can do what,
 * tried in PGlite on generated rows, plus the code exposures Himaya's detectors know so far and
 * each promise's status. Computed the same way on both sides of a change; no AI involved.
 */
import { createContext } from "../engine/scan.js";
import type { ScanContext } from "../engine/context.js";
import { sha256 } from "../engine/hash.js";
import type { Profile } from "../engine/profile.js";
import type { Schema, TableInfo } from "../engine/schema.js";
import { CantCheck, VISITOR, World, q, signedIn, type Principal } from "../promises/world.js";
import { checkPromises, type PromiseStatus } from "../promises/check.js";
import { CODE_KINDS, parsePromises } from "../promises/schema.js";
import { sec01 } from "../packs/nextjs/checks/sec01.js";
import { sec03 } from "../packs/supabase/checks/sec03.js";

export type Who = "visitor" | "own" | "other" | "signed-in" | "admin";
export type Action = "read" | "add" | "change" | "delete" | "give-away";

export type AccessMap = {
  /** table → "who:action" → allowed. Tables Himaya couldn't try are listed in `unknown`. */
  tables: Record<string, Record<string, boolean>>;
  unknown: Record<string, string>;
  /** Code exposures by key, with their plain-English sentence. */
  code: Record<string, string>;
  /** A code detector failed on this side, so code exposures can't be compared. */
  codeError: boolean;
  promises: Record<string, PromiseStatus>;
  /** Promise ids → the engine's own reading, for the broken-promise lines. */
  readBacks: Record<string, string>;
  /** Broken promise ids → the first failing case, in plain words. */
  failures: Record<string, string>;
};

/** Which column says who owns a row: the own-rows promise's, else one referencing auth.users. */
function ownerColumn(t: TableInfo, profile: Profile): string | null {
  for (const p of parsePromises(profile.promises).promises)
    if (p.kind === "own-rows" && p.table === t.name && !p.owner.via) return p.owner.column;
  const fk = t.foreignKeys.find(
    (f) => f.refSchema === "auth" && f.refTable === "users" && f.columns.length === 1,
  );
  return fk?.columns[0] ?? null;
}

async function tableAccess(
  w: World,
  t: TableInfo,
  profile: Profile,
): Promise<Record<string, boolean>> {
  const out: Record<string, boolean> = {};
  const pk = w.pk(t.name);
  const owner = ownerColumn(t, profile);
  const a = await w.user("map-a");
  const b = await w.user("map-b");
  const A = signedIn("user A", a);
  const B = signedIn("user B", b);
  const admin: Principal | null = profile.roleMembership.admin
    ? await w.member("map-admin", "admin", profile.roleMembership.admin)
    : null;
  const row = await w.insert(t.name, owner ? { [owner]: a } : {});
  const id = row[pk];
  const change = await w.changeFor(t.name, id, owner ? [owner] : []);
  // A new row for each attempt: owned by the person adding it ("own"), or by someone else.
  // When the owner column is the key (profiles.id = the user's id), each new row needs a new user.
  const newRow = async (ownerId: string | null) => {
    const v = await w.values(t.name, owner && ownerId ? { [owner]: ownerId } : {});
    if (pk !== owner) delete v[pk];
    return v;
  };
  const adder = signedIn("a new user", await w.user("map-new"));
  const can = {
    read: async (who: Principal) => (await w.visible(who, t.name, [id])) > 0,
    add: async (who: Principal, whoKey: Who) => {
      if (whoKey === "own") return w.canInsert(adder, t.name, await newRow(adder.sub ?? null));
      return w.canInsert(
        who,
        t.name,
        await newRow(owner ? await w.user(`map-owner-${whoKey}`) : null),
      );
    },
    change: async (who: Principal) =>
      (await w.update(who, t.name, id, change.sql, change.params)) > 0,
    delete: async (who: Principal) => (await w.remove(who, t.name, id)) > 0,
  };
  const people: [Who, Principal][] = owner
    ? [
        ["visitor", VISITOR],
        ["own", A],
        ["other", B],
      ]
    : [
        ["visitor", VISITOR],
        ["signed-in", B],
      ];
  if (admin) people.push(["admin", admin]);
  for (const [who, p] of people)
    for (const action of ["read", "add", "change", "delete"] as const)
      out[`${who}:${action}`] = action === "add" ? await can.add(p, who) : await can[action](p);
  if (owner && owner !== pk)
    out["own:give-away"] = (await w.update(A, t.name, id, `${q(owner)} = $1`, [b])) > 0;
  return out;
}

export async function databaseMap(
  schema: Schema,
  profile: Profile,
  only: ReadonlySet<string> | null = null,
): Promise<{ tables: AccessMap["tables"]; unknown: AccessMap["unknown"] }> {
  const tables: AccessMap["tables"] = {};
  const unknown: AccessMap["unknown"] = {};
  for (const t of schema.tables.filter((x) => x.schema === "public")) {
    if (only && !only.has(t.name)) continue;
    const w = new World(schema.db, schema, profile.seed);
    await w.begin();
    try {
      tables[t.name] = await tableAccess(w, t, profile);
    } catch (e) {
      unknown[t.name] = e instanceof CantCheck ? e.message : "Himaya couldn't try this table";
    } finally {
      await w.end();
    }
  }
  return { tables, unknown };
}

/**
 * What a table's access depends on, read from the database as the migrations left it (never
 * from statement text, which misses bulk grants, loops and quoted names): the table itself, its
 * policies, table and column grants, triggers, and the tables its policies mention; plus every
 * function with its security settings and grants, default privileges, and himaya.md. Two sides
 * with the same fingerprint for a table give the same access, so only changed tables are tried.
 */
export async function tableFingerprints(
  schema: Schema,
  profileText: string,
): Promise<Map<string, string>> {
  const rows = <T>(sql: string) => schema.db.query<T>(sql).catch(() => [] as T[]);
  const acl = await rows<{ t: string; acl: string | null; cols: string | null }>(
    `select c.relname as t, c.relacl::text as acl,
            (select string_agg(a.attname || '=' || coalesce(a.attacl::text, ''), ',' order by a.attnum)
               from pg_catalog.pg_attribute a where a.attrelid = c.oid and a.attnum > 0) as cols
       from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p')`,
  );
  const fns = await rows<{ f: string }>(
    `select n.nspname || '.' || p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ') '
            || p.prosecdef::text || ' ' || coalesce(p.proconfig::text, '') || ' ' || coalesce(p.proacl::text, '')
            || ' ' || md5(p.prosrc) as f
       from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname not in ('pg_catalog', 'information_schema') order by 1`,
  );
  const defaults = await rows<{ d: string }>(
    `select coalesce(defaclrole::text, '') || ' ' || coalesce(defaclnamespace::text, '') || ' ' ||
            defaclobjtype::text || ' ' || defaclacl::text as d from pg_catalog.pg_default_acl order by 1`,
  );
  const global = [
    fns.map((r) => r.f).join("\n"),
    defaults.map((r) => r.d).join("\n"),
    profileText,
  ].join("\n\u0000\n");
  const tables = schema.tables.filter((x) => x.schema === "public");
  const own = new Map<string, string>();
  for (const t of tables) {
    const policies = schema.policies.filter((p) => p.schema === "public" && p.table === t.name);
    const triggers = schema.triggers.filter((x) => x.schema === "public" && x.table === t.name);
    const grants = acl.find((r) => r.t === t.name);
    own.set(t.name, JSON.stringify([t, policies, triggers, grants ?? null]));
  }
  const out = new Map<string, string>();
  for (const t of tables) {
    // Policies may read other tables (membership, ownership through a parent): include them.
    const text = schema.policies
      .filter((p) => p.schema === "public" && p.table === t.name)
      .map((p) => `${p.qual ?? ""} ${p.withCheck ?? ""}`)
      .join(" ");
    const related = tables
      .filter(
        (o) =>
          o.name !== t.name &&
          new RegExp(`(^|[^\\w])${o.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^\\w]|$)`).test(
            text,
          ),
      )
      .map((o) => own.get(o.name) ?? "");
    out.set(t.name, sha256([own.get(t.name) ?? "", ...related, global].join("\n\u0000\n")));
  }
  return out;
}

export type Side = {
  ctx: ScanContext;
  schema: Schema | null;
  profileText: string;
  dispose: () => Promise<void>;
};

/** Opens one side of a change (a snapshot folder) and reads its schema. */
export async function openSide(dir: string, withDatabase = true): Promise<Side> {
  const { ctx, dispose } = createContext(dir, { online: false, checks: [], replay: true });
  try {
    return {
      ctx,
      schema: withDatabase ? await ctx.schema() : null,
      profileText: ctx.text("himaya.md") ?? "",
      dispose,
    };
  } catch (e) {
    await dispose();
    throw e;
  }
}

/** The access map of one side; with `only`, the database part covers just those tables. */
export async function accessMap(
  side: Side,
  only: ReadonlySet<string> | null = null,
  parts: { code: boolean; database: boolean } = { code: true, database: true },
): Promise<AccessMap> {
  const { ctx, schema } = side;
  const db =
    schema && parts.database
      ? await databaseMap(schema, ctx.profile, only)
      : { tables: {}, unknown: {} };
  const code: AccessMap["code"] = {};
  const findings = [];
  let codeError = false;
  for (const check of parts.code ? [sec01, sec03] : []) {
    try {
      for (const f of await check.run(ctx)) {
        findings.push(f);
        // One entry per place (check, file and anchor), so a second leak is a new line.
        code[f.id] = `${f.title} (${f.location.file})`;
      }
    } catch {
      codeError = true;
    }
  }
  // Database promise grids only for tables that changed; the rest can't differ between sides.
  const { results } = await checkPromises(ctx, findings, (p) => {
    // A half that is the same on both sides can't change a promise's status.
    if (CODE_KINDS.has(p.kind)) return parts.code;
    if (!parts.database) return false;
    if (!only) return true;
    if (p.kind === "hidden-columns") return p.columns.some((c) => only.has(c.table));
    if ("table" in p) return only.has(p.table);
    return true;
  });
  return {
    ...db,
    code,
    codeError,
    promises: Object.fromEntries(results.map((r) => [r.id, r.status])),
    readBacks: Object.fromEntries(results.map((r) => [r.id, r.readBack])),
    failures: Object.fromEntries(
      results.flatMap((r) => (r.firstFailure ? [[r.id, r.firstFailure] as const] : [])),
    ),
  };
}
