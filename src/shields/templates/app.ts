/**
 * Files `himaya shield add` writes into a Next.js app (docs/ARCHITECTURE.md: Stopgap shields): one
 * small matcher with no dependencies that evaluates the active definitions as plain data, the
 * middleware that calls it first, and the guard lines a route handler gets for a `route` shield.
 * The definitions are validated by src/shields/schema.ts before they are written; nothing in them is
 * ever run as code (header and query rules are plain text comparisons).
 */
import type { ShieldDefinition } from "../schema.js";

export const SHIELDS_FILE = "himaya/shields.ts";
export const SHIELDS_JSON = "himaya/shields.json";
export const SHIELD_MARK = "// himaya-shield";

/** The fields the matcher needs, from a validated definition. */
export type ActiveShield = {
  advisory: string;
  package: string;
  fixed: string;
  layer: "middleware" | "route";
  route?: string;
  match: ShieldDefinition["match"];
  response: { status: number };
};

export function activeShield(d: ShieldDefinition): ActiveShield {
  if (d.layer.type === "host") throw new Error("A host-layer definition is never a shield.");
  return {
    advisory: d.advisory,
    package: d.package,
    fixed: d.fixed,
    layer: d.layer.type,
    ...(d.layer.type === "route" ? { route: d.layer.route } : {}),
    match: d.match,
    response: { status: d.response.status },
  };
}

/** himaya/shields.json: the active definitions, as Himaya wrote them. */
export function shieldsJson(active: readonly ActiveShield[]): string {
  return JSON.stringify({ format: 1, active }, null, 2) + "\n";
}

/** himaya/shields.ts: the matcher, with the same definitions inline (no JSON import setting needed). */
export function shieldsSource(active: readonly ActiveShield[]): string {
  return `// Himaya stopgap shields: temporary guards that refuse one known-dangerous request shape
// until the patched version of a library is installed. Written by \`himaya shield add\`; the
// definitions below are data copied from himaya/shields.json. No dependencies.
// A shield is never a replacement for the upgrade: \`npx himaya shield list\` shows when to remove it.

type Rule = { name: string; equals?: string; contains?: string };
type Shield = {
  advisory: string;
  layer: "middleware" | "route";
  route?: string;
  match: {
    methods?: string[];
    path?: string;
    header?: Rule;
    query?: Rule;
    contentType?: string;
  };
  response: { status: number };
};
type Deps = { send: typeof fetch; now: () => number; log: (line: string) => void };

const ACTIVE: Shield[] = ${JSON.stringify(active)};
const MAX_ALERTS_PER_MINUTE = 5; // per running instance of the app

let windowStart = 0;
let sentInWindow = 0;

/** The path's segments, percent-decoded (Next.js routes "/api/%66iles" to "/api/files"). */
function segments(path: string): string[] {
  return path.split("/").filter(Boolean).map((seg) => {
    try {
      return decodeURIComponent(seg);
    } catch {
      return seg;
    }
  });
}

/** "/api/files/*" matches one segment, "/api/**" any rest; no pattern matches every path. */
function fits(want: string[], got: string[]): boolean {
  for (let i = 0; i < want.length; i++) {
    if (want[i] === "**") return true;
    if (i >= got.length || (want[i] !== "*" && want[i] !== got[i])) return false;
  }
  return want.length === got.length;
}

/** Also matches after one leading segment (a locale or base path Next.js strips before routing). */
function pathMatches(pattern: string | undefined, path: string): boolean {
  if (!pattern) return true;
  const want = pattern.split("/").filter(Boolean);
  const got = segments(path);
  return fits(want, got) || (got.length > 0 && fits(want, got.slice(1)));
}

function textMatches(rule: Rule, values: string[]): boolean {
  return values.some((v) =>
    rule.equals !== undefined
      ? v === rule.equals
      : rule.contains !== undefined
        ? v.includes(rule.contains)
        : true,
  );
}

function matches(s: Shield, request: Request, url: URL): boolean {
  const m = s.match;
  if (m.methods && !m.methods.includes(request.method.toUpperCase())) return false;
  if (!pathMatches(m.path, url.pathname)) return false;
  if (m.header) {
    const v = request.headers.get(m.header.name);
    // A header sent twice arrives joined ("a, a"): each value counts on its own, and the whole.
    if (v === null || !textMatches(m.header, [v, ...v.split(",").map((x) => x.trim())])) return false;
  }
  if (m.query && !textMatches(m.query, url.searchParams.getAll(m.query.name))) return false;
  if (m.contentType) {
    const type = (request.headers.get("content-type") ?? "").toLowerCase().split(";")[0]?.trim() ?? "";
    if (type !== m.contentType) return false;
  }
  return true;
}

/** Optional alert to the owner's own webhook, only when HIMAYA_SHIELD_ALERTS=1 (rate-limited). */
async function alert(event: Record<string, string>, d: Deps): Promise<void> {
  const webhook = process.env.HIMAYA_ALERT_WEBHOOK;
  if (process.env.HIMAYA_SHIELD_ALERTS !== "1" || !webhook || !/^https:\\/\\//.test(webhook)) return;
  const now = d.now();
  if (now - windowStart > 60_000) {
    windowStart = now;
    sentInWindow = 0;
  }
  if (sentInWindow >= MAX_ALERTS_PER_MINUTE) return;
  sentInWindow++;
  const text = \`Himaya shield \${event.advisory} blocked a request to \${(event.path ?? "").replace(/[&<>@]/g, "_")}\`;
  try {
    await d.send(webhook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, content: text, allowed_mentions: { parse: [] }, ...event }),
    });
  } catch {
    // An alert that can't be sent never affects the app.
  }
}

/**
 * The app's normal 400 (or the definition's status) for a request a shield refuses, else null.
 * \`scope\` is "middleware", or the route path for a route shield. Never throws: on any error the
 * request continues.
 */
export function shieldResponse(request: Request, scope = "middleware", deps: Partial<Deps> = {}): Response | null {
  const d: Deps = { send: deps.send ?? fetch, now: deps.now ?? Date.now, log: deps.log ?? console.warn };
  try {
    const url = new URL(request.url);
    for (const s of ACTIVE) {
      if (s.layer === "middleware" ? scope !== "middleware" : s.route !== scope) continue;
      if (!matches(s, request, url)) continue;
      const event = {
        event: "shield.block",
        advisory: s.advisory,
        method: request.method,
        path: url.pathname.slice(0, 200),
        time: new Date(d.now()).toISOString(),
      };
      d.log(\`security:shield.block \${JSON.stringify(event)}\`);
      void alert(event, d);
      return new Response(null, { status: s.response.status });
    }
  } catch {
    // A shield never breaks the app.
  }
  return null;
}
`;
}

