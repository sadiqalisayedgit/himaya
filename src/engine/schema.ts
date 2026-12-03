/**
 * Reads the database schema by applying the app's migrations to an in-memory PGlite (Postgres in
 * WebAssembly) and asking Postgres itself (ARCHITECTURE: Reading the database schema). Nothing
 * here touches the network or the host filesystem beyond reading the migration files.
 */
import {
  DatabaseBroken,
  DbError,
  EngineStartFailed,
  SafeDb,
  StatementTimeout,
  WorkerStopped,
} from "./safe-db.js";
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
  /** Postgres's volatility: i(mmutable) and s(table) functions promise not to change anything. */
  volatility: "i" | "s" | "v";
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
/** The reason given when the migrations' time ran out (the scan reports it as a time limit). */
export const MIGRATION_TIME_LIMIT = "Time limit reached; the rest of the migrations were skipped.";

/** `himaya` is set when Himaya's own database failed (not the app's SQL), so the gate must block. */
export type SkippedStatement = { file: string; line: number; reason: string; himaya?: boolean };

export type Schema = {
  db: SafeDb;
  tables: TableInfo[];
  policies: PolicyInfo[];
  functions: FunctionInfo[];
  views: ViewInfo[];
  indexes: IndexInfo[];
  buckets: BucketInfo[];
  triggers: TriggerInfo[];
  statements: LocatedStatement[];
  skipped: SkippedStatement[];
  /** Catalog reads that failed (for example a migration dropped storage.buckets). */
  problems: string[];
  /** Catalog reads Himaya couldn't get an answer to (time ran out twice, or a failed rebuild). */
  incomplete: string[];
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

const TRANSACTION_CONTROL =
  /^(begin|commit|end|rollback|abort|start\s+transaction|savepoint|release)\b/i;

/** Himaya's own database failing, as opposed to the app's SQL failing or running too long. */
function himayaFailed(e: unknown): boolean {
  return (
    e instanceof WorkerStopped || e instanceof DatabaseBroken || e instanceof EngineStartFailed
  );
}

function reason(e: unknown): string {
  if (himayaFailed(e))
    return `Himaya's own database stopped, so this statement wasn't applied (${oneLine(e instanceof Error ? e.message : "", 100)})`;
  if (e instanceof StatementTimeout) return `took too long and was stopped (${e.message})`;
  return oneLine(e instanceof Error ? e.message : "could not run", 140);
}

/** Applies one migration file; on failure, retries statement by statement and skips the failures. */
async function applyMigration(
  db: SafeDb,
  file: MigrationFile,
  skipped: SkippedStatement[],
  budget: MigrationBudget,
  statementMs: number,
): Promise<LocatedStatement[]> {
  const statements = splitSql(file.text).map((s) => ({ ...s, file: file.path }));
  if (db.broken) return statements;
  // No migration starts once the time is up, so a run of slow files can't run on unbounded.
  const first = statements.find((st) => !TRANSACTION_CONTROL.test(st.text));
  if (Date.now() > budget.deadline) {
    if (first) skipped.push({ file: file.path, line: first.line, reason: MIGRATION_TIME_LIMIT });
    return statements;
  }
  try {
    await db.exec(file.text, { remember: true, timeoutMs: statementMs * 2 });
    return statements;
  } catch (e) {
    // The file ran as one implicit transaction and was rolled back (or was stopped).
    await db.exec("rollback").catch(() => undefined);
    // A whole file that ran out of time on a busy machine mustn't use up the time left for
    // applying it statement by statement: once per load, that gets at least one statement's limit.
    if (e instanceof StatementTimeout && !budget.extended) {
      budget.extended = true;
      budget.deadline = Math.max(budget.deadline, Date.now() + statementMs);
    }
  }
  for (const st of statements) {
    if (TRANSACTION_CONTROL.test(st.text)) continue;
    if (Date.now() > budget.deadline) {
      skipped.push({
        file: file.path,
        line: st.line,
        reason: MIGRATION_TIME_LIMIT,
      });
      break;
    }
    try {
      await db.exec(st.text, { remember: true, timeoutMs: statementMs });
    } catch (e) {
      skipped.push({
        file: file.path,
        line: st.line,
        reason: reason(e),
        ...(himayaFailed(e) ? { himaya: true } : {}),
      });
      if (db.broken) break;
      await db.exec("rollback").catch(() => undefined);
    }
  }
  return statements;
}

/** The settings every catalog read runs with: plain settings, the owner's role, pg_catalog first. */
const CATALOG_SETTINGS = "reset all; reset role; set search_path = pg_catalog, pg_temp;";

/** What `catalogReader` needs from the database. */
export type CatalogDb = Pick<SafeDb, "query" | "exec">;

/**
 * Catalog and privilege reads. A read that runs out of time on a busy machine is asked once more,
 * after the catalog settings are put back (the database has been rebuilt by then). A read Postgres
 * refuses (for example a migration dropped storage.buckets) is a `problem`; one Himaya couldn't get
 * an answer to (time ran out twice, or the database couldn't be rebuilt) is `incomplete`, which
 * blocks the CI gate. A privilege question that couldn't be answered throws, so the check stops
 * with a note instead of reading it as "no".
 */
export function catalogReader(db: CatalogDb, problems: string[], incomplete: string[]) {
  const onceMore = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (e) {
      if (!(e instanceof StatementTimeout)) throw e;
      await db.exec(CATALOG_SETTINGS);
      return run();
    }
  };
  const rows = async (label: string, sql: string, params: unknown[] = []): Promise<Row[]> => {
    try {
      return await onceMore(() => db.query<Row>(sql, params));
    } catch (e) {
      (e instanceof DbError ? problems : incomplete).push(`Couldn't read ${label}: ${reason(e)}`);
      return [];
    }
  };
  const privilege = async (sql: string, params: unknown[]): Promise<boolean> => {
    try {
      const r = await onceMore(() => db.query<Row>(sql, params));
      return bool(r[0]?.ok);
    } catch (e) {
      if (e instanceof DbError) return false;
      throw new Error(`Himaya's database didn't answer a privilege question: ${reason(e)}`, {
        cause: e,
      });
    }
  };
  return { rows, privilege };
}

