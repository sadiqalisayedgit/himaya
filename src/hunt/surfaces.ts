/**
 * `himaya surfaces`: the parts of an app hunters look at, listed by the engine (docs/ARCHITECTURE:
 * Hunt mode). For now database surfaces: tables (with columns) and database functions, each with
 * the migration files that define it and the promise kinds that apply, most sensitive first.
 * M5, M6 and M7b add routes, payment flows and AI tools.
 */
import type { ScanContext } from "../engine/context.js";
import type { Schema, TableInfo } from "../engine/schema.js";

export type Surface = {
  id: string;
  kind: "table" | "function";
  name: string;
  sensitive: boolean;
  files: string[];
  columns?: string[];
  promiseKinds: string[];
};

const USERISH =
  /(^|_)(user|owner|author|creator|patient|doctor|buyer|seller|sender|recipient|member|customer)(_id)?$/;

const ownsUsers = (t: TableInfo) =>
  t.foreignKeys.some((f) => f.refTable === "users" && f.refSchema === "auth");

function kindsFor(t: TableInfo, all: readonly TableInfo[]): string[] {
  const cols = t.columns.map((c) => c.name);
  // Owned directly (a user column) or through a parent row that has an owner (order_items → orders).
  const throughParent = t.foreignKeys.some((f) =>
    all.some((p) => p.schema === f.refSchema && p.name === f.refTable && ownsUsers(p)),
  );
  const userCols =
    t.foreignKeys.filter((f) => f.refTable === "users" && f.refSchema === "auth").length +
    cols.filter((c) => USERISH.test(c)).length +
    (throughParent ? 1 : 0);
  const kinds = ["public-read-admin-write", "append-only", "hidden-columns", "role-only-column"];
  if (userCols >= 1) kinds.unshift("own-rows", "shared-with");
  if (userCols >= 2) kinds.push("parties-only");
  if (cols.some((c) => /visibility|audience|status|published|draft/.test(c)))
    kinds.push("audience");
  if (cols.some((c) => /premium|paid|plan|tier/.test(c))) kinds.push("subscribers-only");
  if (
    cols.some((c) =>
      /(^|_)(team|org|organisation|organization|tenant|workspace|company)_id$/.test(c),
    )
  )
    kinds.push("tenant-isolation");
  if (cols.some((c) => /blocked|block/.test(c))) kinds.push("blocks");
  return kinds;
}

export function databaseSurfaces(ctx: ScanContext, schema: Schema): Surface[] {
  const sensitive = new Set(ctx.profile.sensitiveTables);
  const filesNaming = (name: string) => {
    const re = new RegExp(`\\b${name.replace(/[^\w]/g, "")}\\b`, "i");
    return [...new Set(schema.statements.filter((s) => re.test(s.text)).map((s) => s.file))];
  };
  const tables: Surface[] = schema.tables
    .filter((t) => t.schema === "public")
    .map((t) => ({
      id: `table:${t.name}`,
      kind: "table" as const,
      name: t.name,
      sensitive: sensitive.has(t.name),
      files: filesNaming(t.name),
      columns: t.columns.map((c) => c.name),
      promiseKinds: kindsFor(t, schema.tables),
    }));
  const functions: Surface[] = schema.functions
    .filter((f) => f.schema === "public" && f.returns !== "trigger")
    .map((f) => ({
      id: `function:${f.name}`,
      kind: "function" as const,
      name: f.name,
      sensitive: f.securityDefiner,
      files: filesNaming(f.name),
      promiseKinds: ["role-only-column", "hidden-columns"],
    }));
  const rank = (s: Surface) => (s.sensitive ? 0 : 1) + (s.kind === "function" ? 2 : 0);
  return [...tables, ...functions].sort(
    (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name),
  );
}

export async function surfaces(ctx: ScanContext, max = 20): Promise<Surface[]> {
  const schema = await ctx.schema();
  return schema ? databaseSurfaces(ctx, schema).slice(0, max) : [];
}
