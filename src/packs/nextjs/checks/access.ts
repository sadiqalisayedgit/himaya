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
  isRequestSource,
  requestTaint,
  routeHandlers,
  serverActions,
  supabaseChains,
  taintIn,
  WRITE_METHODS,
  SUPABASE_WRITES,
  type RouteHandler,
  type SupabaseChain,
  edgeFunctionName,
} from "../../../engine/code.js";
import { ownerColumns, pinsOwner } from "../../supabase/sql.js";
import { ACCESS_TEXT, HARD_TEXT, copyFor } from "../../../copy/checks.js";
import {
  anyLogin,
  authHelpers,
  checksAdmin,
  checksLogin,
  fileChecksAdmin,
  fileOf,
  middlewareGuard,
  resolveCall,
} from "../auth.js";

const words = (s: string) => s.replace(/_/g, " ");
const singular = (s: string) => words(s).replace(/ies$/, "y").replace(/s$/, "");

/** The URL path a page, layout or route file serves ("/admin", "/api/orders/[id]"). */
export function routeUrl(path: string): string | null {
  const m =
    /^(?:src\/)?app\/(.*?)\/?(?:page|layout|route)\.(?:tsx|jsx|ts|js|mjs)$/.exec(path) ??
    /^(?:src\/)?pages\/(.*?)(?:\/index)?\.(?:tsx|jsx|ts|js)$/.exec(path);
  if (!m) return null;
  const segs = (m[1] ?? "")
    .split("/")
    .filter((x) => x && !/^\(.*\)$/.test(x) && !x.startsWith("@"));
  return "/" + segs.join("/");
}

