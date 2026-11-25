/**
 * ACCESS-01 to ACCESS-05 (docs/CHECKS.md: Access): writes with no login check, admin areas
 * guarded only in the browser, records fetched by ID with no owner filter, login redirects to any
 * website, and apps holding private data with no login at all. Static: nothing here runs code.
 */
import { Node, SyntaxKind, type SourceFile } from "ts-morph";
import type { Check } from "../../../engine/packs.js";
import type { ScanContext } from "../../../engine/context.js";
import type { Finding } from "../../../engine/finding.js";
import type { CodeModel } from "../../../engine/project.js";
import { makeFinding } from "../../../engine/make-finding.js";
import {
  routeHandlers,
  serverActions,
  supabaseChains,
  taintIn,
  WRITE_METHODS,
  SUPABASE_WRITES,
  type RouteHandler,
} from "../../../engine/code.js";
import { ownerColumns, pinsOwner } from "../../supabase/sql.js";
import { copyFor } from "../../../copy/checks.js";
import {
  anyLogin,
  authHelpers,
  checksAdmin,
  checksLogin,
  fileChecksAdmin,
  middlewareChecksLogin,
} from "../auth.js";

const words = (s: string) => s.replace(/_/g, " ");
const singular = (s: string) => words(s).replace(/ies$/, "y").replace(/s$/, "");

/** Server entry points: route handlers, server actions, and server-component pages and layouts. */
export function serverFunctions(code: CodeModel): RouteHandler[] {
  const out: RouteHandler[] = [];
  for (const [path, sf] of code.files) {
    out.push(...routeHandlers(path, sf));
    if (code.directives.get(path)?.has("use server")) out.push(...serverActions(path, sf));
    if (
      /^(src\/)?app\/(.*\/)?(page|layout)\.(tsx|jsx|ts|js)$/.test(path) &&
      !code.directives.get(path)?.has("use client")
    ) {
      const def = sf.getDefaultExportSymbol()?.getDeclarations()[0];
      const fn = def && Node.isExportAssignment(def) ? def.getExpression() : def;
      if (
        fn &&
        (Node.isFunctionDeclaration(fn) ||
          Node.isArrowFunction(fn) ||
          Node.isFunctionExpression(fn))
      )
        out.push({ file: path, method: "PAGE", fn, line: fn.getStartLineNumber() });
    }
  }
  return out;
}

const within = (outer: Node, inner: Node) =>
  inner.getPos() >= outer.getPos() && inner.getEnd() <= outer.getEnd();

const WEBHOOK = /constructEvent|validateWebhookSignature|createHmac|timingSafeEqual/;

// ---------- ACCESS-01 ----------

const VERB: Record<string, string> = {
  insert: "add rows to",
  upsert: "change",
  update: "change",
  delete: "delete rows from",
};

export const access01: Check = {
  id: "ACCESS-01",
  run(ctx) {
    const code = ctx.code();
    const helpers = authHelpers(code);
    const middleware = middlewareChecksLogin(code, helpers);
    const c = copyFor("ACCESS-01");
    const out: Finding[] = [];
    for (const h of serverFunctions(code)) {
      const isWrite =
        WRITE_METHODS.has(h.method) || h.method === "ANY" || h.method.startsWith("action:");
      if (!isWrite || /webhook/i.test(h.file) || WEBHOOK.test(h.fn.getText())) continue;
      const sf = code.files.get(h.file);
      if (!sf) continue;
      const writes = supabaseChains(h.file, sf).filter(
        (ch) =>
          within(h.fn, ch.node) &&
          ((ch.kind === "table" && ch.ops.some((o) => SUPABASE_WRITES.has(o.name))) ||
            ch.kind === "rpc") &&
          !(ch.target && ctx.profile.publicWriteTables.includes(ch.target)),
      );
      const first = writes.find((w) => !checksLogin(h.fn, helpers, w.line));
      if (!first) continue;
      const op =
        first.kind === "rpc"
          ? "rpc"
          : (first.ops.find((o) => SUPABASE_WRITES.has(o.name))?.name ?? "update");
      const what =
        first.kind === "rpc"
          ? `run ${first.target ?? "a database function"}`
          : `${VERB[op] ?? "change"} ${words(first.target ?? "your data")}`;
      out.push(
        makeFinding(ctx, {
          checkId: "ACCESS-01",
          pack: "nextjs",
          tracks: ["TT-02"],
          file: h.file,
          line: first.line,
          anchor: `${h.method}:${first.target ?? "rpc"}`,
          title: c.says(what),
          explanation: c.explain(`${h.file} (${h.method.replace(/^action:/, "server action ")})`),
          evidence: first.node.getText().split("\n")[0] ?? "",
          exposure: "public",
          touches:
            first.target && ctx.profile.sensitiveTables.includes(first.target)
              ? ["personal-data"]
              : [],
          ...(middleware
            ? {
                severity: "low" as const,
                severityReason: "middleware.ts checks the login, so this is defence in depth",
              }
            : {}),
          ...(first.target ? { subject: first.target } : {}),
        }),
      );
    }
    return out;
  },
};

