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
import { parsePromises } from "../promises/schema.js";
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
  const fresh = await w.values(t.name, owner ? { [owner]: a } : {});
  delete fresh[pk];
  const can = {
    read: async (who: Principal) => (await w.visible(who, t.name, [id])) > 0,
    add: async (who: Principal) => w.canInsert(who, t.name, fresh),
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
      out[`${who}:${action}`] = await can[action](p);
  if (owner) out["own:give-away"] = (await w.update(A, t.name, id, `${q(owner)} = $1`, [b])) > 0;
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
 * What a table's access depends on, as text: its columns and row-security flags, every migration
 * statement naming it, every function body (policies may call them) and the profile. Two sides
 * with the same fingerprint for a table give the same access, so only changed tables are tried.
 */
export function tableFingerprints(schema: Schema, profileText: string): Map<string, string> {
  const functions = schema.functions
    .map((f) => `${f.schema}.${f.name}(${f.args}) ${f.source}`)
    .join("\n");
  const out = new Map<string, string>();
  for (const t of schema.tables.filter((x) => x.schema === "public")) {
    const named = new RegExp(`\\b${t.name.replace(/[^\w]/g, "")}\\b`, "i");
    const statements = schema.statements.filter((s) => named.test(s.text)).map((s) => s.text);
    out.set(
      t.name,
      sha256([JSON.stringify(t), ...statements, functions, profileText].join("\n\u0000\n")),
    );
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
export async function openSide(dir: string): Promise<Side> {
  const { ctx, dispose } = createContext(dir, { online: false, checks: [], replay: true });
  try {
    return { ctx, schema: await ctx.schema(), profileText: ctx.text("himaya.md") ?? "", dispose };
  } catch (e) {
    await dispose();
    throw e;
  }
}

/** The access map of one side; with `only`, the database part covers just those tables. */
export async function accessMap(
  side: Side,
  only: ReadonlySet<string> | null = null,
): Promise<AccessMap> {
  const { ctx, schema } = side;
  const db = schema ? await databaseMap(schema, ctx.profile, only) : { tables: {}, unknown: {} };
  const code: AccessMap["code"] = {};
  const findings = [];
  for (const check of [sec01, sec03]) {
    try {
      for (const f of await check.run(ctx)) {
        findings.push(f);
        code[`${f.checkId}|${f.title}`] = f.title;
      }
    } catch {
      // A detector that can't run on this side adds nothing.
    }
  }
  // Database promise grids only for tables that changed; the rest can't differ between sides.
  const { results } = await checkPromises(ctx, findings, (p) => {
    if (!only) return true;
    if (p.kind === "hidden-columns") return p.columns.some((c) => only.has(c.table));
    if ("table" in p) return only.has(p.table);
    return true;
  });
  return {
    ...db,
    code,
    promises: Object.fromEntries(results.map((r) => [r.id, r.status])),
    readBacks: Object.fromEntries(results.map((r) => [r.id, r.readBack])),
    failures: Object.fromEntries(
      results.flatMap((r) => (r.firstFailure ? [[r.id, r.firstFailure] as const] : [])),
    ),
  };
}