/** A new middleware.ts: the shields first, then (when tripwires are set) the tripwire, then the app. */
export function shieldMiddlewareSource(withTripwire: boolean): string {
  return withTripwire
    ? `// Himaya: stopgap shields first, then tripwires (observe only). Every other request continues unchanged.
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { shieldResponse } from "./himaya/shields";
import { tripwire } from "./himaya/tripwire";

export function middleware(request: NextRequest, event: NextFetchEvent) {
  const himayaShield = shieldResponse(request); ${SHIELD_MARK}
  if (himayaShield) return himayaShield; ${SHIELD_MARK}
  event.waitUntil(tripwire(request));
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
`
    : `// Himaya: stopgap shields first. Every other request continues unchanged.
import { NextResponse, type NextRequest } from "next/server";
import { shieldResponse } from "./himaya/shields";

export function middleware(request: NextRequest) {
  const himayaShield = shieldResponse(request); ${SHIELD_MARK}
  if (himayaShield) return himayaShield; ${SHIELD_MARK}
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
`;
}

/** The two lines put first in an existing middleware or route handler, marked so removal is exact. */
export function guardLines(
  param: string,
  scope: string | null,
  indent: string,
  importPath: string,
): {
  statements: string;
  importLine: string;
} {
  const call =
    scope === null
      ? `shieldResponse(${param})`
      : `shieldResponse(${param}, ${JSON.stringify(scope)})`;
  return {
    statements: `${indent}const himayaShield = ${call}; ${SHIELD_MARK}\n${indent}if (himayaShield) return himayaShield; ${SHIELD_MARK}\n`,
    importLine: `import { shieldResponse } from "${importPath}"; ${SHIELD_MARK}\n`,
  };
}