// ---------- ACCESS-02 ----------

const ADMIN_PATH = /^(src\/)?(app|pages)\/(.*\/)?admin(\/|\.|$)/;

/** Files under an admin folder, and the server-action files admin pages import. */
function adminFiles(code: CodeModel): Set<string> {
  const out = new Set([...code.files.keys()].filter((p) => ADMIN_PATH.test(p)));
  for (const e of code.imports)
    if (out.has(e.from) && code.directives.get(e.to)?.has("use server")) out.add(e.to);
  return out;
}

/** Layouts above `path` (app router), nearest first. */
export function layoutsAbove(code: CodeModel, path: string): SourceFile[] {
  const parts = path.split("/");
  const out: SourceFile[] = [];
  for (let i = parts.length - 1; i > 0; i--) {
    const dir = parts.slice(0, i).join("/");
    for (const ext of ["tsx", "jsx", "ts", "js"]) {
      const sf = code.files.get(`${dir}/layout.${ext}`);
      if (sf) out.push(sf);
    }
  }
  return out;
}

export function adminGaps(
  code: CodeModel,
): { file: string; line: number; name: string; loggedIn: boolean }[] {
  const helpers = authHelpers(code);
  const admin = adminFiles(code);
  const gaps: { file: string; line: number; name: string; loggedIn: boolean }[] = [];
  for (const path of admin) {
    const sf = code.files.get(path);
    if (!sf) continue;
    const isPage = /\/page\.(tsx|jsx|ts|js)$/.test(path) || /^(src\/)?pages\//.test(path);
    if (isPage && !/^(src\/)?pages\/api\//.test(path)) {
      const guarded =
        fileChecksAdmin(sf, helpers) ||
        layoutsAbove(code, path).some((l) => fileChecksAdmin(l, helpers));
      if (!guarded)
        gaps.push({ file: path, line: 1, name: "page", loggedIn: checksLogin(sf, helpers) });
    }
    const fns: RouteHandler[] = [
      ...routeHandlers(path, sf),
      ...(code.directives.get(path)?.has("use server") ? serverActions(path, sf) : []),
    ];
    for (const h of fns)
      if (!checksAdmin(h.fn, helpers))
        gaps.push({
          file: path,
          line: h.line,
          name: h.method,
          loggedIn: checksLogin(h.fn, helpers),
        });
  }
  return gaps;
}

export const access02: Check = {
  id: "ACCESS-02",
  run(ctx) {
    const code = ctx.code();
    const c = copyFor("ACCESS-02");
    return adminGaps(code).map((g) =>
      makeFinding(ctx, {
        checkId: "ACCESS-02",
        pack: "nextjs",
        tracks: ["TT-02"],
        file: g.file,
        line: g.line,
        anchor: g.name,
        title: c.says(""),
        explanation: c.explain(
          g.name === "page"
            ? `${g.file} decides who is an admin only in the browser (or not at all)`
            : `${g.name.replace(/^action:/, "The server action ")} in ${g.file} doesn't check on the server that the caller is an admin`,
        ),
        evidence: g.name,
        exposure: g.loggedIn ? "authenticated" : "public",
        touches: ["personal-data"],
      }),
    );
  },
};

