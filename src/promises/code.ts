/**
 * Code promises, checked statically (docs/PROMISES.md). `no-secrets-in-browser` reuses the SEC-01
 * and SEC-03 detectors; `admin-only-action` reuses ACCESS-02's server-side admin check (M5);
 * `server-price` reuses PAY-01's price tracing (M6); `ai-asks-first` plugs in with M7b. Every route a
 * promise names must exist. Nothing here runs project code.
 */
import type { ScanContext } from "../engine/context.js";
import type { PromiseSpec } from "./schema.js";
import { sec01 } from "../packs/nextjs/checks/sec01.js";
import { sec03 } from "../packs/supabase/checks/sec03.js";
import type { CodeModel } from "../engine/project.js";
import { adminGaps } from "../packs/nextjs/checks/access.js";
import { pay01 } from "../packs/payments/checks.js";
import { aiTools, powersOf } from "../packs/core/checks/ai.js";
import { CODE_PROMISE_FAILURES } from "../copy/promises.js";

export type CodeResult =
  | { status: "kept"; cases: number }
  | { status: "broken"; cases: number; firstFailure: string; subject?: string }
  | { status: "not-yet"; reason: string }
  | { status: "cant-check"; reason: string }
  | { status: "invalid"; reason: string };

const NOT_YET: Partial<Record<PromiseSpec["kind"], string>> = {};

export async function checkCodePromise(ctx: ScanContext, p: PromiseSpec): Promise<CodeResult> {
  if (p.kind === "no-secrets-in-browser") {
    const found = [...(await sec01.run(ctx)), ...(await sec03.run(ctx))];
    const first = found[0];
    return first
      ? { status: "broken", cases: 2, firstFailure: first.title.replace(/\.$/, "").toLowerCase() }
      : { status: "kept", cases: 2 };
  }
  if (p.kind === "admin-only-action" || p.kind === "server-price") {
    // Every route a promise names must exist in the app; unknown names are errors, not guesses.
    const code = ctx.code();
    const unknown = p.routes.filter((r) => filesForRoute(code, r).length === 0);
    if (unknown.length)
      return {
        status: "invalid",
        reason: CODE_PROMISE_FAILURES.noRoute(unknown),
      };
  }
  if (p.kind === "server-price") {
    const code = ctx.code();
    const found = await pay01.run(ctx);
    let cases = 0;
    for (const route of p.routes) {
      const files = routeFiles(code, route);
      cases += files.size;
      const hit = found.find((f) => files.has(f.location.file));
      if (hit)
        return {
          status: "broken",
          cases,
          firstFailure: CODE_PROMISE_FAILURES.serverPrice(
            route,
            `${hit.location.file}:${hit.location.line}`,
          ),
        };
    }
    return { status: "kept", cases };
  }
  if (p.kind === "ai-asks-first") {
    const code = ctx.code();
    // Tables an action names must exist (when the schema can be read); unknown names are errors.
    const schema = await ctx.schema();
    for (const a of p.actions) {
      const table = /^(update|delete|insert):(.+)$/.exec(a)?.[2];
      if (table && schema && !schema.tables.some((t) => t.schema === "public" && t.name === table))
        return { status: "invalid", reason: CODE_PROMISE_FAILURES.noTable(table) };
    }
    const tools = aiTools(code);
    if (!tools.length) return { status: "invalid", reason: CODE_PROMISE_FAILURES.noAiTools };
    let cases = 0;
    const unreadable: string[] = [];
    for (const tool of tools) {
      const powers = powersOf(code, tool);
      // Writes the engine can't read (another database library, or a database function that may
      // change any table): the promise can't be called kept.
      if ((powers.otherWrites || powers.rpcWrites) && !powers.confirmed) unreadable.push(tool.name);
      for (const action of p.actions) {
        cases++;
        if (powers.actions.includes(action) && !powers.confirmed && !powers.proposalOnly)
          return {
            status: "broken",
            cases,
            firstFailure: CODE_PROMISE_FAILURES.aiAction(action, tool.name),
            subject: `tool:${tool.name}`,
          };
      }
    }
    // A tool writing through a library the engine can't read yet: never a false "kept".
    if (unreadable.length)
      return { status: "cant-check", reason: CODE_PROMISE_FAILURES.aiUnreadable(unreadable) };
    return { status: "kept", cases };
  }
  if (p.kind === "admin-only-action") {
    const code = ctx.code();
    let cases = 0;
    for (const route of p.routes) {
      const files = routeFiles(code, route);
      const gaps = adminGaps(code, files, ctx.discovered.vite.present);
      cases += files.size;
      const gap = gaps[0];
      if (gap)
        return {
          status: "broken",
          cases,
          firstFailure:
            gap.name === "page"
              ? CODE_PROMISE_FAILURES.adminPage(route)
              : gap.name.startsWith("action:")
                ? CODE_PROMISE_FAILURES.adminAction(
                    gap.name.startsWith("action:inline@") ? null : gap.name.slice(7),
                    route,
                  )
                : CODE_PROMISE_FAILURES.adminMethod(gap.name, route),
        };
    }
    return { status: "kept", cases };
  }
  return { status: "not-yet", reason: NOT_YET[p.kind] ?? "Not checkable by Himaya yet." };
}

/** The files serving a route, plus the server-action files its pages import (they run on the same screen). */
function routeFiles(code: CodeModel, route: string): Set<string> {
  const files = new Set(filesForRoute(code, route));
  for (const e of code.imports)
    if (files.has(e.from) && code.directives.get(e.to)?.has("use server")) files.add(e.to);
  return files;
}

/**
 * The app files that serve a URL path: App Router pages and route handlers, Pages Router pages and
 * API routes. A static match wins over a dynamic one ("/orders/new" before "/orders/[id]"), and
 * catch-all segments ("[...slug]", "[[...slug]]") match the rest of the path.
 */
export function filesForRoute(code: CodeModel, route: string): string[] {
  const want = route.replace(/\/+$/, "").split("/").filter(Boolean);
  const exact: string[] = [];
  const dynamic: string[] = [];
  for (const path of code.files.keys()) {
    const m =
      /^(?:src\/)?app\/(.*?)\/?(?:page|route)\.(?:tsx|jsx|ts|js|mjs)$/.exec(path) ??
      /^(?:src\/)?pages\/(?!_)(.*?)(?:\/?index)?\.(?:tsx|jsx|ts|js)$/.exec(path);
    if (!m) continue;
    const segs = (m[1] ?? "")
      .split("/")
      .filter((x) => x && !/^\(.*\)$/.test(x) && !x.startsWith("@"));
    let isDynamic = false;
    let ok = true;
    for (let i = 0; i < Math.max(segs.length, want.length); i++) {
      const s = segs[i];
      const w = want[i];
      if (s === undefined) {
        ok = false;
        break;
      }
      if (/^\[\[?\.\.\./.test(s)) {
        // Catch-all: "[...x]" needs at least one more segment, "[[...x]]" also matches none.
        isDynamic = true;
        ok = w !== undefined || s.startsWith("[[");
        break;
      }
      if (w === undefined) {
        ok = false;
        break;
      }
      if (s === w) continue;
      if (/^\[.*\]$/.test(s)) {
        isDynamic = true;
        continue;
      }
      ok = false;
      break;
    }
    if (ok) (isDynamic ? dynamic : exact).push(path);
  }
  return exact.length ? exact : dynamic;
}