/** When applying migrations must stop, and whether a slow whole file has already extended it. */
type MigrationBudget = { deadline: number; extended: boolean };

export type LoadOptions = { timeLimitMs?: number; statementMs?: number };

export async function loadSchema(
  migrations: readonly MigrationFile[],
  opts: LoadOptions = {},
): Promise<Schema> {
  const timeLimitMs = opts.timeLimitMs ?? 25_000;
  const statementMs = opts.statementMs ?? 10_000;
  const db = new SafeDb();
  await db.useBase(SUPABASE_SHIM_SQL);
  // Loading the engine is Himaya's own start-up, not the app's: the migrations' time starts after.
  await db.open();
  const budget: MigrationBudget = { deadline: Date.now() + timeLimitMs, extended: false };
  const skipped: SkippedStatement[] = [];
  const statements: LocatedStatement[] = [];
  for (const m of migrations)
    statements.push(...(await applyMigration(db, m, skipped, budget, statementMs)));
  // A rebuild that failed leaves a database without the app's migrations: say so, read nothing.
  if (db.broken) {
    await db.close();
    throw new DatabaseBroken(
      "Himaya's database couldn't be rebuilt after a slow migration statement.",
    );
  }

  // Read the catalog with nothing from the app in the way: plain settings, the owner's role, and
  // pg_catalog first (temporary objects last), with every catalog name written in full.
  await db.exec(CATALOG_SETTINGS).catch(() => undefined);
  const problems: string[] = [];
  const incomplete: string[] = [];
  const { rows, privilege } = catalogReader(db, problems, incomplete);
  const schemas = EXPOSED_SCHEMAS;
  const tableRows = await rows(
    "tables",
    `select n.nspname as schema, c.relname as name, c.relrowsecurity as rls, c.relforcerowsecurity as force
       from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r','p') and n.nspname = any($1) order by 1, 2`,
    [schemas],
  );
  const colRows = await rows(
    "columns",
    `select n.nspname as schema, c.relname as table, a.attname as name, pg_catalog.format_type(a.atttypid, a.atttypmod) as type,
            a.attnotnull as notnull, a.atthasdef as hasdef, a.attidentity <> '' as isidentity
       from pg_catalog.pg_attribute a join pg_catalog.pg_class c on c.oid = a.attrelid
       join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r','p','v','m') and n.nspname = any($1) and a.attnum > 0 and not a.attisdropped
      order by n.nspname, c.relname, a.attnum`,
    [schemas],
  );
  const conRows = await rows(
    "constraints",
    `select n.nspname as schema, c.relname as table, con.contype as type,
            array(select a.attname from pg_catalog.unnest(con.conkey) k join pg_catalog.pg_attribute a on a.attrelid = con.conrelid and a.attnum = k order by k) as cols,
            rn.nspname as refschema, rc.relname as reftable,
            array(select a.attname from pg_catalog.unnest(con.confkey) k join pg_catalog.pg_attribute a on a.attrelid = con.confrelid and a.attnum = k order by k) as refcols,
            pg_catalog.pg_get_constraintdef(con.oid) as def
       from pg_catalog.pg_constraint con join pg_catalog.pg_class c on c.oid = con.conrelid
       join pg_catalog.pg_namespace n on n.oid = c.relnamespace
       left join pg_catalog.pg_class rc on rc.oid = con.confrelid left join pg_catalog.pg_namespace rn on rn.oid = rc.relnamespace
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
      "policies",
      `select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
         from pg_catalog.pg_policies where schemaname = any($1)`,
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
      "functions",
      `select n.nspname as schema, p.proname as name, pg_catalog.pg_get_function_identity_arguments(p.oid) as args,
              pg_catalog.pg_get_function_result(p.oid) as returns, p.prosecdef as definer,
              coalesce(p.proconfig, '{}'::text[]) as config, l.lanname as language, p.prosrc as source,
              p.provolatile as volatility,
              pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
              pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated
         from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
         join pg_catalog.pg_language l on l.oid = p.prolang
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
    volatility: str(f.volatility) === "i" ? "i" : str(f.volatility) === "s" ? "s" : "v",
    executableBy: { anon: bool(f.anon), authenticated: bool(f.authenticated) },
  }));

  const views: ViewInfo[] = (
    await rows(
      "views",
      `select n.nspname as schema, c.relname as name, c.relkind = 'm' as materialized,
              coalesce(pg_catalog.array_to_string(c.reloptions, ','), '') ~* 'security_invoker=(true|on|1)' as invoker,
              pg_catalog.pg_get_viewdef(c.oid, true) as def
         from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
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
      "indexes",
      `select n.nspname as schema, t.relname as table, i.relname as name,
              array(select a.attname from pg_catalog.unnest(ix.indkey) with ordinality k(attnum, ord)
                     join pg_catalog.pg_attribute a on a.attrelid = t.oid and a.attnum = k.attnum order by k.ord) as cols,
              pg_catalog.pg_get_indexdef(i.oid) as def
         from pg_catalog.pg_index ix join pg_catalog.pg_class i on i.oid = ix.indexrelid
         join pg_catalog.pg_class t on t.oid = ix.indrelid join pg_catalog.pg_namespace n on n.oid = t.relnamespace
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
    await rows("storage buckets", `select id, name, public from storage.buckets order by id`)
  ).map((b) => ({
    id: str(b.id),
    name: str(b.name),
    public: bool(b.public),
  }));

  const triggers: TriggerInfo[] = (
    await rows(
      "triggers",
      `select n.nspname as schema, c.relname as table, t.tgname as name, p.proname as fn, pg_catalog.pg_get_triggerdef(t.oid) as def
         from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid = t.tgrelid
         join pg_catalog.pg_namespace n on n.oid = c.relnamespace join pg_catalog.pg_proc p on p.oid = t.tgfoid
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
    problems,
    incomplete,
    tablePrivilege: (role, table, priv, schema = "public") =>
      privilege(`select pg_catalog.has_table_privilege($1, $2, $3) as ok`, [
        role,
        `${schema}.${table}`,
        priv,
      ]),
    columnPrivilege: (role, table, column, priv, schema = "public") =>
      privilege(`select pg_catalog.has_column_privilege($1, $2, $3, $4) as ok`, [
        role,
        `${schema}.${table}`,
        column,
        priv,
      ]),
    close: () => db.close(),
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
