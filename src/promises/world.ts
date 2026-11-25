/**
 * Test worlds for promise grids: users, rows that satisfy the schema (foreign keys, NOT NULL,
 * simple CHECK constraints), and sessions as visitor or signed-in user. Everything happens inside
 * one transaction that is rolled back at the end, so the schema is left as it was.
 */
import { randomUUID } from "node:crypto";
import type { SafeDb } from "../engine/safe-db.js";
import type { Column, Schema, TableInfo } from "../engine/schema.js";

export class CantCheck extends Error {}

export type Principal = {
  label: string;
  role: "anon" | "authenticated";
  sub?: string;
  appMetadata?: Record<string, unknown>;
};
export type Row = Record<string, unknown>;

const q = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** A value for a column that isn't given: from a CHECK list when there is one, else by type. */
function valueFor(table: TableInfo, col: Column, salt: number): unknown {
  const listed = table.checks
    .map(
      (c) => new RegExp(`\\b${col.name}\\b[^']*(?:ANY \\(ARRAY\\[|IN \\()'([^']*)'`).exec(c)?.[1],
    )
    .find((v) => v !== undefined);
  if (listed !== undefined) return listed;
  const t = col.type.toLowerCase();
  if (t === "uuid") return randomUUID();
  if (/^(integer|bigint|smallint|numeric|real|double precision)/.test(t)) return 1 + salt;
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
        who.role === "anon"
          ? { role: "anon" }
          : {
              sub: who.sub,
              role: "authenticated",
              app_metadata: who.appMetadata ?? {},
              user_metadata: {},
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

  /** How many of the given rows `who` can see. */
  async visible(
    who: Principal,
    tableName: string,
    ids: readonly unknown[],
    schemaName = "public",
  ): Promise<number> {
    const pk = this.pk(tableName, schemaName);
    const r = await this.as(who, () =>
      this.db.query<{ n: number }>(
        `select count(*)::int as n from ${q(schemaName)}.${q(tableName)} where ${q(pk)} = any($1)`,
        [ids],
      ),
    );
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
    const r = await this.as(who, () =>
      this.db.query(
        `update ${q(schemaName)}.${q(tableName)} set ${setSql} where ${q(pk)} = $${params.length + 1} returning 1`,
        [...params, id],
      ),
    );
    return r === "refused" ? 0 : r.length;
  }

  async remove(
    who: Principal,
    tableName: string,
    id: unknown,
    schemaName = "public",
  ): Promise<number> {
    const pk = this.pk(tableName, schemaName);
    const r = await this.as(who, () =>
      this.db.query(
        `delete from ${q(schemaName)}.${q(tableName)} where ${q(pk)} = $1 returning 1`,
        [id],
      ),
    );
    return r === "refused" ? 0 : r.length;
  }

  /** Whether `who` could insert a row with these values (prepared as the owner first, so failures are real refusals). */
  async canInsert(
    who: Principal,
    tableName: string,
    row: Row,
    schemaName = "public",
  ): Promise<boolean> {
    const cols = Object.keys(row);
    const sql = `insert into ${q(schemaName)}.${q(tableName)} (${cols.map(q).join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")}) returning 1`;
    const params = cols.map((c) => row[c]);
    // The same insert must work for the database owner, or the case can't tell us anything.
    await this.db.exec("savepoint himaya_probe");
    try {
      await this.db.query(sql, params);
    } catch {
      throw new CantCheck(
        `a test row for ${tableName} couldn't be inserted even by the database owner. Add a seed: hint.`,
      );
    } finally {
      await this.db.exec("rollback to savepoint himaya_probe");
    }
    const r = await this.as(who, () => this.db.query(sql, params));
    return r !== "refused" && r.length > 0;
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
export const signedIn = (label: string, sub: string): Principal => ({
  label,
  role: "authenticated",
  sub,
});
