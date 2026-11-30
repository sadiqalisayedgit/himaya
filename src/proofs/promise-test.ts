/**
 * `himaya promise test` (ROADMAP M9): code promises run against the app's own route handlers with
 * stand-in clients, using the same probes as the checks behind them. `server-price` buys carts
 * with changed prices (PAY-01's probes); `admin-only-action` calls the routes as a visitor, a
 * customer and a customer who calls themselves an admin. The other code kinds are checked by
 * reading the code, and the result says so.
 */
import { CODE_KINDS, parsePromises, type PromiseSpec } from "../promises/schema.js";
import { checkCodePromise, filesForRoute } from "../promises/code.js";
import { routeHandlers } from "../engine/code.js";
import { FIX_SPECS } from "../fixes/registry.js";
import {
  credentialHeaders,
  runCodeProbes,
  urlFor,
  writes,
  type CodeProbe,
  type Credential,
} from "./code.js";
import { Tree } from "./tree.js";
import type { ProbeResult } from "./types.js";

export type CodeTest = {
  id: string;
  kind: string;
  how: "run" | "read";
  status: "kept" | "broken" | "cant-check";
  cases: number;
  firstFailure?: string;
};

const outcome = (p: PromiseSpec, results: ProbeResult[]): CodeTest => {
  const broken = results.find((r) => (r.legit ? r.held !== true : r.held !== true));
  if (!results.length)
    return { id: p.id, kind: p.kind, how: "run", status: "cant-check", cases: 0 };
  return broken
    ? {
        id: p.id,
        kind: p.kind,
        how: "run",
        status: "broken",
        cases: results.length,
        firstFailure: broken.name,
      }
    : { id: p.id, kind: p.kind, how: "run", status: "kept", cases: results.length };
};

export async function testCodePromises(root: string): Promise<CodeTest[]> {
  const tree = new Tree(root, "this branch");
  try {
    const out: CodeTest[] = [];
    const promises = parsePromises(tree.ctx.profile.promises).promises.filter((p) =>
      CODE_KINDS.has(p.kind),
    );
    const code = tree.ctx.code();
    for (const p of promises) {
      const routes = "routes" in p ? p.routes : [];
      const files = [...new Set(routes.flatMap((r) => filesForRoute(code, r)))];
      const handlers = files.flatMap((f) => {
        const sf = code.files.get(f);
        return sf
          ? routeHandlers(f, sf).filter((h) => !["GET", "HEAD", "OPTIONS"].includes(h.method))
          : [];
      });
      if (p.kind === "server-price" && handlers.length) {
        const pay01 = FIX_SPECS.get("PAY-01");
        const params = pay01 ? await pay01.params([], tree) : null;
        const probe =
          params && typeof params === "object" && !Array.isArray(params)
            ? {
                ...params,
                handlers: handlers.map((h) => ({ file: h.file, method: h.method, kind: "route" })),
              }
            : null;
        out.push(outcome(p, pay01 && probe ? await pay01.probes(tree, probe) : []));
        continue;
      }
      if (p.kind === "admin-only-action" && handlers.length) {
        const probes: CodeProbe[] = [];
        for (const h of handlers) {
          const call = (cred: Credential) => ({
            kind: "route" as const,
            file: h.file,
            method: h.method,
            url: urlFor(h.file),
            headers: { "content-type": "application/json", ...credentialHeaders(cred, "cookie") },
            body: "{}",
            params: {},
          });
          for (const [cred, who] of [
            ["none", "a visitor"],
            ["a", "a customer"],
            ["claims", "a customer who calls themselves an admin"],
          ] as const)
            probes.push({
              name: `${who} could use ${urlFor(h.file).replace("https://app.invalid", "")}`,
              legit: false,
              case: { calls: [call(cred)] },
              judge: (r) => writes(r).length === 0 && (r.calls[0]?.status ?? 500) >= 400,
            });
        }
        out.push(outcome(p, await runCodeProbes(tree, probes)));
        continue;
      }
      // Read, not run: what the promise checker already does for these kinds.
      const r = await checkCodePromise(tree.ctx, p);
      out.push({
        id: p.id,
        kind: p.kind,
        how: "read",
        status: r.status === "kept" ? "kept" : r.status === "broken" ? "broken" : "cant-check",
        cases: "cases" in r ? r.cases : 0,
        ...(r.status === "broken" ? { firstFailure: r.firstFailure } : {}),
      });
    }
    return out;
  } finally {
    await tree.dispose();
  }
}
