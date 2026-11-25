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
import { routeHandlers } from "../engine/code.js";
import { authHelpers, checksAdmin, fileChecksAdmin } from "../packs/nextjs/auth.js";
import { layoutsAbove } from "../packs/nextjs/checks/access.js";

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
    const helpers = authHelpers(code);
    let cases = 0;
    for (const route of p.routes)
      for (const file of filesForRoute(code, route)) {
        const sf = code.sourceFile(file);
        if (!sf) continue;
        const isPage = /\/page\.(tsx|jsx|ts|js)$/.test(file);
        if (isPage) {
          cases++;
          const guarded =
            fileChecksAdmin(sf, helpers) ||
            layoutsAbove(code, file).some((l) => fileChecksAdmin(l, helpers));
          if (!guarded)
            return {
              status: "broken",
              cases,
              firstFailure: `a signed-in user who isn't an admin could open ${route}`,
            };
        }
        for (const h of routeHandlers(file, sf)) {
          cases++;
          if (!checksAdmin(h.fn, helpers))
            return {
              status: "broken",
              cases,
              firstFailure: `a signed-in user who isn't an admin could call ${h.method} ${route}`,
            };
        }
      }
    return { status: "kept", cases };
  }
  return { status: "not-yet", reason: NOT_YET[p.kind] ?? "Not checkable by Himaya yet." };
}

/** The app files that serve a URL path (App Router pages and route handlers, Pages Router API). */
export function filesForRoute(code: CodeModel, route: string): string[] {
  const want = route.replace(/\/+$/, "").split("/").filter(Boolean);
  const out: string[] = [];
  for (const path of code.files.keys()) {
    const m =
      /^(?:src\/)?app\/(.*?)\/?(?:page|route)\.(?:tsx|jsx|ts|js|mjs)$/.exec(path) ??
      /^(?:src\/)?pages\/(api\/.*?)(?:\/index)?\.(?:tsx|jsx|ts|js)$/.exec(path);
    if (!m) continue;
    const segs = (m[1] ?? "")
      .split("/")
      .filter((x) => x && !/^\(.*\)$/.test(x) && !x.startsWith("@"));
    const matches =
      segs.length === want.length &&
      segs.every(
        (s, i) =>
          /^\[.*\]$/.test(s) ||
          s === want[i] ||
          (/^\[.*\]$/.test(want[i] ?? "") && /^\[.*\]$/.test(s)),
      );
    if (matches) out.push(path);
  }
  return out;
}
