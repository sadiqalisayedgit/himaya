/**
 * Test worlds for promise grids: users, rows that satisfy the schema (foreign keys, NOT NULL,
 * simple CHECK constraints), and sessions as visitor or signed-in user. Everything happens inside
 * one transaction that is rolled back at the end, so the schema is left as it was.
 */
import { randomUUID } from "node:crypto";
import { DbError, type SafeDb } from "../engine/safe-db.js";
import type { Column, Schema, TableInfo } from "../engine/schema.js";

export class CantCheck extends Error {}

export type Principal = {
  label: string;
  role: "anon" | "authenticated" | "service_role";
  sub?: string;
  appMetadata?: Record<string, unknown>;
  /** What the user wrote about themselves (editable by them; proofs test rules that trust it). */
  userMetadata?: Record<string, unknown>;
};
export type Row = Record<string, unknown>;

export const q = (name: string) => `"${name.replace(/"/g, '""')}"`;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const firstLine = (e: unknown) => (e instanceof Error ? (e.message.split("\n")[0] ?? "") : "error");

/** Values a CHECK constraint allows for a column (`col IN ('a','b')`, `col = ANY (ARRAY['a','b'])`). */
export function checkListValues(table: TableInfo, column: string): string[] {
  for (const c of table.checks) {
    if (!new RegExp(`\\b${escapeRe(column)}\\b`).test(c)) continue;
    if (!/ANY \(ARRAY\[|\bIN \(/i.test(c)) continue;
    const vals = [...c.matchAll(/'((?:[^']|'')*)'/g)].map((m) => (m[1] ?? "").replace(/''/g, "'"));
    if (vals.length) return vals;
  }
  return [];
}

/** A value for a column that isn't given: from a CHECK list when there is one, else by type. */
/** Bounds a CHECK constraint puts on a number column (`rating between 1 and 5` reads as >= 1, <= 5). */
export function numberRange(
  table: TableInfo,
  column: string,
): { low: number | null; high: number | null } {
  let low: number | null = null;
  let high: number | null = null;
  const c = escapeRe(column);
  for (const check of table.checks) {
    for (const m of check.matchAll(
      new RegExp(`\\b${c}\\b\\)?\\s*(>=|>|<=|<)\\s*\\(?(-?\\d+(?:\\.\\d+)?)`, "g"),
    )) {
      const n = Number(m[2]);
      if (m[1] === ">=") low = Math.max(low ?? n, n);
      if (m[1] === ">") low = Math.max(low ?? n + 1, n + 1);
      if (m[1] === "<=") high = Math.min(high ?? n, n);
      if (m[1] === "<") high = Math.min(high ?? n - 1, n - 1);
    }
  }
  return { low, high };
}

function valueFor(table: TableInfo, col: Column, salt: number): unknown {
  const listed = checkListValues(table, col.name)[0];
  if (listed !== undefined) return listed;
  const t = col.type.toLowerCase();
  if (t === "uuid") return randomUUID();
  if (/^(integer|bigint|smallint|numeric|real|double precision)/.test(t)) {
    const { low, high } = numberRange(table, col.name);
    const v = low !== null ? low : 1 + salt;
    return high !== null && v > high ? high : v;
  }
  if (t === "boolean") return false;
  if (/^timestamp/.test(t)) return new Date().toISOString();
  if (t === "date") return new Date().toISOString().slice(0, 10);
  if (/^jsonb?$/.test(t)) return "{}";
  if (t.endsWith("[]")) return "{}";
  if (/^(text|character varying|character|citext|name)/.test(t)) return `himaya-test-${salt}`;
  throw new CantCheck(
    `column ${table.name}.${col.name} (${col.type}) needs a value Himaya can't make up. Add a seed: hint.`,
  );
}

export class World {
  private salt = 0;
  readonly users: Record<string, string> = {};

  constructor(
    readonly db: SafeDb,
    readonly schema: Schema,
    /** The profile's `seed:` hints, by "table.column". */
    readonly seed: Readonly<Record<string, string | number | boolean>> = {},
  ) {}

  table(name: string, schemaName = "public"): TableInfo {
    const t = this.schema.tables.find((x) => x.name === name && x.schema === schemaName);
    if (!t) throw new CantCheck(`there's no table ${schemaName}.${name}`);
    return t;
  }

  /** Starts the world's transaction as the database owner. */
  async begin(): Promise<void> {
    await this.db.exec("rollback").catch(() => undefined);
    await this.db.exec(
      "reset all; reset role; begin; select set_config('request.jwt.claims', '', true);",
    );
  }

  async end(): Promise<void> {
    await this.db.exec("rollback").catch(() => undefined);
    await this.db.exec("reset all; reset role;").catch(() => undefined);
  }

  async user(label: string): Promise<string> {
    const existing = this.users[label];
    if (existing) return existing;
    const id = randomUUID();
    await this.db.query(`insert into auth.users (id, email) values ($1, $2)`, [
      id,
      `${label.replace(/\W/g, "")}-${this.salt++}@himaya.test`,
    ]);
    this.users[label] = id;
    return id;
  }

  /**
   * Values for a new row: the ones given, plus generated values for every NOT NULL column without a
   * default (parents created through foreign keys). Doesn't insert.
   */
  async values(tableName: string, given: Row, depth = 0, schemaName = "public"): Promise<Row> {
    if (depth > 5) throw new CantCheck(`foreign keys from ${tableName} go too deep`);
    const t = this.table(tableName, schemaName);
    const row: Row = { ...given };
    for (const col of t.columns) {
      if (col.name in row || !col.notNull || col.hasDefault || col.isIdentity) continue;
      const hint = this.seed[`${tableName}.${col.name}`];
      if (hint !== undefined) {
        row[col.name] =
          typeof hint === "string"
            ? hint.replace(/\{n\}/g, String(this.salt++ % 10_000).padStart(4, "0"))
            : hint;
        continue;
      }
      const fk = t.foreignKeys.find((f) => f.columns.length === 1 && f.columns[0] === col.name);
      if (fk?.refSchema === "auth" && fk.refTable === "users")
        row[col.name] = await this.user(`${tableName}-${col.name}-${this.salt++}`);
      else if (fk) {
        const parent = await this.insert(fk.refTable, {}, depth + 1, fk.refSchema);
        row[col.name] = parent[fk.refColumns[0] ?? "id"];
      } else row[col.name] = valueFor(t, col, this.salt++);
    }
    return row;
  }

  /** Inserts a row as the database owner and returns it. */
  async insert(tableName: string, given: Row, depth = 0, schemaName = "public"): Promise<Row> {
    const row = await this.values(tableName, given, depth, schemaName);
    const cols = Object.keys(row);
    const sql = cols.length
      ? `insert into ${q(schemaName)}.${q(tableName)} (${cols.map(q).join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")}) returning *`
      : `insert into ${q(schemaName)}.${q(tableName)} default values returning *`;
    try {
      const [inserted] = await this.db.query<Row>(
        sql,
        cols.map((c) => row[c]),
      );
      if (!inserted) throw new CantCheck(`couldn't create a test row for ${tableName}`);
      return inserted;
    } catch (e) {
      if (e instanceof CantCheck) throw e;
      const msg = e instanceof Error ? e.message : "";
      const col = /column "([^"]+)"/.exec(msg)?.[1] ?? /constraint "([^"]+)"/.exec(msg)?.[1];
      throw new CantCheck(
        `couldn't create test rows for ${tableName}${col ? `: ${col} needs a value Himaya can't make up` : ""}. Add a seed: hint.`,
      );
    }
  }

  /** The primary key column of a table (single-column keys only). */
  pk(tableName: string, schemaName = "public"): string {
    const t = this.table(tableName, schemaName);
    if (t.primaryKey.length !== 1 || !t.primaryKey[0])
      throw new CantCheck(`${tableName} needs a single-column primary key for Himaya to check it`);
    return t.primaryKey[0];
  }

  /**
   * Runs `action` as `who` inside a savepoint that is always rolled back. Returns the action's
   * result, or "refused" if the database refused (row security, permissions).
   */
  async as<T>(who: Principal, action: () => Promise<T>): Promise<T | "refused"> {
    await this.db.exec("savepoint himaya_case");
    try {
      await this.db.exec(`set local role ${who.role}`);
      const claims =
        who.role === "anon" || who.role === "service_role"
          ? { role: who.role }
          : {
              sub: who.sub,
              role: "authenticated",
              app_metadata: who.appMetadata ?? {},
              user_metadata: who.userMetadata ?? {},
            };
      await this.db.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify(claims),
      ]);
      return await action();
    } catch {
      return "refused";
    } finally {
      await this.db.exec(
        "rollback to savepoint himaya_case; reset role; select set_config('request.jwt.claims', '', true);",
      );
    }
  }

  /**
   * Runs a statement as the database owner inside a savepoint that is always rolled back, to show
   * the test itself is sound before a user's refusal is counted. "blocked" means a trigger or
   * permission stops even the owner (so nobody can do it); a data error means Himaya's test is
   * wrong, which is never counted as a refusal.
   */
  private async ownerProbe(
    sql: string,
    params: unknown[],
    what: string,
  ): Promise<"ok" | "blocked"> {
    await this.db.exec("savepoint himaya_probe");
    try {
      const rows = await this.db.query(sql, params);
      if (rows.length === 0)
        throw new CantCheck(
          `Himaya's test row for ${what} wasn't found even by the database owner`,
        );
      return "ok";
    } catch (e) {
      if (e instanceof CantCheck) throw e;
      if (e instanceof DbError && (e.code === "P0001" || e.code === "42501")) return "blocked";
      throw new CantCheck(
        `a test change to ${what} failed even for the database owner (${firstLine(e)}). Add a seed: hint.`,
      );
    } finally {
      await this.db.exec("rollback to savepoint himaya_probe");
    }
  }

  /** How many of the given rows `who` can see (the owner must see them all, or the test is unsound). */
  async visible(
    who: Principal,
    tableName: string,
    ids: readonly unknown[],
    schemaName = "public",
  ): Promise<number> {
    const pk = this.pk(tableName, schemaName);
    const sql = `select count(*)::int as n from ${q(schemaName)}.${q(tableName)} where ${q(pk)} = any($1)`;
    const [own] = await this.db.query<{ n: number }>(sql, [ids]);
    if ((own?.n ?? 0) !== ids.length)
      throw new CantCheck(
        `Himaya's test rows in ${tableName} weren't found even by the database owner`,
      );
    const r = await this.as(who, () => this.db.query<{ n: number }>(sql, [ids]));
    return r === "refused" ? 0 : (r[0]?.n ?? 0);
  }

  /** Rows changed by an update of `setSql` on the row with this id (0 if refused). */
  async update(
    who: Principal,
    tableName: string,
    id: unknown,
    setSql: string,
    params: unknown[] = [],
    schemaName = "public",
  ): Promise<number> {
    const pk = this.pk(tableName, schemaName);
    const sql = `update ${q(schemaName)}.${q(tableName)} set ${setSql} where ${q(pk)} = $${params.length + 1} returning 1`;
    if ((await this.ownerProbe(sql, [...params, id], tableName)) === "blocked") return 0;
    const r = await this.as(who, () => this.db.query(sql, [...params, id]));
    return r === "refused" ? 0 : r.length;
  }

  /** Rows taken away by `who` (0 if refused). */
  async remove(
    who: Principal,
    tableName: string,
    id: unknown,
    schemaName = "public",
  ): Promise<number> {
    const pk = this.pk(tableName, schemaName);
    const sql = `DELETE FROM ${q(schemaName)}.${q(tableName)} WHERE ${q(pk)} = $1 RETURNING 1`;
    if ((await this.ownerProbe(sql, [id], tableName)) === "blocked") return 0;
    const r = await this.as(who, () => this.db.query(sql, [id]));
    return r === "refused" ? 0 : r.length;
  }

  /** Whether `who` could insert a row with these values (the same insert must work for the owner). */
  async canInsert(
    who: Principal,
    tableName: string,
    row: Row,
    schemaName = "public",
  ): Promise<boolean> {
    const cols = Object.keys(row);
    const sql = cols.length
      ? `insert into ${q(schemaName)}.${q(tableName)} (${cols.map(q).join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")}) returning 1`
      : `insert into ${q(schemaName)}.${q(tableName)} default values returning 1`;
    const params = cols.map((c) => row[c]);
    if ((await this.ownerProbe(sql, params, tableName)) === "blocked") return false;
    const r = await this.as(who, () => this.db.query(sql, params));
    return r !== "refused" && r.length > 0;
  }

  /** Inserts a row as the owner if it can be made, ignoring failure (for optional related rows). */
  async tryInsert(tableName: string, given: Row, schemaName = "public"): Promise<Row | null> {
    await this.db.exec("savepoint himaya_try");
    try {
      const row = await this.insert(tableName, given, 0, schemaName);
      await this.db.exec("release savepoint himaya_try");
      return row;
    } catch {
      await this.db.exec("rollback to savepoint himaya_try");
      return null;
    }
  }

  /** Labels of an enum type, or [] when the type isn't an enum. */
  async enumLabels(type: string): Promise<string[]> {
    const rows = await this.db.query<{ l: string }>(
      `select e.enumlabel as l from pg_catalog.pg_enum e where e.enumtypid = to_regtype($1) order by e.enumsortorder`,
      [type],
    );
    return rows.map((r) => r.l);
  }

  /** A SET clause that changes a column to another value the schema accepts. */
  async changeClause(table: TableInfo, col: Column): Promise<{ sql: string; params: unknown[] }> {
    const c = q(col.name);
    const t = col.type.toLowerCase();
    const listed = checkListValues(table, col.name);
    const labels = listed.length ? listed : await this.enumLabels(col.type);
    if (labels.length >= 2) {
      const cast = listed.length ? "" : `::${col.type}`;
      return {
        sql: `${c} = case when ${c}::text = $1 then $2${cast} else $1${cast} end`,
        params: [labels[0], labels[1]],
      };
    }
    if (/^(integer|bigint|smallint|numeric|real|double)/.test(t))
      return { sql: `${c} = coalesce(${c}, 0) + 1`, params: [] };
    if (t === "boolean") return { sql: `${c} = not coalesce(${c}, false)`, params: [] };
    if (/^timestamp|^date/.test(t))
      return { sql: `${c} = coalesce(${c}, now()) + interval '1 day'`, params: [] };
    if (t === "uuid") return { sql: `${c} = gen_random_uuid()`, params: [] };
    if (t === "jsonb")
      return {
        sql: `${c} = coalesce(${c}, '{}'::jsonb) || '{"himaya":"changed"}'::jsonb`,
        params: [],
      };
    if (t === "json") return { sql: `${c} = '{"himaya":"changed"}'::json`, params: [] };
    if (/^(text|character varying|character|citext)/.test(t))
      return { sql: `${c} = coalesce(${c}, '') || '-changed'`, params: [] };
    throw new CantCheck(
      `Himaya can't make a new value for ${table.name}.${col.name} (${col.type})`,
    );
  }

  /**
   * A change Himaya can make to the row: the first column (not a key, not in `avoid`) whose change
   * works for the database owner. A trigger that stops even the owner still counts as a change to
   * try, since no user should get further than the owner.
   */
  async changeFor(
    tableName: string,
    id: unknown,
    avoid: readonly string[],
  ): Promise<{ sql: string; params: unknown[] }> {
    const t = this.table(tableName);
    const pk = this.pk(tableName);
    const candidates = t.columns.filter(
      (c) =>
        !avoid.includes(c.name) &&
        !t.primaryKey.includes(c.name) &&
        !t.foreignKeys.some((f) => f.columns.includes(c.name)),
    );
    let blocked: { sql: string; params: unknown[] } | null = null;
    let lastProblem = "";
    for (const col of candidates) {
      let clause: { sql: string; params: unknown[] };
      try {
        clause = await this.changeClause(t, col);
      } catch (e) {
        lastProblem = firstLine(e);
        continue;
      }
      const sql = `update public.${q(tableName)} set ${clause.sql} where ${q(pk)} = $${clause.params.length + 1} returning 1`;
      try {
        const r = await this.ownerProbe(sql, [...clause.params, id], tableName);
        if (r === "ok") return clause;
        blocked ??= clause;
      } catch (e) {
        lastProblem = firstLine(e);
      }
    }
    if (blocked) return blocked;
    throw new CantCheck(
      `Himaya couldn't find a column of ${tableName} it can change in a test${lastProblem ? ` (${lastProblem})` : ""}`,
    );
  }

  /** A distinctive value for a column, so it can be recognised wherever it shows up. */
  distinctValue(table: TableInfo, col: Column): unknown {
    const listed = checkListValues(table, col.name);
    if (listed[0] !== undefined) return listed[0];
    const t = col.type.toLowerCase();
    const n = 900_000 + this.salt++;
    if (t === "uuid") return randomUUID();
    if (/^(integer|bigint|numeric|real|double precision)/.test(t)) return n;
    if (t === "smallint") return 31_000 + (n % 1000);
    if (t === "boolean") return true;
    if (/^timestamp/.test(t)) return "1971-02-03T04:05:06Z";
    if (t === "date") return "1971-02-03";
    if (/^jsonb?$/.test(t)) return JSON.stringify({ himaya: `hidden-${n}` });
    if (/^(text|character varying|character|citext|name)/.test(t)) return `himaya-hidden-${n}`;
    throw new CantCheck(
      `Himaya can't make a test value for ${table.name}.${col.name} (${col.type})`,
    );
  }

  /** A session for a role from the profile's role_membership. */
  async member(label: string, role: string, membership: unknown): Promise<Principal> {
    const id = await this.user(label);
    const m = membership as
      { table?: string; userColumn?: string; where?: Row; appMetadata?: Row } | undefined;
    if (m?.appMetadata)
      return { label, role: "authenticated", sub: id, appMetadata: m.appMetadata };
    if (m?.table && m.userColumn)
      await this.insert(m.table, { ...(m.where ?? {}), [m.userColumn]: id });
    return { label, role: "authenticated", sub: id };
  }
}

export const VISITOR: Principal = { label: "a visitor who isn't signed in", role: "anon" };
export const SERVER: Principal = { label: "the app's server (service role)", role: "service_role" };
export const signedIn = (label: string, sub: string): Principal => ({
  label,
  role: "authenticated",
  sub,
});
