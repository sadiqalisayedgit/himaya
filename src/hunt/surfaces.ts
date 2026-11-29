/**
 * `himaya surfaces`: the parts of an app hunters look at, listed by the engine (docs/ARCHITECTURE:
 * Hunt mode). For now database surfaces: tables (with columns) and database functions, each with
 * the migration files that define it and the promise kinds that apply, most sensitive first.
 * Routes and server actions from M5; M6 and M7b add payment flows and AI tools.
 */
import type { ScanContext } from "../engine/context.js";
import type { Schema, TableInfo } from "../engine/schema.js";
import { routeHandlers, serverActions, WRITE_METHODS } from "../engine/code.js";
import { paymentFlows } from "../packs/payments/checks.js";
import { aiTools, powersOf } from "../packs/core/checks/ai.js";

export type Surface = {
  id: string;
  kind: "table" | "function" | "payment" | "ai-tool" | "route" | "action";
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

/** The URL path an App Router or Pages Router API file serves ("/api/orders/[id]"). */
export function urlOf(path: string): string | null {
  const m =
    /^(?:src\/)?app\/(.*?)\/?route\.(?:tsx|jsx|ts|js|mjs)$/.exec(path) ??
    /^(?:src\/)?pages\/(api\/.*?)(?:\/index)?\.(?:tsx|jsx|ts|js)$/.exec(path);
  if (!m) return null;
  const segs = (m[1] ?? "")
    .split("/")
    .filter((x) => x && !/^\(.*\)$/.test(x) && !x.startsWith("@"));
  return "/" + segs.join("/");
}

/** Routes and server actions (M5): admin and writing ones first. */
export function codeSurfaces(ctx: ScanContext): Surface[] {
  const code = ctx.code();
  const out: Surface[] = [];
  for (const [path, sf] of code.files) {
    const url = urlOf(path);
    const handlers = routeHandlers(path, sf);
    if (url && handlers.length)
      out.push({
        id: `route:${url}`,
        kind: "route",
        name: `${handlers.map((h) => h.method).join(",")} ${url}`,
        sensitive: /admin/.test(url) || handlers.some((h) => WRITE_METHODS.has(h.method)),
        files: [path],
        promiseKinds: ["admin-only-action", "server-price"],
      });
    if (code.directives.get(path)?.has("use server"))
      for (const a of serverActions(path, sf))
        out.push({
          id: `action:${path}#${a.method.replace(/^action:/, "")}`,
          kind: "action",
          name: a.method.replace(/^action:/, ""),
          sensitive: /admin/.test(path),
          files: [path],
          promiseKinds: ["admin-only-action"],
        });
  }
  // Payment flows (M6): where a payment is created, so hunters can propose `server-price`.
  for (const h of paymentFlows(code)) {
    const url = urlOf(h.file);
    const name = h.method.replace(/^action:/, "");
    out.push({
      id: `payment:${url ?? h.file}#${name}`,
      kind: "payment",
      name: `${name} ${url ?? h.file} (creates a payment)`,
      sensitive: true,
      files: [h.file],
      promiseKinds: ["server-price"],
    });
  }
  // AI tools (M7b): what the assistant can do, so hunters can propose `ai-asks-first`.
  for (const tool of aiTools(code)) {
    const p = powersOf(code, tool);
    out.push({
      id: `ai-tool:${tool.name}`,
      kind: "ai-tool",
      name: `${tool.name} (${tool.file})`,
      sensitive: p.money || p.message || p.writes.length > 0 || p.otherWrites || p.adminAny,
      files: [tool.file],
      promiseKinds: ["ai-asks-first"],
    });
  }
  return out;
}

export async function surfaces(ctx: ScanContext, max = 20): Promise<Surface[]> {
  const schema = await ctx.schema();
  const all = [...(schema ? databaseSurfaces(ctx, schema) : []), ...codeSurfaces(ctx)];
  const rank = (s: Surface) =>
    (s.sensitive ? 0 : 1) * 10 +
    ["table", "payment", "ai-tool", "route", "action", "function"].indexOf(s.kind);
  return all.sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id)).slice(0, max);
}
