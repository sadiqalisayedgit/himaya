/**
 * Reads the database schema by applying the app's migrations to an in-memory PGlite (Postgres in
 * WebAssembly) and asking Postgres itself (ARCHITECTURE: Reading the database schema). Nothing
 * here touches the network or the host filesystem beyond reading the migration files.
 */
import { PGlite } from "@electric-sql/pglite";
import { SUPABASE_SHIM_SQL } from "./supabase-shim.js";
import { splitSql, type SqlStatement } from "./sql-split.js";
import { oneLine } from "./text.js";

export type Column = {
  name: string;
  type: string;
  notNull: boolean;
  hasDefault: boolean;
  isIdentity: boolean;
};
export type ForeignKey = {
  columns: string[];
  refSchema: string;
  refTable: string;
  refColumns: string[];
};
export type TableInfo = {
  schema: string;
  name: string;
  rls: boolean;
  forceRls: boolean;
  columns: Column[];
  foreignKeys: ForeignKey[];
  primaryKey: string[];
  uniques: string[][];
  checks: string[];
};
export type PolicyInfo = {
  schema: string;
  table: string;
  name: string;
  permissive: boolean;
  roles: string[];
  cmd: "SELECT" | "INSERT" | "UPDATE" | "DELETE" | "ALL";
  qual: string | null;
  withCheck: string | null;
};
export type FunctionInfo = {
  schema: string;
  name: string;
  args: string;
  returns: string;
  securityDefiner: boolean;
  config: string[];
  language: string;
  source: string;
  executableBy: { anon: boolean; authenticated: boolean };
};
export type ViewInfo = {
  schema: string;
  name: string;
  materialized: boolean;
  securityInvoker: boolean;
  definition: string;
};
export type IndexInfo = {
  schema: string;
  table: string;
  name: string;
  columns: string[];
  definition: string;
};
export type BucketInfo = { id: string; name: string; public: boolean };
export type TriggerInfo = {
  schema: string;
  table: string;
  name: string;
  functionName: string;
  definition: string;
};
export type LocatedStatement = SqlStatement & { file: string };
export type SkippedStatement = { file: string; line: number; reason: string };

export type Schema = {
  db: PGlite;
  tables: TableInfo[];
  policies: PolicyInfo[];
  functions: FunctionInfo[];
  views: ViewInfo[];
  indexes: IndexInfo[];
  buckets: BucketInfo[];
  triggers: TriggerInfo[];
  statements: LocatedStatement[];
  skipped: SkippedStatement[];
  /** Whether `role` may perform `privilege` on table (or a column of it). */
  tablePrivilege(role: string, table: string, privilege: string, schema?: string): Promise<boolean>;
  columnPrivilege(
    role: string,
    table: string,
    column: string,
    privilege: string,
    schema?: string,
  ): Promise<boolean>;
  close(): Promise<void>;
};

export type MigrationFile = { path: string; text: string };

const EXPOSED_SCHEMAS = ["public", "storage", "realtime"];

type Row = Record<string, unknown>;
const str = (v: unknown): string =>
  typeof v === "string"
    ? v
    : typeof v === "number" || typeof v === "boolean" || typeof v === "bigint"
      ? String(v)
      : "";
const bool = (v: unknown): boolean => v === true || v === "t";
const strArr = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.map(str)
    : typeof v === "string"
      ? v
          .replace(/^\{|\}$/g, "")
          .split(",")
          .filter(Boolean)
      : [];

async function rows(db: PGlite, sql: string, params: unknown[] = []): Promise<Row[]> {
  const r = await db.query<Row>(sql, params);
  return r.rows;
}

/** Applies one migration file; on failure, retries statement by statement and skips the failures. */
async function applyMigration(
  db: PGlite,
  file: MigrationFile,
  skipped: SkippedStatement[],
  deadline: number,
): Promise<LocatedStatement[]> {
  const statements = splitSql(file.text).map((s) => ({ ...s, file: file.path }));
  try {
    await db.exec(file.text);
    return statements;
  } catch {
    // The whole file ran in one implicit transaction and was rolled back; apply it piece by piece.
  }
  for (const st of statements) {
    if (Date.now() > deadline) {
      skipped.push({
        file: file.path,
        line: st.line,
        reason: "Time limit reached; the rest of the migrations were skipped.",
      });
      break;
    }
    try {
      await db.exec(st.text);
    } catch (e) {
      skipped.push({
        file: file.path,
        line: st.line,
        reason: oneLine(e instanceof Error ? e.message : "could not run", 140),
      });
    }
  }
  return statements;
}