/** Functions whose body starts with "use server": server actions written inline in a page or component. */
function inlineActions(path: string, sf: SourceFile): RouteHandler[] {
  const out: RouteHandler[] = [];
  for (const fn of [
    ...sf.getDescendantsOfKind(SyntaxKind.ArrowFunction),
    ...sf.getDescendantsOfKind(SyntaxKind.FunctionExpression),
    ...sf.getDescendantsOfKind(SyntaxKind.FunctionDeclaration),
  ]) {
    const body = fn.getBody();
    const first = body && Node.isBlock(body) ? body.getStatements()[0] : undefined;
    if (first && /^["']use server["'];?$/.test(first.getText().trim()))
      out.push({
        file: path,
        method: `action:inline@${fn.getStartLineNumber()}`,
        fn,
        line: fn.getStartLineNumber(),
      });
  }
  return out;
}

/** Server entry points: route handlers, server actions (files and inline), server pages and layouts. */
export function serverFunctions(code: CodeModel): RouteHandler[] {
  const out: RouteHandler[] = [];
  for (const [path, sf] of code.files) {
    out.push(...routeHandlers(path, sf));
    if (code.directives.get(path)?.has("use server")) out.push(...serverActions(path, sf));
    else out.push(...inlineActions(path, sf));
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

/** A webhook that proves who sent it: the provider SDK, or an HMAC of the request compared in constant time. */
const VERIFIES_SENDER =
  /constructEvent(Async)?\s*\(|validateWebhookSignature\s*\(|\bwebhook\.verify\s*\(|\bWebhook\([^)]*\)\.verify\s*\(|verifySignature|timingSafeEqual/;

/** Names bound to a request header, and to a server secret from the environment. */
function headerAndSecretNames(text: string): { headers: Set<string>; secrets: Set<string> } {
  const headers = new Set<string>();
  const secrets = new Set<string>();
  for (const m of text.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*[^;\n]*?headers\.get\(/g))
    if (m[1]) headers.add(m[1]);
  for (const m of text.matchAll(
    /(?:const|let|var)\s+(\w+)\s*=\s*[^;\n]*?(Deno\.env\.get|process\.env)\b/g,
  ))
    if (m[1]) secrets.add(m[1]);
  return { headers, secrets };
}

/**
 * A hand-written constant-time comparison (`constantTimeEqual(signature, secret)`) of a request
 * header with a server secret. Only the call's own arguments count, not the helper's name alone.
 */
function comparesHeaderToSecret(text: string): boolean {
  const { headers, secrets } = headerAndSecretNames(text);
  const isHeader = (a: string) => headers.has(a) || /headers\.get\(/.test(a);
  const isSecret = (a: string) => secrets.has(a) || /Deno\.env\.get|process\.env/.test(a);
  for (const m of text.matchAll(
    /\b(?:constantTime|timingSafe|secure|safe)\w*(?:Equal|Compare)\s*\(([^;]*?)\)\s*\)?/g,
  )) {
    const args = (m[1] ?? "").split(",").map((a) => a.trim());
    if (args.some(isHeader) && args.some(isSecret)) return true;
  }
  return false;
}

/**
 * An API key sent in a header and checked: the header (not the public `apikey` or the
 * `authorization` token) is compared with a server secret, or looked up in a table, and an `if`
 * on that result refuses with 401 or 403.
 */
function checksKeyHeader(text: string): boolean {
  for (const m of text.matchAll(
    /(?:const|let|var)\s+(\w+)\s*=\s*[^;\n]*?headers\.get\(\s*["'`]([^"'`]+)["'`]\s*\)/g,
  )) {
    const name = m[1] ?? "";
    const header = (m[2] ?? "").toLowerCase();
    if (!/(key|token|secret|signature)/.test(header) || /^(apikey|authorization)$/.test(header))
      continue;
    const { secrets } = headerAndSecretNames(text);
    const vsSecret = new RegExp(
      `\\b${name}\\s*[!=]==?\\s*(${[...secrets].join("|") || "\\0"}|Deno\\.env\\.get|process\\.env)|(${[...secrets].join("|") || "\\0"}|Deno\\.env\\.get\\([^)]*\\)|process\\.env\\.\\w+)\\s*[!=]==?\\s*${name}\\b`,
    );
    if (vsSecret.test(text) && /\b(401|403)\b/.test(text)) return true;
    const lookup = new RegExp(
      `(?:const|let|var)\\s+\\{[^}]*?(?:data\\s*:\\s*)?(\\w+)[^}]*\\}\\s*=\\s*await[^;]*?\\.eq\\(\\s*["'\`][\\w.]+["'\`]\\s*,\\s*${name}\\s*\\)`,
    ).exec(text);
    const found = lookup?.[1];
    if (found && new RegExp(`if\\s*\\(\\s*!\\s*${found}\\s*\\)[^;]*\\b(401|403)\\b`).test(text))
      return true;
  }
  return false;
}
/**
 * A sign-in endpoint proves who is calling with their password or code: a write after that check
 * isn't "without a login check". Only on sign-in, sign-up and password paths.
 */
/** A folder or file named for signing in, as whole words: `auth-login`, `sign-in`, not `author`. */
const SIGN_IN_PATH =
  /(^|\/)([a-z0-9]+-)*(login|log-in|signin|sign-in|signup|sign-up|auth|otp|password)(-[a-z0-9]+)*(\/|\.|$)/i;
const CHECKS_CREDENTIALS =
  /\b(bcrypt|bcryptjs|argon2)\.(compare|compareSync|verify)\s*\(|\bauth\.(signInWithPassword|verifyOtp)\s*\(/;

/**
 * A project password helper whose answer stops the request: `const r = await verifyPassword(…)`
 * then `if (!r…) return/throw`, or `if (!(await verifyPassword(…))) return`. Strength, policy and
 * confirmation helpers don't prove who is calling.
 */
function gatedPasswordCheck(text: string): boolean {
  const helper = "(?:verify|compare|check)Password(?!s|Strength|Policy|Confirm|Match|Rules)\\w*";
  if (
    new RegExp(
      `if\\s*\\(\\s*!\\s*\\(?\\s*(await\\s+)?${helper}\\s*\\([^;{]*\\)\\s*\\{?\\s*(return|throw)\\b`,
    ).test(text)
  )
    return true;
  for (const m of text.matchAll(
    new RegExp(`(?:const|let)\\s+(\\w+)\\s*=\\s*(?:await\\s+)?${helper}\\s*\\(`, "g"),
  )) {
    const v = m[1] ?? "";
    if (
      new RegExp(`if\\s*\\(\\s*!\\s*${v}(\\??\\.\\w+)?\\s*\\)\\s*\\{?\\s*(return|throw)\\b`).test(
        text.slice(m.index),
      )
    )
      return true;
  }
  return false;
}

/** Request headers that only describe the request (who sent it from where), never data. */
const METADATA_HEADER =
  /^(user-agent|x-forwarded-for|x-real-ip|cf-connecting-ip|referer|accept-language)$/i;

/**
 * The handler takes nothing from the caller: a server action with no arguments, or a handler that
 * uses its request only for `.method`; no cookies, and headers only the ones that describe the
 * request (user agent, forwarded address).
 */
function takesNoInput(fn: Node, method: string): boolean {
  const params =
    Node.isFunctionDeclaration(fn) || Node.isArrowFunction(fn) || Node.isFunctionExpression(fn)
      ? fn.getParameters()
      : [];
  const text = fn.getText();
  if (/\bcookies\s*\(/.test(text)) return false;
  if (/headers/i.test(text)) {
    const gets = [...text.matchAll(/\.get\(\s*([^)]*)\)/g)].map((m) => (m[1] ?? "").trim());
    if (gets.some((g) => !/^["'`][^"'`]+["'`]$/.test(g) || !METADATA_HEADER.test(g.slice(1, -1))))
      return false;
  }
  if (method.startsWith("action:")) return params.length === 0;
  return params.every((p) => {
    const uses = [...text.matchAll(new RegExp(`\\b${p.getName()}\\b(\\.\\w+)?`, "g"))].slice(1);
    return uses.every((u) => u[1] === ".method");
  });
}

/** Tables that only record that something happened, where an extra row costs nothing. */
const RECORD_TABLE =
  /(^|_)(logs?|audit\w*|events?|consents?|visits?|page_?views?|analytics|telemetry|tracking)($|_)/i;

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
    const middleware = middlewareGuard(code, helpers);
    const c = copyFor("ACCESS-01");
    const out: Finding[] = [];
    for (const h of serverFunctions(code)) {
      const isWrite =
        WRITE_METHODS.has(h.method) || h.method === "ANY" || h.method.startsWith("action:");
      if (!isWrite) continue;
      const text = h.fn.getText();
      // Payment webhooks are PAY-02's; any webhook that proves its sender isn't a login problem.
      if (VERIFIES_SENDER.test(text) || comparesHeaderToSecret(text)) continue;
      if (SIGN_IN_PATH.test(h.file) && (CHECKS_CREDENTIALS.test(text) || gatedPasswordCheck(text)))
        continue;
      if (checksKeyHeader(text)) continue;
      if (
        /webhook/i.test(h.file) &&
        /stripe|razorpay/i.test(text + (code.files.get(h.file)?.getFullText() ?? ""))
      )
        continue;
      const sf = code.files.get(h.file);
      if (!sf) continue;
      const writes = supabaseChains(h.file, sf).filter(
        (ch) =>
          within(h.fn, ch.node) &&
          ((ch.kind === "table" && ch.ops.some((o) => SUPABASE_WRITES.has(o.name))) ||
            ch.kind === "rpc") &&
          !(ch.target && ctx.profile.publicWriteTables.includes(ch.target)),
      );
      // A non-admin client carrying the caller's own token leaves the decision to row security.
      const first = writes.find(
        (w) => !checksLogin(code, helpers, h.fn, w.line) && !forwardsCallerToken(code, h.fn, w),
      );
      if (!first) continue;
      const op =
        first.kind === "rpc"
          ? "rpc"
          : (first.ops.find((o) => SUPABASE_WRITES.has(o.name))?.name ?? "update");
      const what =
        first.kind === "rpc"
          ? `run ${first.target ?? "a database function"}`
          : `${VERB[op] ?? "change"} ${words(first.target ?? "your data")}`;
      const url = routeUrl(h.file);
      const covered = middleware.login && url !== null && middleware.covers(url);
      // Adds a record the caller can't shape: a server action with no arguments (or a handler that
      // reads no body, form or query), whose only writes are inserts. At worst a visitor fills the
      // table with copies; worth a look, never Fix now.
      const fixedRecord =
        !covered &&
        writes.every(
          (w) =>
            w.kind === "table" &&
            RECORD_TABLE.test(w.target ?? "") &&
            w.ops.every((o) => o.name === "insert" || !SUPABASE_WRITES.has(o.name)),
        ) &&
        takesNoInput(h.fn, h.method);
      out.push(
        makeFinding(ctx, {
          checkId: "ACCESS-01",
          pack: "nextjs",
          tracks: ["TT-02"],
          file: h.file,
          line: first.line,
          anchor: `${h.method}:${first.target ?? "rpc"}`,
          title: c.says(what),
          explanation: c.explain(
            edgeFunctionName(h.file) && h.method === "ANY"
              ? `${h.file} (${HARD_TEXT.edgeFunction(edgeFunctionName(h.file) ?? "")})`
              : `${h.file} (${h.method.replace(/^action:/, "server action ")})`,
          ),
          evidence: first.node.getText().split("\n")[0] ?? "",
          exposure: "public",
          touches:
            first.target && ctx.profile.sensitiveTables.includes(first.target)
              ? ["personal-data"]
              : [],
          ...(covered
            ? {
                severity: "low" as const,
                severityReason:
                  "middleware.ts checks the login for this path, so this is defence in depth",
              }
            : fixedRecord
              ? { severity: "low" as const, severityReason: ACCESS_TEXT.fixedRecord }
              : {}),
          ...(first.target ? { subject: first.target } : {}),
        }),
      );
    }
    return out;
  },
};

// ---------- ACCESS-02 ----------

const ADMIN_PATH = /^(src\/)?(app|pages)\/(.*\/)?\(?admin\)?(\/|\.|$)/i;
/** Supabase edge functions named for admin work (admin-delete-user, delete-user-admin). */
const ADMIN_FUNCTION = /^supabase\/functions\/[^/]*admin[^/]*\/index\.(ts|tsx|js|mjs)$/i;

/** Files under an admin folder (route groups included), and the server-action files admin pages import. */
/**
 * Signing in, signing out and the second-factor step: they must work before anyone is an admin,
 * so they are never admin functions (ACCESS-01 still checks their writes).
 */
const AUTH_FLOW =
  /(^|\/)(login|log-?in|log-?out|sign-?in|sign-?out|sign-?up|auth|verify|two-?step|2fa|mfa|otp|password|reset-password)(\/|\.|$)/i;

export function adminFiles(code: CodeModel, extra: Iterable<string> = []): Set<string> {
  const out = new Set(
    [...code.files.keys()].filter(
      (p) => (ADMIN_PATH.test(p) || ADMIN_FUNCTION.test(p)) && !AUTH_FLOW.test(p),
    ),
  );
  for (const p of extra) out.add(p);
  for (const e of code.imports)
    if (out.has(e.from) && code.directives.get(e.to)?.has("use server") && !AUTH_FLOW.test(e.to))
      out.add(e.to);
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

export type AdminGap = { file: string; line: number; name: string; loggedIn: boolean };

/** Admin pages, handlers and actions with no server-side admin check that refuses. */
/**
 * In a single-page app (Vite) an admin page is always browser code and can never hold a server-side
 * check: its protection is the database rules (DATA checks) and the admin edge functions, which are
 * checked here. `spa` skips the pages themselves.
 */
export function adminGaps(
  code: CodeModel,
  files: Set<string> = adminFiles(code),
  spa = false,
): AdminGap[] {
  const helpers = authHelpers(code);
  const middleware = middlewareGuard(code, helpers);
  const gaps: AdminGap[] = [];
  for (const path of files) {
    const sf = code.files.get(path);
    if (!sf) continue;
    const url = routeUrl(path);
    const middlewareAdmin = middleware.admin && url !== null && middleware.covers(url);
    const isPage =
      (!spa && /\/page\.(tsx|jsx|ts|js)$/.test(path)) ||
      (!spa && /^(src\/)?pages\//.test(path) && !/^(src\/)?pages\/api\//.test(path));
    if (isPage) {
      const guarded =
        middlewareAdmin ||
        fileChecksAdmin(code, helpers, sf) ||
        layoutsAbove(code, path).some((l) => fileChecksAdmin(code, helpers, l));
      if (!guarded)
        gaps.push({ file: path, line: 1, name: "page", loggedIn: checksLogin(code, helpers, sf) });
    }
    const fns: RouteHandler[] = [
      ...routeHandlers(path, sf),
      ...(code.directives.get(path)?.has("use server")
        ? serverActions(path, sf)
        : inlineActions(path, sf)),
    ];
    for (const h of fns)
      if (!middlewareAdmin && !checksAdmin(code, helpers, h.fn))
        gaps.push({
          file: path,
          line: h.line,
          name: h.method,
          loggedIn: checksLogin(code, helpers, h.fn),
        });
  }
  return gaps;
}

export const access02: Check = {
  id: "ACCESS-02",
  run(ctx) {
    const code = ctx.code();
    const c = copyFor("ACCESS-02");
    return adminGaps(code, adminFiles(code), ctx.discovered.vite.present).map((g) =>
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

const SERVICE_ROLE = /SERVICE_ROLE|sb_secret_|SUPABASE_SECRET/i;

/** Whether a chain's client is the admin (service-role) client, which row security doesn't limit. */
/**
 * Whether a Supabase call goes through a client built (in this handler or file) with the caller's
 * own Authorization header and without the admin key: Supabase's recommended edge-function pattern,
 * where row security decides what the caller may do.
 */
export function forwardsCallerToken(code: CodeModel, fn: Node, chain: SupabaseChain): boolean {
  const root = chain.node.getFirstDescendantByKind(SyntaxKind.Identifier);
  if (!root || adminClient(code, root, chain.client)) return false;
  const name = root.getText();
  const decl =
    fn.getDescendantsOfKind(SyntaxKind.VariableDeclaration).find((d) => d.getName() === name) ??
    fn.getSourceFile().getVariableDeclaration(name);
  const init = decl?.getInitializer()?.getText() ?? "";
  return (
    /createClient\s*\(/.test(init) &&
    /Authorization["'`]?\s*:\s*[\w.]+\.headers\.get\(\s*["'`]authorization["'`]\s*\)/i.test(init) &&
    !SERVICE_ROLE.test(init)
  );
}

export function adminClient(
  code: CodeModel,
  client: Node | undefined,
  clientText: string,
): boolean {
  if (/admin|service/i.test(clientText)) return true;
  if (!client) return false;
  // Follow the client to where it comes from: a local variable, a call, or an import.
  const root = client.getFirstDescendantByKind(SyntaxKind.Identifier) ?? client;
  const name = root.getText();
  const fn = client.getFirstAncestor(
    (a) => Node.isFunctionDeclaration(a) || Node.isArrowFunction(a) || Node.isFunctionExpression(a),
  );
  const decl = fn
    ?.getDescendantsOfKind(SyntaxKind.VariableDeclaration)
    .find((d) => d.getName() === name);
  const init = decl?.getInitializer();
  const sources: string[] = [];
  if (init) {
    sources.push(init.getText());
    for (const call of [init, ...init.getDescendants()].filter(Node.isCallExpression)) {
      const key = resolveCall(code, call);
      const file = key?.split("#")[0];
      if (file) sources.push(code.files.get(file)?.getFullText() ?? "");
    }
  }
  const sf = client.getSourceFile();
  for (const imp of sf.getImportDeclarations())
    if (imp.getNamedImports().some((n) => (n.getAliasNode()?.getText() ?? n.getName()) === name)) {
      const target = code.resolve(fileOf(client), imp.getModuleSpecifierValue());
      if (target) sources.push(code.files.get(target)?.getFullText() ?? "");
    }
  return sources.some((t) => SERVICE_ROLE.test(t));
}

export const access03: Check = {
  id: "ACCESS-03",
  async run(ctx) {
    const code = ctx.code();
    const schema = await ctx.schema();
    if (!schema && ctx.discovered.supabase.migrations.length > 0)
      ctx.notes.push({
        kind: "access-03-profile-only",
        message:
          "ACCESS-03 used only the profile's sensitive_tables: the database couldn't be read.",
      });
    const helpers = authHelpers(code);
    const c = copyFor("ACCESS-03");
    const out: Finding[] = [];
    for (const h of serverFunctions(code)) {
      const sf = code.files.get(h.file);
      if (!sf) continue;
      // An admin may open any record: an action that checks the admin first isn't this problem.
      if (checksAdmin(code, helpers, h.fn)) continue;
      const tainted = requestTaint(h);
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
        const column = (o: (typeof filters)[number]) => {
          const col = o.args[0];
          return col && (Node.isStringLiteral(col) || Node.isNoSubstitutionTemplateLiteral(col))
            ? col.getLiteralValue()
            : "";
        };
        const byId = filters.find(
          (o) =>
            (column(o) === "id" || (table?.primaryKey.includes(column(o)) ?? false)) &&
            tainted(o.args[1]),
        );
        if (!byId) continue;
        // An owner filter counts only when its value isn't the requester's own choice.
        if (filters.some((o) => owners.includes(column(o)) && !tainted(o.args[1]))) continue;
        const skipsRls = adminClient(
          code,
          ch.node.getFirstDescendantByKind(SyntaxKind.Identifier),
          ch.client,
        );
        const rlsHolds =
          !skipsRls &&
          !!table?.rls &&
          !!schema &&
          schema.policies.some(
            (p) =>
              p.schema === "public" &&
              p.table === table.name &&
              (p.cmd === "SELECT" || p.cmd === "ALL"),
          ) &&
          schema.policies
            .filter(
              (p) =>
                p.schema === "public" &&
                p.table === table.name &&
                p.permissive &&
                (p.cmd === "SELECT" || p.cmd === "ALL"),
            )
            .every((p) => pinsOwner(p.qual, owners));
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
            exposure: checksLogin(code, helpers, h.fn) ? "authenticated" : "public",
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

/** A same-site check: allows a leading "/" and rejects both "//" and "/\". */
function sameSiteCheck(text: string): boolean {
  // Parsing against the app's own origin and comparing origins settles it outright.
  if (/\.origin\s*[!=]==?\s*[\w.]*origin\b/i.test(text)) return true;
  // A regex like /^\/(?![\/\\])/ or /^\/[^/\\]/ that excludes both after the leading slash.
  if (
    /\^\\\/(?:\(\?!|\[\^)[^)\]]*\/[^)\]]*\\\\|\^\\\/(?:\(\?!|\[\^)[^)\]]*\\\\[^)\]]*\//.test(text)
  )
    return true;
  const leading = /startsWith\(\s*["'`]\/["'`]\s*\)|\^\\\//.test(text);
  const slashSlash = /["'`]\/\/["'`]|\\\/\\\//.test(text);
  const slashBack = /["'`]\/\\\\["'`]|\[\\\/\\\\\]|\[\/\\\\\]/.test(text);
  return leading && slashSlash && slashBack;
}

function sameSiteChecked(code: CodeModel, fn: Node, arg: Node): boolean {
  if (sameSiteCheck(fn.getText())) return true;
  for (const call of [arg, ...arg.getDescendants()].filter(Node.isCallExpression)) {
    const key = resolveCall(code, call);
    if (!key) continue;
    const [file, name] = key.split("#");
    const sf = code.files.get(file ?? "");
    const decl = sf?.getFunction(name ?? "") ?? sf?.getVariableDeclaration(name ?? "");
    if (decl && sameSiteCheck(decl.getText())) return true;
  }
  return false;
}

/** Values the visitor puts in the link: search params, route params, the body, form data. */
const linkValue = (n: Node) =>
  isRequestSource(n) && !/^(headers|cookies|draftMode)$/.test(n.getText());

export const access04: Check = {
  id: "ACCESS-04",
  run(ctx) {
    const code = ctx.code();
    const c = copyFor("ACCESS-04");
    const out: Finding[] = [];
    for (const h of serverFunctions(code)) {
      const tainted = taintIn(h.fn, linkValue);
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