// ---------- ACCESS-03 ----------

export const access03: Check = {
  id: "ACCESS-03",
  async run(ctx) {
    const code = ctx.code();
    const schema = await ctx.schema();
    const c = copyFor("ACCESS-03");
    const out: Finding[] = [];
    for (const h of serverFunctions(code)) {
      const sf = code.files.get(h.file);
      if (!sf) continue;
      const tainted = taintIn(h.fn);
      for (const ch of supabaseChains(h.file, sf)) {
        if (ch.kind !== "table" || !ch.target || !within(h.fn, ch.node)) continue;
        if (!ch.ops.some((o) => o.name === "select")) continue;
        const table = schema?.tables.find((t) => t.schema === "public" && t.name === ch.target);
        const sensitive =
          ctx.profile.sensitiveTables.includes(ch.target) ||
          (table ? ownerColumns(table).length > 0 : false);
        if (!sensitive || ctx.profile.publicTables.includes(ch.target)) continue;
        const owners = table ? ownerColumns(table) : ["user_id", "owner_id"];
        const filters = ch.ops.filter((o) => o.name === "eq" || o.name === "match");
        const byId = filters.find((o) => {
          const col = o.args[0];
          const name =
            col && (Node.isStringLiteral(col) || Node.isNoSubstitutionTemplateLiteral(col))
              ? col.getLiteralValue()
              : "";
          return (
            (name === "id" || (table?.primaryKey.includes(name) ?? false)) && tainted(o.args[1])
          );
        });
        if (!byId) continue;
        const ownerFiltered = filters.some((o) => {
          const col = o.args[0];
          const name =
            col && (Node.isStringLiteral(col) || Node.isNoSubstitutionTemplateLiteral(col))
              ? col.getLiteralValue()
              : "";
          return owners.includes(name);
        });
        if (ownerFiltered) continue;
        // Row security that limits reads to the owner already stops this (unless the client skips it).
        const adminClient = /admin|service/i.test(ch.client);
        const rlsHolds =
          !adminClient &&
          !!table?.rls &&
          !!schema &&
          schema.policies
            .filter(
              (p) =>
                p.schema === "public" &&
                p.table === table.name &&
                p.permissive &&
                (p.cmd === "SELECT" || p.cmd === "ALL"),
            )
            .every((p) => pinsOwner(p.qual, owners)) &&
          schema.policies.some(
            (p) =>
              p.schema === "public" &&
              p.table === table.name &&
              (p.cmd === "SELECT" || p.cmd === "ALL"),
          );
        out.push(
          makeFinding(ctx, {
            checkId: "ACCESS-03",
            pack: "nextjs",
            tracks: ["TT-02"],
            file: h.file,
            line: ch.line,
            anchor: `${h.method}:${ch.target}`,
            title: c.says(singular(ch.target)),
            explanation: c.explain(
              `${h.file} loads a row of ${ch.target} by the ID in the request`,
            ),
            evidence: ch.node.getText().split("\n").join(" ").slice(0, 160),
            exposure: checksLogin(h.fn, authHelpers(code)) ? "authenticated" : "public",
            touches: ["personal-data"],
            subject: ch.target,
            ...(rlsHolds
              ? {
                  severity: "low" as const,
                  severityReason: `row security on ${ch.target} already limits reads to the owner, so this is defence in depth`,
                }
              : {}),
          }),
        );
      }
    }
    return out;
  },
};

// ---------- ACCESS-04 ----------

const REDIRECT =
  /^(redirect|permanentRedirect|NextResponse\.redirect|Response\.redirect|res\.redirect)$/;

