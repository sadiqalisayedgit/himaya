/** Shared helpers for the database checks: who owns a row, what's sensitive, and where SQL lives. */
import type { ScanContext } from "../../engine/context.js";
import type { LocatedStatement, PolicyInfo, Schema, TableInfo } from "../../engine/schema.js";
import { locateStatement, sqlName } from "../../engine/schema.js";

export const OWNER_COLUMNS = [
  "user_id",
  "owner_id",
  "author_id",
  "created_by",
  "profile_id",
  "account_id",
  "customer_id",
  "uid",
];
const PERSONAL_COLUMNS =
  /^(user_id|email|phone|phone_number|address|address_line1|line1|full_name|first_name|last_name|dob|date_of_birth)$/;

/** pg_policies prints `( SELECT auth.uid() AS uid)`; normalise that to `auth.uid()`. */
export function norm(expr: string | null): string {
  return (expr ?? "")
    .replace(/\(\s*SELECT\s+auth\.(\w+)\(\)\s+AS\s+\w+\)/gi, "auth.$1()")
    .replace(/\s+/g, " ")
    .trim();
}

export function ownerColumns(t: TableInfo): string[] {
  const fkToUsers = t.foreignKeys
    .filter((f) => f.refSchema === "auth" && f.refTable === "users")
    .flatMap((f) => f.columns);
  return [
    ...new Set([
      ...t.columns.map((c) => c.name).filter((c) => OWNER_COLUMNS.includes(c)),
      ...fkToUsers,
    ]),
  ];
}

/** Sensitive: listed in the profile, or (when the profile lists nothing) holding user-specific columns. */
export function isSensitive(ctx: ScanContext, t: TableInfo): boolean {
  if (ctx.profile.sensitiveTables.includes(t.name)) return true;
  if (ctx.profile.publicTables.includes(t.name)) return false;
  if (ctx.profile.sensitiveTables.length) return false;
  return t.columns.some((c) => PERSONAL_COLUMNS.test(c.name)) || ownerColumns(t).length > 0;
}

/**
 * True when the expression ties some owner column to the caller, and nothing ORed beside it can
 * let other rows through (`user_id = auth.uid() OR true` doesn't count). Casts are allowed.
 */
export function pinsOwner(expr: string | null, owners: readonly string[]): boolean {
  const e = norm(expr)
    .replace(/::(text|uuid|character varying)/g, "")
    .replace(/\(([a-z_.]+)\)/gi, "$1");
  if (/\bOR\b/i.test(e)) return false;
  return owners.some((o) =>
    new RegExp(
      `\\b(\\w+\\.)?${o}\\s*=\\s*auth\\.uid\\(\\)|auth\\.uid\\(\\)\\s*=\\s*(\\w+\\.)?${o}\\b`,
    ).test(e),
  );
}

/** A condition that only checks that someone is signed in. */
export function loginOnly(expr: string | null): boolean {
  const e = norm(expr).replace(/^\((.*)\)$/, "$1");
  return (
    e === "true" ||
    /^auth\.role\(\) = 'authenticated'(::text)?$/i.test(e) ||
    /^auth\.uid\(\) IS NOT NULL$/i.test(e)
  );
}

export function visitorRoles(p: PolicyInfo): boolean {
  return p.roles.includes("anon") || p.roles.includes("public");
}

export function tableStatement(schema: Schema, name: string): LocatedStatement | undefined {
  return locateStatement(
    schema.statements,
    new RegExp(`create\\s+table\\s+(if\\s+not\\s+exists\\s+)?${sqlName(name)}\\b`, "i"),
    "first",
  );
}

export function policyStatement(schema: Schema, p: PolicyInfo): LocatedStatement | undefined {
  const name = p.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return locateStatement(
    schema.statements,
    new RegExp(`create\\s+policy\\s+"?${name}"?\\s+on\\s+${sqlName(p.table, p.schema)}`, "i"),
  );
}

export function firstLine(st: LocatedStatement | undefined, fallback: string): string {
  return st?.text.split("\n").slice(0, 2).join(" ") ?? fallback;
}

export function where(
  st: LocatedStatement | undefined,
  ctx: ScanContext,
): { file: string; line: number } {
  return st
    ? { file: st.file, line: st.line }
    : { file: ctx.discovered.supabase.migrations[0] ?? "supabase/migrations", line: 1 };
}