export async function loadSchema(
  migrations: readonly MigrationFile[],
  timeLimitMs = 20_000,
): Promise<Schema> {
  const db = new PGlite();
  await db.exec(SUPABASE_SHIM_SQL);
  const deadline = Date.now() + timeLimitMs;
  const skipped: SkippedStatement[] = [];
  const statements: LocatedStatement[] = [];
  for (const m of migrations) statements.push(...(await applyMigration(db, m, skipped, deadline)));

  const schemas = EXPOSED_SCHEMAS;
  const tableRows = await rows(
    db,
    `select n.nspname as schema, c.relname as name, c.relrowsecurity as rls, c.relforcerowsecurity as force
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r','p') and n.nspname = any($1) order by 1, 2`,
    [schemas],
  );
  const colRows = await rows(
    db,
    `select n.nspname as schema, c.relname as table, a.attname as name, format_type(a.atttypid, a.atttypmod) as type,
            a.attnotnull as notnull, a.atthasdef as hasdef, a.attidentity <> '' as isidentity
       from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r','p','v','m') and n.nspname = any($1) and a.attnum > 0 and not a.attisdropped
      order by n.nspname, c.relname, a.attnum`,
    [schemas],
  );
  const conRows = await rows(
    db,
    `select n.nspname as schema, c.relname as table, con.contype as type,
            array(select a.attname from unnest(con.conkey) k join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k order by k) as cols,
            rn.nspname as refschema, rc.relname as reftable,
            array(select a.attname from unnest(con.confkey) k join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k order by k) as refcols,
            pg_get_constraintdef(con.oid) as def
       from pg_constraint con join pg_class c on c.oid = con.conrelid join pg_namespace n on n.oid = c.relnamespace
       left join pg_class rc on rc.oid = con.confrelid left join pg_namespace rn on rn.oid = rc.relnamespace
      where n.nspname = any($1)`,
    [schemas],
  );
  const tables: TableInfo[] = tableRows.map((t) => {
    const schema = str(t.schema);
    const name = str(t.name);
    const mine = (r: Row) => str(r.schema) === schema && str(r.table) === name;
    const cons = conRows.filter(mine);
    return {
      schema,
      name,
      rls: bool(t.rls),
      forceRls: bool(t.force),
      columns: colRows.filter(mine).map((c) => ({
        name: str(c.name),
        type: str(c.type),
        notNull: bool(c.notnull),
        hasDefault: bool(c.hasdef),
        isIdentity: bool(c.isidentity),
      })),
      foreignKeys: cons
        .filter((c) => str(c.type) === "f")
        .map((c) => ({
          columns: strArr(c.cols),
          refSchema: str(c.refschema),
          refTable: str(c.reftable),
          refColumns: strArr(c.refcols),
        })),
      primaryKey: strArr(cons.find((c) => str(c.type) === "p")?.cols),
      uniques: cons.filter((c) => str(c.type) === "u").map((c) => strArr(c.cols)),
      checks: cons.filter((c) => str(c.type) === "c").map((c) => str(c.def)),
    };
  });

  const policies: PolicyInfo[] = (
    await rows(
      db,
      `select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check from pg_policies where schemaname = any($1)`,
      [schemas],
    )
  ).map((p) => ({
    schema: str(p.schemaname),
    table: str(p.tablename),
    name: str(p.policyname),
    permissive: str(p.permissive).toUpperCase() !== "RESTRICTIVE",
    roles: strArr(p.roles),
    cmd: str(p.cmd).toUpperCase() as PolicyInfo["cmd"],
    qual: p.qual === null || p.qual === undefined ? null : str(p.qual),
    withCheck: p.with_check === null || p.with_check === undefined ? null : str(p.with_check),
  }));

  const functions: FunctionInfo[] = (
    await rows(
      db,
      `select n.nspname as schema, p.proname as name, pg_get_function_identity_arguments(p.oid) as args,
              pg_get_function_result(p.oid) as returns, p.prosecdef as definer, coalesce(p.proconfig, '{}') as config,
              l.lanname as language, p.prosrc as source,
              has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
        where n.nspname = 'public' and p.prokind = 'f'`,
    )
  ).map((f) => ({
    schema: str(f.schema),
    name: str(f.name),
    args: str(f.args),
    returns: str(f.returns),
    securityDefiner: bool(f.definer),
    config: strArr(f.config),
    language: str(f.language),
    source: str(f.source),
    executableBy: { anon: bool(f.anon), authenticated: bool(f.authenticated) },
  }));

  const views: ViewInfo[] = (
    await rows(
      db,
      `select n.nspname as schema, c.relname as name, c.relkind = 'm' as materialized,
              coalesce(array_to_string(c.reloptions, ','), '') ~* 'security_invoker=(true|on|1)' as invoker,
              pg_get_viewdef(c.oid, true) as def
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('v','m') and n.nspname = 'public'`,
    )
  ).map((v) => ({
    schema: str(v.schema),
    name: str(v.name),
    materialized: bool(v.materialized),
    securityInvoker: bool(v.invoker),
    definition: str(v.def),
  }));

  const indexes: IndexInfo[] = (
    await rows(
      db,
      `select n.nspname as schema, t.relname as table, i.relname as name,
              array(select a.attname from unnest(ix.indkey) with ordinality k(attnum, ord)
                     join pg_attribute a on a.attrelid = t.oid and a.attnum = k.attnum order by k.ord) as cols,
              pg_get_indexdef(i.oid) as def
         from pg_index ix join pg_class i on i.oid = ix.indexrelid join pg_class t on t.oid = ix.indrelid
         join pg_namespace n on n.oid = t.relnamespace
        where n.nspname = 'public'`,
    )
  ).map((ix) => ({
    schema: str(ix.schema),
    table: str(ix.table),
    name: str(ix.name),
    columns: strArr(ix.cols),
    definition: str(ix.def),
  }));

  const buckets: BucketInfo[] = (
    await rows(db, `select id, name, public from storage.buckets order by id`)
  ).map((b) => ({
    id: str(b.id),
    name: str(b.name),
    public: bool(b.public),
  }));

  const triggers: TriggerInfo[] = (
    await rows(
      db,
      `select n.nspname as schema, c.relname as table, t.tgname as name, p.proname as fn, pg_get_triggerdef(t.oid) as def
         from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
         join pg_proc p on p.oid = t.tgfoid
        where not t.tgisinternal and n.nspname = any($1)`,
      [schemas],
    )
  ).map((t) => ({
    schema: str(t.schema),
    table: str(t.table),
    name: str(t.name),
    functionName: str(t.fn),
    definition: str(t.def),
  }));

  return {
    db,
    tables,
    policies,
    functions,
    views,
    indexes,
    buckets,
    triggers,
    statements,
    skipped,
    async tablePrivilege(role, table, privilege, schema = "public") {
      const r = await rows(db, `select has_table_privilege($1, $2, $3) as ok`, [
        role,
        `${schema}.${table}`,
        privilege,
      ]);
      return bool(r[0]?.ok);
    },
    async columnPrivilege(role, table, column, privilege, schema = "public") {
      const r = await rows(db, `select has_column_privilege($1, $2, $3, $4) as ok`, [
        role,
        `${schema}.${table}`,
        column,
        privilege,
      ]);
      return bool(r[0]?.ok);
    },
    async close() {
      await db.close();
    },
  };
}

/** Finds the migration statement that best explains an object, for file and line evidence. */
export function locateStatement(
  statements: readonly LocatedStatement[],
  test: RegExp,
  which: "first" | "last" = "last",
): LocatedStatement | undefined {
  const found = statements.filter((s) => test.test(s.text));
  return which === "first" ? found[0] : found[found.length - 1];
}

/** Matches `name` or `public.name` (optionally quoted) in SQL. */
export function sqlName(name: string, schema = "public"): string {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return `(?:"?${schema}"?\\.)?"?${esc}"?`;
}