/** Whether the redirect target passes through a same-site check (in the handler or a helper). */
function sameSiteChecked(code: CodeModel, fn: Node, arg: Node): boolean {
  const checks = (text: string) =>
    /startsWith\(\s*["'`]\/["'`]\s*\)/.test(text) && /["'`]\/\/["'`]|\\\/\\\//.test(text);
  if (checks(fn.getText())) return true;
  for (const call of [arg, ...arg.getDescendants()].filter(Node.isCallExpression)) {
    const name = call.getExpression().getText().split(".").pop() ?? "";
    for (const sf of code.files.values()) {
      const decl = sf.getFunction(name) ?? sf.getVariableDeclaration(name);
      if (decl && checks(decl.getText())) return true;
    }
  }
  return false;
}

export const access04: Check = {
  id: "ACCESS-04",
  run(ctx) {
    const code = ctx.code();
    const c = copyFor("ACCESS-04");
    const out: Finding[] = [];
    for (const h of serverFunctions(code)) {
      const tainted = taintIn(h.fn);
      for (const call of h.fn.getDescendantsOfKind(SyntaxKind.CallExpression)) {
        if (!REDIRECT.test(call.getExpression().getText())) continue;
        const arg = call.getArguments()[0];
        if (!arg || !tainted(arg) || sameSiteChecked(code, h.fn, arg)) continue;
        out.push(
          makeFinding(ctx, {
            checkId: "ACCESS-04",
            pack: "nextjs",
            tracks: ["TT-02"],
            file: h.file,
            line: call.getStartLineNumber(),
            anchor: `${h.method}:redirect`,
            title: c.says(""),
            explanation: c.explain(h.file),
            evidence: call.getText().slice(0, 160),
            exposure: "public",
            touches: ["auth"],
          }),
        );
      }
    }
    return out;
  },
};

// ---------- ACCESS-05 ----------

export const access05: Check = {
  id: "ACCESS-05",
  run(ctx: ScanContext) {
    const p = ctx.profile;
    const holdsPrivate =
      p.handles.includes("personal-data") ||
      p.handles.includes("internal") ||
      p.sensitiveTables.length > 0;
    if (!holdsPrivate || p.accessGate) return [];
    if (
      p.intentionallyPublic &&
      !p.handles.includes("personal-data") &&
      p.sensitiveTables.length === 0
    )
      return [];
    const code = ctx.code();
    if (anyLogin(code)) return [];
    // Pages that read a sensitive table, reachable by anyone.
    const reads: { file: string; line: number; table: string }[] = [];
    for (const h of serverFunctions(code)) {
      const sf = code.files.get(h.file);
      if (!sf) continue;
      for (const ch of supabaseChains(h.file, sf))
        if (
          ch.kind === "table" &&
          ch.target &&
          p.sensitiveTables.includes(ch.target) &&
          within(h.fn, ch.node)
        )
          reads.push({ file: h.file, line: ch.line, table: ch.target });
    }
    const c = copyFor("ACCESS-05");
    reads.sort(
      (a, b) => a.file.split("/").length - b.file.split("/").length || a.file.localeCompare(b.file),
    );
    const first = reads[0];
    const file =
      first?.file ??
      [...code.files.keys()].find((f) => /^(src\/)?app\/layout\./.test(f)) ??
      "himaya.md";
    return [
      makeFinding(ctx, {
        checkId: "ACCESS-05",
        pack: "nextjs",
        tracks: ["TT-02"],
        file,
        line: first?.line ?? 1,
        anchor: "no-login",
        title: c.says(first ? words(first.table) : "your data"),
        explanation: c.explain(
          first ? `${first.file} reads ${first.table}` : "No page or route checks who is asking",
        ),
        evidence: first ? `${first.file} reads ${first.table}` : "no login check anywhere",
        exposure: "public",
        touches: ["personal-data"],
        ...(first
          ? {
              severity: "critical" as const,
              severityReason: "a sensitive table is read on a page anyone can open",
            }
          : {}),
        ...(first ? { subject: first.table } : {}),
      }),
    ];
  },
};
