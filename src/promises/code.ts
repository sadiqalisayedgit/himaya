/**
 * Code promises, checked statically (docs/PROMISES.md). `no-secrets-in-browser` reuses the SEC-01
 * and SEC-03 detectors; `admin-only-action` reuses ACCESS-02's server-side admin check (M5);
 * `server-price` and `ai-asks-first` plug in when M6 and M7b land their detectors. Every route a
 * promise names must exist. Nothing here runs project code.
 */
import type { ScanContext } from "../engine/context.js";
import type { PromiseSpec } from "./schema.js";
import { sec01 } from "../packs/nextjs/checks/sec01.js";
import { sec03 } from "../packs/supabase/checks/sec03.js";
import type { CodeModel } from "../engine/project.js";
import { adminGaps } from "../packs/nextjs/checks/access.js";

export type CodeResult =
  | { status: "kept"; cases: number }
  | { status: "broken"; cases: number; firstFailure: string }
  | { status: "not-yet"; reason: string }
  | { status: "invalid"; reason: string };

const NOT_YET: Partial<Record<PromiseSpec["kind"], string>> = {
  "server-price": "Himaya checks this kind with its payments checks (milestone M6).",
  "ai-asks-first": "Himaya checks this kind with its AI checks (milestone M7b).",
};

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
        reason: `there's no route ${unknown.map((r) => `"${r}"`).join(", ")} in this app`,
      };
  }
  if (p.kind === "admin-only-action") {
    const code = ctx.code();
    let cases = 0;
    for (const route of p.routes) {
      const files = new Set(filesForRoute(code, route));
      // Server actions the route's pages import run on the same screen: they must check too.
      for (const e of code.imports)
        if (files.has(e.from) && code.directives.get(e.to)?.has("use server")) files.add(e.to);
      const gaps = adminGaps(code, files);
      cases += files.size;
      const gap = gaps[0];
      if (gap)
        return {
          status: "broken",
          cases,
          firstFailure:
            gap.name === "page"
              ? `a signed-in user who isn't an admin could open ${route}`
              : gap.name.startsWith("action:")
                ? `a signed-in user who isn't an admin could call ${gap.name.startsWith("action:inline@") ? "the page's server action" : `the server action ${gap.name.slice(7)}`} on ${route}`
                : `a signed-in user who isn't an admin could call ${gap.name} ${route}`,
        };
    }
    return { status: "kept", cases };
  }
  return { status: "not-yet", reason: NOT_YET[p.kind] ?? "Not checkable by Himaya yet." };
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
