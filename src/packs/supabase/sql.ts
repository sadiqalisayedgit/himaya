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

/** Holds contact or identity details (an email, a phone number, a name, a user ID). */
export function hasPersonalColumns(t: TableInfo): boolean {
  return t.columns.some((c) => PERSONAL_COLUMNS.test(c.name));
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
/**
 * The expression without sub-queries that read a table (`EXISTS (SELECT 1 FROM roles r WHERE
 * r.id = auth.uid() …)`): a match on the caller inside one checks something about the caller (a
 * role), not that the row is theirs. `(SELECT auth.uid())` reads no table and is kept.
 */
export function withoutTableSubqueries(e: string): string {
  let out = e;
  for (let guard = 0; guard < 20; guard++) {
    const m = /\(\s*SELECT\b/i.exec(out);
    if (!m) break;
    let depth = 0;
    let end = -1;
    for (let i = m.index; i < out.length; i++) {
      if (out[i] === "(") depth++;
      else if (out[i] === ")" && --depth === 0) {
        end = i;
        break;
      }
    }
    if (end < 0) break;
    const inner = out.slice(m.index, end + 1);
    // Only a check on the caller's role (role = 'admin', is_admin) that isn't tied to the outer
    // row (no a.col = b.col between two tables) is set aside; anything else stays and counts.
    const roleCheck =
      /\bFROM\b/i.test(inner) &&
      /role\w*\s*=\s*'|'\w*admin\w*'|is_admin|is_super_admin/i.test(inner) &&
      !/\b\w+\.\w+\s*=\s*\w+\.\w+\b/.test(inner.replace(/auth\.uid\(\)/gi, "x"));
    out = roleCheck
      ? out.slice(0, m.index) + "(subquery)" + out.slice(end + 1)
      : out.slice(0, m.index) + inner.replace(/^\(\s*SELECT\b/i, "(") + out.slice(end + 1);
  }
  return out;
}

export function pinsOwner(expr: string | null, owners: readonly string[]): boolean {
  const e = withoutTableSubqueries(norm(expr))
    .replace(/::(text|uuid|character varying)/g, "")
    .replace(/\(([a-z_.]+)\)/gi, "$1");
  if (/\bOR\b/i.test(e)) return false;
  return owners.some((o) =>
    new RegExp(
      `\\b(\\w+\\.)?${o}\\s*=\\s*auth\\.uid\\(\\)|auth\\.uid\\(\\)\\s*=\\s*(\\w+\\.)?${o}\\b`,
    ).test(e),
  );
}

/**
 * A condition that only lets a signed-in user with a role through: one of its AND-joined parts is a
 * helper handed the caller's ID (`has_role(auth.uid(), 'admin')`, `in_sales_team(auth.uid())`) or a
 * no-argument admin check (`is_admin()`); the other parts can only narrow it further. A visitor has no user ID, so such helpers say no.
 * A top-level OR disqualifies it, and a helper only counts as the whole of its part (so
 * `has_role(…) = false`, `coalesce(has_role(…), true)` or `NOT has_role(…)` don't).
 */
/** Removes brackets that wrap the whole text, and only those: `((a(b)))` → `a(b)`. */
export function stripOuter(t: string): string {
  let out = t.trim();
  for (;;) {
    if (!out.startsWith("(") || !out.endsWith(")")) return out;
    let depth = 0;
    for (let i = 0; i < out.length - 1; i++) {
      if (out[i] === "(") depth++;
      else if (out[i] === ")") depth--;
      if (depth === 0) return out;
    }
    out = out.slice(1, -1).trim();
  }
}

/** Splits on a keyword at the top level only (not inside brackets or quotes). */
export function splitTop(t: string, word: "AND" | "OR"): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = false;
  let start = 0;
  const re = new RegExp(`^\\s${word}\\s`, "i");
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === "'") quote = !quote;
    if (quote) continue;
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (depth === 0 && re.test(t.slice(i, i + word.length + 2))) {
      out.push(t.slice(start, i));
      start = i + word.length + 1;
    }
  }
  out.push(t.slice(start));
  return out.map((p) => stripOuter(p.trim()));
}

export function roleGated(expr: string | null): boolean {
  // `(select is_admin())`, stored by Postgres as `( SELECT is_admin() AS is_admin)`, is the
  // helper call itself, written so it runs once per query.
  const e = stripOuter(
    norm(expr).replace(
      /\(\s*SELECT\s+([\w.]+\s*\([^()]*(?:\([^()]*\)[^()]*)*\))\s+AS\s+\w+\s*\)/gi,
      "$1",
    ),
  );
  if (!e) return false;
  // An OR at the top level could let visitors in by its other side.
  if (splitTop(e, "OR").length > 1) return false;
  // Parts joined by AND only narrow: one clean role helper that says no to visitors is enough,
  // whatever the other parts say. A helper named for letting people in (not banned, public,
  // guest) might say yes to a visitor, so it doesn't count.
  const handedCaller = /^([\w.]+)\s*\(\s*auth\.uid\(\)\s*(,\s*'[\w-]+'(::[\w.]+)?\s*)?\)$/i;
  const adminCheck =
    /^([\w.]*\.)?(is|has)_?(super_?)?(admin|staff|moderator|manager)\w*\s*\(\s*\)$/i;
  const permissive = /not|ban|block|guest|anon|public|visitor|everyone|any/i;
  return splitTop(e, "AND").some((p) => {
    const m = handedCaller.exec(p) ?? adminCheck.exec(p);
    const name = (p.split("(")[0] ?? "").split(".").pop() ?? "";
    return !!m && !permissive.test(name);
  });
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

/**
 * A write rule only staff pass: a role helper (`has_role(auth.uid(), 'admin')`, `is_admin()`), an
 * `EXISTS` sub-query that checks the caller's role (`… where id = auth.uid() and role = 'admin'`),
 * or a check of the login token's role claim (`auth.jwt() ->> 'role' = 'admin'`).
 */
export function staffOnlyGate(expr: string | null): boolean {
  if (roleGated(expr)) return true;
  const e = norm(expr);
  if (!e || /\bOR\b/i.test(e)) return false;
  const rest = withoutTableSubqueries(e)
    .replace(/\(subquery\)/g, "")
    .replace(/\b(EXISTS|AND)\b|[()\s]/gi, "");
  if (/\(subquery\)/.test(withoutTableSubqueries(e)) && rest === "") return true;
  return /auth\.jwt\(\)[^=]*?(role|admin)[^=]*?=\s*'(admin|super_?admin|staff|editor|moderator)'/i.test(
    e,
  );
}
