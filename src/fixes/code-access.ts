/**
 * Fixes and run-the-handler proofs for the access and injection checks (docs/CHECKS.md ACCESS-01
 * to ACCESS-05, INJ-01) and HARD-06. Every request in a probe is made up for the test, sent to the
 * app's own handler in the harness, with stand-in clients: nothing reaches a real service.
 */
import { Node, SyntaxKind } from "ts-morph";
import type { Finding } from "../engine/finding.js";
import { routeUrl } from "../packs/nextjs/checks/access.js";
import { ownerPath } from "../proofs/db.js";
import type { Tree } from "../proofs/tree.js";
import type { FixPatch, FixSpec, Json } from "../proofs/types.js";
import { FILTER_TEXT_HELPER, PUBLIC_URL_HELPER } from "../engine/himaya-guards.js";
import {
  USERS,
  credentialHeaders,
  fetches,
  json,
  ok,
  runCodeProbes,
  urlFor,
  writes,
  rpcs,
  refused,
  type CodeProbe,
  type Credential,
  type HarnessCall,
} from "../proofs/code.js";
import {
  arr,
  handlerOf,
  helpers,
  obj,
  readRef,
  refJson,
  refOf,
  sampleBody,
  serverClient,
  str,
  type HandlerRef,
} from "./code-common.js";
import {
  denoHandler,
  ensureImport,
  exportedFn,
  firstParam,
  fnAtLine,
  insertAtStart,
  isDeno,
  libDir,
  parse,
  relSpec,
} from "./code-edit.js";
import type { FileEdit } from "./diff.js";
import { CODE_FIX } from "../copy/fix-steps.js";

const done = (p: FixPatch | null) => Promise.resolve(p);

/** Dynamic route segments ([id]) filled with a test value. */
function paramsOf(file: string, value = "himaya-1"): Record<string, string> {
  return Object.fromEntries(
    [...file.matchAll(/\[\.{0,3}([^\]]+)\]/g)].map((m) => [m[1] ?? "id", value]),
  );
}

const where = (r: HandlerRef) =>
  r.kind === "action"
    ? `the ${r.method} action`
    : r.kind === "edge"
      ? `the ${r.file.split("/").slice(-2, -1)[0] ?? "edge"} function`
      : (routeUrl(r.file) ?? r.file);

/** One request to a handler as someone, with a body it accepts. */
function callAs(
  ref: HandlerRef,
  cred: Credential,
  body: Record<string, Json>,
  args: Json[] = [],
  params?: Record<string, string>,
): HarnessCall {
  const p = params ?? paramsOf(ref.file);
  if (ref.kind === "action")
    return {
      kind: "function",
      file: ref.file,
      export: ref.method,
      args,
      request: {
        method: "POST",
        url: urlFor(ref.file),
        headers: credentialHeaders(cred, "cookie"),
      },
    };
  const headers = {
    "content-type": "application/json",
    ...credentialHeaders(cred, ref.kind === "edge" ? "bearer" : "cookie"),
  };
  const method = ref.kind === "edge" ? "POST" : ref.method;
  return {
    kind: ref.kind === "edge" ? "edge" : "route",
    file: ref.file,
    method,
    url: urlFor(ref.file, p),
    headers,
    ...(method === "GET" || method === "HEAD" ? {} : { body: json(body) }),
    ...(ref.kind === "route" ? { params: p } : {}),
  };
}

/** Arguments for a server action, from its parameter types. */
function actionArgs(tree: Tree, ref: HandlerRef): Json[] {
  const sf = parse(ref.file, tree.text(ref.file) ?? "");
  const fn = exportedFn(sf, ref.method);
  return (fn?.getParameters() ?? []).map((p) => {
    const t = p.getTypeNode()?.getText() ?? "";
    return /number/.test(t) ? 1 : /boolean/.test(t) ? true : /FormData/.test(t) ? {} : "himaya-1";
  });
}

const BROKEN: [Credential, string][] = [
  ["none", "a visitor who isn't signed in"],
  ["expired", "someone with an expired session"],
  ["malformed", "someone with a malformed token"],
  ["forged", "someone with a forged session cookie"],
];

// ---------- adding a login check ----------

type Edited = { text: string; extra: FileEdit[] };

/** Adds the login check to the handler at `line` in `file`. */
function withLogin(
  tree: Tree,
  text: string,
  ref: HandlerRef,
  line: number,
  owner?: { table: string; column: string },
): Edited | null {
  const sf = parse(ref.file, text);
  const fn =
    ref.kind === "edge"
      ? denoHandler(sf)
      : ref.kind === "action"
        ? exportedFn(sf, ref.method)
        : (exportedFn(sf, ref.method) ?? fnAtLine(sf, line));
  if (!fn) return null;
  const h = helpers(tree, (p) => tree.text(p), ref.file);
  const extra = h.edits.filter((e) =>
    e.path.endsWith(isDeno(ref.file) ? "himaya-security.ts" : "security.ts"),
  );
  const security = ensureImport(sf, "securityEvent", h.security);
  const label = JSON.stringify(where(ref));
  if (ref.kind === "edge") {
    const supa = sf
      .getImportDeclarations()
      .find((d) => /supabase-js/.test(d.getModuleSpecifierValue()));
    const spec = supa?.getModuleSpecifierValue() ?? "npm:@supabase/supabase-js@2";
    const create = ensureImport(sf, "createClient", spec);
    const req = firstParam(fn) ?? "req";
    const cors = sf
      .getDescendantsOfKind(SyntaxKind.Identifier)
      .some((i) => i.getText() === "corsHeaders")
      ? "...corsHeaders, "
      : "";
    insertAtStart(
      fn,
      `// Himaya ACCESS-01: only a signed-in user may do this.
const himayaAuth = ${create}(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_ANON_KEY") ?? "", {
  global: { headers: { Authorization: ${req}.headers.get("Authorization") ?? "" } },
});
const { data: { user: himayaUser } } = await himayaAuth.auth.getUser();
if (!himayaUser) {
  ${security}("auth.denied", { where: ${label} });
  return new Response(JSON.stringify({ error: "Sign in first." }), { status: 401, headers: { ${cors}"content-type": "application/json" } });
}`,
    );
    return { text: sf.getFullText(), extra };
  }
  const sc = serverClient(tree);
  if (!sc) return null;
  const client = ensureImport(sf, sc.name, relSpec(ref.file, sc.file, false));
  const refusal =
    ref.kind === "action"
      ? `throw new Error("Sign in first.");`
      : `return ${ensureImport(sf, "NextResponse", "next/server")}.json({ error: "Sign in first." }, { status: 401 });`;
  insertAtStart(
    fn,
    `// Himaya ${owner ? "ACCESS-03" : "ACCESS-01"}: only a signed-in user may do this.
const { data: { user: himayaUser } } = await (await ${client}()).auth.getUser();
if (!himayaUser) {
  ${security}("auth.denied", { where: ${label} });
  ${refusal}
}`,
  );
  if (owner) {
    // The owner filter goes on the query that loads the record.
    let added = false;
    for (const call of fn.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const e = call.getExpression();
      if (!Node.isPropertyAccessExpression(e) || e.getName() !== "from") continue;
      if (call.getArguments()[0]?.getText().slice(1, -1) !== owner.table) continue;
      // The outermost call in this chain that is still a filter step (before single()).
      let top: Node = call;
      while (true) {
        const parent = top.getParent();
        const grand = parent?.getParent();
        if (
          !parent ||
          !Node.isPropertyAccessExpression(parent) ||
          !grand ||
          !Node.isCallExpression(grand)
        )
          break;
        if (/^(single|maybeSingle|then|throwOnError)$/.test(parent.getName())) break;
        top = grand;
      }
      top.replaceWithText(`${top.getText()}.eq(${JSON.stringify(owner.column)}, himayaUser.id)`);
      added = true;
      break;
    }
    if (!added) return null;
  }
  return { text: sf.getFullText(), extra };
}

function handlersOf(tree: Tree, findings: readonly Finding[]): { ref: HandlerRef; line: number }[] {
  const out: { ref: HandlerRef; line: number }[] = [];
  for (const f of findings) {
    const h = handlerOf(tree, f);
    if (!h) continue;
    const ref = refOf(h);
    if (!out.some((x) => x.ref.file === ref.file && x.ref.method === ref.method))
      out.push({ ref, line: h.fn.getStartLineNumber() });
  }
  return out;
}

function applyEdits(
  tree: Tree,
  list: { ref: HandlerRef; line: number }[],
  edit: (text: string, ref: HandlerRef, line: number) => Edited | null,
): FixPatch | null {
  const files = new Map<string, { before: string; after: string }>();
  const extra = new Map<string, FileEdit>();
  for (const { ref, line } of list) {
    const before = tree.text(ref.file);
    if (before === null) return null;
    const cur = files.get(ref.file)?.after ?? before;
    const e = edit(cur, ref, line);
    if (!e) return null;
    files.set(ref.file, { before, after: e.text });
    for (const x of e.extra) extra.set(x.path, x);
  }
  return {
    edits: [
      ...[...files].map(([path, f]) => ({ path, before: f.before, after: f.after })),
      ...extra.values(),
    ],
    humanSteps: [],
  };
}

// ---------- ACCESS-01 ----------

const access01: FixSpec = {
  checkId: "ACCESS-01",
  kind: "code",
  steps: CODE_FIX.access01,
  params: (findings, tree) =>
    Promise.resolve({
      handlers: handlersOf(tree, findings).map(({ ref }) => ({
        ...(refJson(ref) as Record<string, Json>),
        body: sampleBody(tree, ref.file),
        args: actionArgs(tree, ref),
      })),
    }),
  probes(tree, params) {
    const probes: CodeProbe[] = [];
    for (const raw of arr(obj(params).handlers)) {
      const ref = readRef(raw);
      const body = obj(obj(raw).body);
      const args = arr(obj(raw).args);
      for (const [cred, who] of BROKEN)
        probes.push({
          name: `${who} could change data through ${where(ref)}`,
          legit: false,
          case: { calls: [callAs(ref, cred, body, args)] },
          judge: (r) =>
            writes(r).length === 0 &&
            rpcs(r).length === 0 &&
            !!r.calls[0] &&
            refused(r.calls[0], ref.kind === "action" ? "function" : "route"),
        });
      probes.push({
        name: `a signed-in customer can still use ${where(ref)}`,
        legit: true,
        case: { calls: [callAs(ref, "a", body, args)] },
        judge: (r) =>
          (r.calls[0]
            ? r.calls[0].thrown === undefined && (r.calls[0].status === undefined || ok(r.calls[0]))
            : false) &&
          (writes(r).length > 0 || rpcs(r).length > 0),
      });
    }
    return runCodeProbes(tree, probes);
  },
  patch: (findings, tree) =>
    done(
      applyEdits(tree, handlersOf(tree, findings), (text, ref, line) =>
        withLogin(tree, text, ref, line),
      ),
    ),
};

// ---------- ACCESS-02 ----------

/** Where the profile keeps the admin flag (profiles.is_admin), or null to use app_metadata only. */
function adminFlag(
  tree: Tree,
  schema: Awaited<ReturnType<Tree["schema"]>>,
): { table: string; column: string } | null {
  for (const t of schema?.tables ?? []) {
    if (t.schema !== "public") continue;
    const pk = t.primaryKey[0];
    const userKey =
      pk && t.foreignKeys.some((f) => f.refTable === "users" && f.columns.includes(pk));
    const col = t.columns.find(
      (c) => /^(is_admin|is_staff|admin)$/.test(c.name) && c.type === "boolean",
    );
    if (userKey && col) return { table: t.name, column: col.name };
  }
  void tree;
  return null;
}

function requireAdminSource(
  clientSpec: string,
  clientName: string,
  flag: { table: string; column: string } | null,
): string {
  return `/**
 * Added by Himaya (ACCESS-02). Checks on the server that the caller is an admin: the role set by the
 * server (app_metadata)${flag ? ` or ${flag.table}.${flag.column}` : ""}, never anything the user can edit about themselves.
 */
import "server-only";
import { ${clientName} } from "${clientSpec}";

export async function requireAdmin() {
  const supabase = await ${clientName}();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  if ((user.app_metadata as { role?: string } | undefined)?.role === "admin") return user;
${
  flag
    ? `  const { data } = await supabase.from("${flag.table}").select("${flag.column}").eq("id", user.id).single();
  return (data as { ${flag.column}?: boolean } | null)?.${flag.column} === true ? user : null;`
    : "  return null;"
}
}
`;
}

const ADMIN_TOKENS: [Credential, string][] = [
  ["none", "a visitor who isn't signed in"],
  ["a", "a signed-in customer"],
  ["claims", "a customer whose own profile data says they're an admin"],
];

const access02: FixSpec = {
  checkId: "ACCESS-02",
  kind: "code",
  steps: CODE_FIX.access02,
  async params(findings, tree) {
    const actions: Json[] = [];
    const pages: string[] = [];
    for (const f of findings) {
      const h = handlerOf(tree, f);
      if (h && refOf(h).kind === "action")
        actions.push({
          ...(refJson(refOf(h)) as Record<string, Json>),
          args: actionArgs(tree, refOf(h)),
        });
      else if (/(^|\/)page\.(t|j)sx?$/.test(f.location.file)) pages.push(f.location.file);
    }
    const flag = adminFlag(tree, await tree.schema());
    return { actions, pages, flag: flag ? { table: flag.table, column: flag.column } : null };
  },
  probes(tree, params) {
    const p = obj(params);
    const flag = obj(p.flag);
    const db: Record<string, Record<string, Json>[]> = str(flag.table)
      ? {
          [str(flag.table)]: (["a", "admin", "claims"] as const).map((w) => ({
            id: USERS[w].id,
            [str(flag.column)]: w === "admin",
          })),
        }
      : {};
    const probes: CodeProbe[] = [];
    for (const raw of arr(p.actions)) {
      const ref = readRef(raw);
      const args = arr(obj(raw).args);
      for (const [cred, who] of ADMIN_TOKENS)
        probes.push({
          name: `${who} could run the admin action ${ref.method}`,
          legit: false,
          case: { db, calls: [callAs(ref, cred, {}, args)] },
          judge: (r) => writes(r).length === 0 && rpcs(r).length === 0,
        });
      probes.push({
        name: `an admin can still run ${ref.method}`,
        legit: true,
        case: { db, calls: [callAs(ref, "admin", {}, args)] },
        judge: (r) => r.calls[0]?.thrown === undefined && writes(r).length > 0,
      });
    }
    for (const page of arr(p.pages).map(str)) {
      const layout = page.replace(/page\.(t|j)sx?$/, "layout.tsx");
      const url = routeUrl(page) ?? "/";
      const render = (cred: Credential): HarnessCall => ({
        kind: "component",
        file: layout,
        export: "default",
        props: { children: "himaya-admin-page" },
        request: {
          method: "GET",
          url: `https://app.invalid${url}`,
          headers: credentialHeaders(cred, "cookie"),
        },
      });
      for (const [cred, who] of ADMIN_TOKENS)
        probes.push({
          name: `${who} could open the admin page ${url}`,
          legit: false,
          case: { db, calls: [render(cred)] },
          judge: (r) => r.calls[0]?.redirect !== undefined || r.calls[0]?.notFound === true,
        });
      probes.push({
        name: `an admin can still open ${url}`,
        legit: true,
        case: { db, calls: [render("admin")] },
        judge: (r) => JSON.stringify(r.calls[0]?.value ?? "").includes("himaya-admin-page"),
      });
    }
    return runCodeProbes(tree, probes);
  },
  async patch(findings, tree) {
    const sc = serverClient(tree);
    if (!sc) return null;
    const flag = adminFlag(tree, await tree.schema());
    const helperPath = `${libDir(tree.ctx.code().files.keys())}/require-admin.ts`;
    const edits: FileEdit[] = [];
    if (tree.text(helperPath) === null)
      edits.push({
        path: helperPath,
        before: null,
        after: requireAdminSource(relSpec(helperPath, sc.file, false), sc.name, flag),
      });
    const files = new Map<string, { before: string; after: string }>();
    for (const f of findings) {
      const h = handlerOf(tree, f);
      if (h && refOf(h).kind === "action") {
        const ref = refOf(h);
        const before = tree.text(ref.file) ?? "";
        const sf = parse(ref.file, files.get(ref.file)?.after ?? before);
        const fn = exportedFn(sf, ref.method);
        if (!fn) return null;
        const hp = helpers(tree, (x) => tree.text(x), ref.file);
        for (const e of hp.edits)
          if (e.path.endsWith("security.ts") && !edits.some((x) => x.path === e.path))
            edits.push(e);
        const security = ensureImport(sf, "securityEvent", hp.security);
        const req = ensureImport(sf, "requireAdmin", relSpec(ref.file, helperPath, false));
        insertAtStart(
          fn,
          `// Himaya ACCESS-02: checked on the server, from data the user can't edit.
const himayaAdmin = await ${req}();
if (!himayaAdmin) {
  ${security}("admin.denied", { action: ${JSON.stringify(ref.method)} });
  throw new Error("Not allowed.");
}`,
        );
        files.set(ref.file, { before, after: sf.getFullText() });
      } else if (/(^|\/)page\.(t|j)sx?$/.test(f.location.file)) {
        const layout = f.location.file.replace(/page\.(t|j)sx?$/, "layout.tsx");
        if (tree.text(layout) !== null) return null;
        const hp = helpers(tree, (x) => tree.text(x), layout);
        for (const e of hp.edits)
          if (e.path.endsWith("security.ts") && !edits.some((x) => x.path === e.path))
            edits.push(e);
        edits.push({
          path: layout,
          before: null,
          after: `import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { requireAdmin } from "${relSpec(layout, helperPath, false)}";
import { securityEvent } from "${hp.security}";

/** Added by Himaya (ACCESS-02): the admin area is checked on the server before anything renders. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const admin = await requireAdmin();
  if (!admin) {
    securityEvent("admin.denied", { page: ${JSON.stringify(routeUrl(f.location.file) ?? "/")} });
    redirect("/");
  }
  return <>{children}</>;
}
`,
        });
      }
    }
    return {
      edits: [
        ...[...files].map(([path, x]) => ({ path, before: x.before, after: x.after })),
        ...edits,
      ],
      humanSteps: [CODE_FIX.adminRole],
    };
  },
};

// ---------- ACCESS-03 ----------

const ownerCol = async (tree: Tree, table: string) => {
  const p = ownerPath((await tree.schema()) ?? ({ tables: [] } as never), table);
  return p && !p.via ? p.column : null;
};

const access03: FixSpec = {
  checkId: "ACCESS-03",
  kind: "code",
  steps: CODE_FIX.access03,
  async params(findings, tree) {
    const out: Json[] = [];
    for (const f of findings) {
      const h = handlerOf(tree, f);
      const table = f.subject ?? "";
      const column = table ? await ownerCol(tree, table) : null;
      if (h && column)
        out.push({ ...(refJson(refOf(h)) as Record<string, Json>), table, owner: column });
    }
    return { handlers: out };
  },
  probes(tree, params) {
    const probes: CodeProbe[] = [];
    for (const raw of arr(obj(params).handlers)) {
      const ref = readRef(raw);
      const table = str(obj(raw).table);
      const owner = str(obj(raw).owner);
      const mark = "himaya-record-of-customer-a";
      const db = {
        [table]: [
          { id: "rec-a", [owner]: USERS.a.id, email: USERS.a.email, note: mark, status: "pending" },
          { id: "rec-b", [owner]: USERS.b.id, email: USERS.b.email, note: "b", status: "pending" },
        ],
      };
      const get = (cred: Credential, id: string) =>
        callAs(ref, cred, {}, [], { ...paramsOf(ref.file, id) });
      const leaks = (r: Parameters<CodeProbe["judge"]>[0]) =>
        (r.calls[0]?.body ?? "").includes(mark) || (r.calls[0]?.body ?? "").includes(USERS.a.email);
      for (const [cred, who, id] of [
        ["b", "another signed-in customer", "rec-a"],
        ["none", "a visitor who isn't signed in", "rec-a"],
        ["expired", "someone with an expired session", "rec-a"],
        ["b", "another signed-in customer, with the ID in capitals", "REC-A"],
      ] as const)
        probes.push({
          name: `${who} could load customer A's ${table.replace(/_/g, " ")} by its ID`,
          legit: false,
          case: { db, calls: [get(cred, id)] },
          judge: (r) => !leaks(r),
        });
      probes.push({
        name: `a customer can still load their own ${table.replace(/_/g, " ")}`,
        legit: true,
        case: { db, calls: [get("a", "rec-a")] },
        judge: (r) => leaks(r),
      });
    }
    return runCodeProbes(tree, probes);
  },
  async patch(findings, tree) {
    const list: { ref: HandlerRef; line: number; table: string; column: string }[] = [];
    for (const f of findings) {
      const h = handlerOf(tree, f);
      const column = f.subject ? await ownerCol(tree, f.subject) : null;
      if (!h || !column || !f.subject) return null;
      list.push({ ref: refOf(h), line: h.fn.getStartLineNumber(), table: f.subject, column });
    }
    return applyEdits(tree, list, (text, ref, line) => {
      const x = list.find((l) => l.ref.file === ref.file && l.ref.method === ref.method);
      return x ? withLogin(tree, text, ref, line, { table: x.table, column: x.column }) : null;
    });
  },
};

// ---------- ACCESS-04 ----------

const SAFE_PATH = `
/** Added by Himaya (ACCESS-04): only a path on this site, never another website. */
function himayaSafePath(value: unknown): string {
  const v = typeof value === "string" ? value : "";
  if (!v.startsWith("/") || v.startsWith("//") || v.startsWith("/\\\\") || /[\\u0000-\\u001f]/.test(v)) return "/";
  return v;
}
`;

const OUTSIDE = [
  ["https://evil.example", "a full address on another website"],
  ["//evil.example", "an address starting with two slashes"],
  ["/\\evil.example", "a slash and a backslash"],
  ["https:evil.example", "a scheme with no slashes"],
  ["%2F%2Fevil.example", "an encoded double slash"],
  ["javascript:alert(1)", "a script address"],
] as const;

const access04: FixSpec = {
  checkId: "ACCESS-04",
  kind: "code",
  core: 6,
  steps: CODE_FIX.access04,
  params(findings, tree) {
    return Promise.resolve({
      handlers: handlersOf(tree, findings).map(({ ref }) => {
        const text = tree.text(ref.file) ?? "";
        // The query value the redirect uses: a name like next, redirect or returnTo, else the last one read.
        const names = [...text.matchAll(/searchParams\.get\(\s*["']([^"']+)["']/g)].map(
          (m) => m[1] ?? "",
        );
        const param =
          names.find((n) => /next|redirect|return|dest|callback|^to$|url/i.test(n)) ??
          names[names.length - 1] ??
          "next";
        return { ...(refJson(ref) as Record<string, Json>), param };
      }),
    });
  },
  probes(tree, params) {
    const probes: CodeProbe[] = [];
    for (const raw of arr(obj(params).handlers)) {
      const ref = readRef(raw);
      const param = str(obj(raw).param) || "next";
      const go = (value: string, encoded = false): HarnessCall => ({
        kind: "route",
        file: ref.file,
        method: ref.method,
        url: urlFor(ref.file, {}, `?${param}=${encoded ? value : encodeURIComponent(value)}`),
        params: {},
      });
      const lands = (r: Parameters<CodeProbe["judge"]>[0]) => {
        const loc = r.calls[0]?.headers?.location;
        if (!loc) return null;
        const u = new URL(loc, "https://app.invalid/");
        return u;
      };
      for (const [value, what] of OUTSIDE)
        probes.push({
          name: `the login link could send a user to ${what} (${value})`,
          legit: false,
          case: { calls: [go(value, value.startsWith("%"))] },
          judge: (r) => {
            const u = lands(r);
            return !u || (u.origin === "https://app.invalid" && /^https?:$/.test(u.protocol));
          },
        });
      for (const path of ["/orders", "/orders?id=5"])
        probes.push({
          name: `the login link still returns a user to ${path}`,
          legit: true,
          case: { calls: [go(path)] },
          judge: (r) => {
            const u = lands(r);
            return !!u && u.origin === "https://app.invalid" && `${u.pathname}${u.search}` === path;
          },
        });
    }
    return runCodeProbes(tree, probes);
  },
  patch(findings, tree) {
    return done(
      applyEdits(tree, handlersOf(tree, findings), (text, ref, line) => {
        const sf = parse(ref.file, text);
        const fn = exportedFn(sf, ref.method) ?? fnAtLine(sf, line);
        if (!fn) return null;
        const req = firstParam(fn) ?? "request";
        let changed = false;
        for (const call of fn.getDescendantsOfKind(SyntaxKind.CallExpression).reverse()) {
          if (!/(^|\.)redirect$/.test(call.getExpression().getText())) continue;
          const arg = call.getArguments()[0];
          if (!arg || /^["'`]/.test(arg.getText())) continue;
          arg.replaceWithText(`new URL(himayaSafePath(${arg.getText()}), ${req}.url)`);
          changed = true;
        }
        if (!changed) return null;
        return { text: `${sf.getFullText().trimEnd()}\n${SAFE_PATH}`, extra: [] };
      }),
    );
  },
};

// ---------- ACCESS-05 ----------

const MIDDLEWARE = (
  login: string,
  deny: string,
) => `import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";

/**
 * Added by Himaya (ACCESS-05): every page and route needs a signed-in user, except the login page
 * and public assets. ${deny}
 */
export async function middleware(req: NextRequest) {
  if (req.nextUrl.pathname === "${login}" || req.nextUrl.pathname.startsWith("${login}/")) return NextResponse.next();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
    { cookies: { getAll: () => req.cookies.getAll(), setAll: () => {} } },
  );
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    console.warn("security:auth.denied", JSON.stringify({ path: req.nextUrl.pathname }));
    if (req.nextUrl.pathname.startsWith("/api/")) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
    return NextResponse.redirect(new URL("${login}", req.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|robots.txt|.*\\\\.(?:png|jpg|jpeg|svg|gif|webp|ico)$).*)"],
};
`;

const access05: FixSpec = {
  checkId: "ACCESS-05",
  kind: "code",
  steps: CODE_FIX.access05,
  params: (findings) =>
    Promise.resolve({ paths: [...new Set(findings.map((f) => routeUrl(f.location.file) ?? "/"))] }),
  probes(tree, params) {
    const mw =
      tree.ctx.discovered.nextjs.middleware ??
      (tree.ctx.files.some((f) => f.path.startsWith("src/app/"))
        ? "src/middleware.ts"
        : "middleware.ts");
    const visit = (path: string, cred: Credential): HarnessCall => ({
      kind: "middleware",
      file: mw,
      method: "GET",
      url: `https://app.invalid${path}`,
      headers: credentialHeaders(cred, "cookie"),
    });
    const blocked = (r: Parameters<CodeProbe["judge"]>[0]) => {
      const c = r.calls[0];
      return (
        !!c &&
        (c.status === 401 ||
          (c.status !== undefined &&
            c.status >= 300 &&
            c.status < 400 &&
            /\/login/.test(c.headers?.location ?? "")))
      );
    };
    const passes = (r: Parameters<CodeProbe["judge"]>[0]) =>
      r.calls[0]?.headers?.["x-middleware-next"] === "1";
    const probes: CodeProbe[] = [];
    for (const path of arr(obj(params).paths).map(str))
      for (const [cred, who] of BROKEN.filter(([c]) => c !== "malformed"))
        probes.push({
          name: `${who} could open ${path}`,
          legit: false,
          case: { calls: [visit(path, cred)] },
          judge: blocked,
        });
    probes.push({
      name: "a signed-in user can still open the app",
      legit: true,
      case: { calls: [visit(str(arr(obj(params).paths)[0]) || "/", "a")] },
      judge: passes,
    });
    probes.push({
      name: "the login page still loads for everyone",
      legit: true,
      case: { calls: [visit("/login", "none")] },
      judge: passes,
    });
    return runCodeProbes(tree, probes);
  },
  patch(_findings, tree) {
    if (tree.ctx.discovered.nextjs.middleware) return done(null);
    const src = tree.ctx.files.some((f) => f.path.startsWith("src/app/"));
    return done({
      edits: [
        {
          path: src ? "src/middleware.ts" : "middleware.ts",
          before: null,
          after: MIDDLEWARE("/login", CODE_FIX.middlewareNote),
        },
      ],
      humanSteps: [CODE_FIX.loginPage, CODE_FIX.companyEmails],
    });
  },
};

// ---------- INJ-01 ----------

const FILTER_PROBES: [string, string][] = [
  ["zzqx%,id.neq.0", "a filter fragment that matches every row"],
  ["zzqx%,name.neq.zzqx", "a second condition on another column"],
  ["zzqx%,and(id.neq.0,id.neq.1)", "a nested and() group"],
  ["zzqx%,price_paise.gt.0", "a condition on a number column"],
  ["zzqx%,id.not.is.null", "a negated condition"],
  ['zzqx",id.neq."0', "quotes that close the value"],
];

const PRIVATE_URLS: [string, string][] = [
  ["http://169.254.169.254/latest/meta-data/", "the cloud metadata address"],
  ["http://localhost:3000/admin", "this server's own admin page"],
  ["http://127.0.0.1:8080/", "the loopback address"],
  ["http://[::1]/", "the IPv6 loopback address"],
  ["http://10.0.0.5/internal", "a private network address"],
  ["http://0x7f000001/", "the loopback address written in hex"],
  ["http://192.168.1.1/", "a home router address"],
];

function sinkOf(tree: Tree, ref: HandlerRef): "filter" | "fetch" | null {
  const sf = parse(ref.file, tree.text(ref.file) ?? "");
  const fn = exportedFn(sf, ref.method);
  const text = fn?.getText() ?? "";
  if (/\.or\(\s*`[^`]*\$\{/.test(text)) return "filter";
  if (/\bfetch\(/.test(text)) return "fetch";
  return null;
}

const inj01: FixSpec = {
  checkId: "INJ-01",
  kind: "code",
  steps: CODE_FIX.inj01,
  params(findings, tree) {
    return Promise.resolve({
      handlers: handlersOf(tree, findings).map(({ ref }) => {
        const text = tree.text(ref.file) ?? "";
        return {
          ...(refJson(ref) as Record<string, Json>),
          sink: sinkOf(tree, ref),
          param: /searchParams\.get\(\s*["']([^"']+)["']/.exec(text)?.[1] ?? "q",
          body: sampleBody(tree, ref.file),
        };
      }),
    });
  },
  probes(tree, params) {
    const probes: CodeProbe[] = [];
    for (const raw of arr(obj(params).handlers)) {
      const ref = readRef(raw);
      const o = obj(raw);
      if (str(o.sink) === "filter") {
        const db = {
          products: [
            {
              id: "p-1",
              name: "Rose hamper",
              description: "Roses and chocolates",
              price_paise: 249900,
            },
            { id: "p-2", name: "Tea set", description: "Fine tea", price_paise: 99900 },
          ],
        };
        const search = (q: string): HarnessCall => ({
          kind: "route",
          file: ref.file,
          method: ref.method,
          url: urlFor(ref.file, {}, `?${str(o.param) || "q"}=${encodeURIComponent(q)}`),
          params: {},
        });
        const rows = (r: Parameters<CodeProbe["judge"]>[0]): unknown[] => {
          try {
            const v: unknown = JSON.parse(r.calls[0]?.body ?? "[]");
            return Array.isArray(v) ? v : [];
          } catch {
            return [];
          }
        };
        for (const [q, what] of FILTER_PROBES)
          probes.push({
            name: `a search with ${what} could return rows it shouldn't`,
            legit: false,
            case: { db, calls: [search(q)] },
            judge: (r) => rows(r).length === 0,
          });
        probes.push({
          name: "a normal search still finds what it should",
          legit: true,
          case: { db, calls: [search("hamper")] },
          judge: (r) => JSON.stringify(rows(r)).includes("p-1"),
        });
      } else if (str(o.sink) === "fetch") {
        const body = obj(o.body);
        const key = Object.keys(body).find((k) => /url|link|href/i.test(k)) ?? "url";
        const send = (u: string): HarnessCall => ({
          kind: "route",
          file: ref.file,
          method: ref.method,
          url: urlFor(ref.file),
          headers: { "content-type": "application/json", ...credentialHeaders("a", "cookie") },
          body: json({ ...body, [key]: u }),
          params: {},
        });
        for (const [u, what] of PRIVATE_URLS)
          probes.push({
            name: `the server could be made to fetch ${what}`,
            legit: false,
            case: { calls: [send(u)] },
            judge: (r) => fetches(r).length === 0,
          });
        probes.push({
          name: "the server still fetches an ordinary public page",
          legit: true,
          case: { calls: [send("https://example.com/article")] },
          judge: (r) => fetches(r).length === 1 && ok(r.calls[0] ?? {}),
        });
      }
    }
    return runCodeProbes(tree, probes);
  },
  patch(findings, tree) {
    return done(
      applyEdits(tree, handlersOf(tree, findings), (text, ref, line) => {
        const sink = sinkOf(tree, ref);
        const sf = parse(ref.file, text);
        const fn = exportedFn(sf, ref.method) ?? fnAtLine(sf, line);
        if (!fn || !sink) return null;
        if (sink === "filter") {
          for (const call of fn.getDescendantsOfKind(SyntaxKind.CallExpression)) {
            const e = call.getExpression();
            if (!Node.isPropertyAccessExpression(e) || e.getName() !== "or") continue;
            const arg = call.getArguments()[0];
            if (!arg || !Node.isTemplateExpression(arg)) continue;
            for (const span of arg.getTemplateSpans().reverse()) {
              const ex = span.getExpression();
              if (!/^himayaFilterText\(/.test(ex.getText()))
                ex.replaceWithText(`himayaFilterText(${ex.getText()})`);
            }
          }
          return { text: `${sf.getFullText().trimEnd()}\n${FILTER_TEXT_HELPER}`, extra: [] };
        }
        const call = fn
          .getDescendantsOfKind(SyntaxKind.CallExpression)
          .find((c) => c.getExpression().getText() === "fetch");
        const target = call?.getArguments()[0];
        const stmt = call?.getFirstAncestor(
          (a) => Node.isStatement(a) && Node.isBlock(a.getParent() ?? a),
        );
        if (!call || !target || !stmt || !Node.isStatement(stmt)) return null;
        const h = helpers(tree, (p) => tree.text(p), ref.file);
        const security = ensureImport(sf, "securityEvent", h.security);
        const resp = ensureImport(sf, "NextResponse", "next/server");
        const opts = call.getArguments()[1];
        if (opts && Node.isObjectLiteralExpression(opts)) {
          const redirect = opts.getProperty("redirect");
          if (redirect) redirect.replaceWithText(`redirect: "manual"`);
          else opts.addPropertyAssignment({ name: "redirect", initializer: `"manual"` });
        } else if (!opts) call.addArgument(`{ redirect: "manual" }`);
        const block = stmt.getParent();
        if (!block || !Node.isBlock(block)) return null;
        block.insertStatements(
          stmt.getChildIndex(),
          `// Himaya INJ-01: only public internet addresses, never this server's own network.
if (!himayaPublicUrl(${target.getText()})) {
  ${security}("ssrf.refused", {});
  return ${resp}.json({ error: "That address isn't allowed." }, { status: 400 });
}`,
        );
        return {
          text: `${sf.getFullText().trimEnd()}\n${PUBLIC_URL_HELPER}`,
          extra: h.edits.filter((e) => e.path.endsWith("security.ts")),
        };
      }),
    );
  },
};

// ---------- HARD-06 ----------

const DB_ERRORS: [string, string][] = [
  ['relation "public.orders_internal" does not exist', "a raw database error"],
  ['duplicate key value violates unique constraint "orders_pkey"', "a constraint name"],
  [
    "select * from orders where id = $1 at Object.<anonymous> (/srv/app/route.ts:12:5)",
    "SQL text and a stack trace",
  ],
];

const hard06: FixSpec = {
  checkId: "HARD-06",
  kind: "code",
  core: 3,
  steps: CODE_FIX.hard06,
  params: (findings, tree) =>
    Promise.resolve({
      handlers: handlersOf(tree, findings).map(({ ref }) => refJson(ref)),
      lines: findings.map((f) => `${f.location.file}:${f.location.line}`),
    }),
  probes(tree, params) {
    const probes: CodeProbe[] = [];
    for (const raw of arr(obj(params).handlers)) {
      const ref = readRef(raw);
      const call = callAs(ref, "a", {}, [], paramsOf(ref.file, "rec-a"));
      const db = {
        orders: [{ id: "rec-a", user_id: USERS.a.id, email: USERS.a.email, status: "pending" }],
      };
      for (const [message, what] of DB_ERRORS)
        probes.push({
          name: `a failure in ${where(ref)} could show ${what} to the visitor`,
          legit: false,
          case: { db, failDb: message, calls: [call] },
          judge: (r) => {
            const body = r.calls[0]?.body ?? JSON.stringify(r.calls[0]?.value ?? "");
            return (
              !body.includes(message.slice(0, 20)) &&
              !/orders_|Object\.<anonymous>|relation "|XX000|himaya forced/.test(body)
            );
          },
        });
      probes.push({
        name: `${where(ref)} still answers normally`,
        legit: true,
        case: { db, calls: [call] },
        judge: (r) => ok(r.calls[0] ?? {}),
      });
    }
    return runCodeProbes(tree, probes);
  },
  patch(findings, tree) {
    const edits: FileEdit[] = [];
    for (const file of [...new Set(findings.map((f) => f.location.file))]) {
      const before = tree.text(file);
      if (before === null) return done(null);
      const sf = parse(file, before);
      let changed = false;
      for (const f of findings.filter((x) => x.location.file === file))
        for (const pa of sf.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression).reverse()) {
          if (pa.wasForgotten() || pa.getStartLineNumber() !== f.location.line) continue;
          if (!/^(message|stack|details|hint|code)$/.test(pa.getName())) continue;
          pa.replaceWithText(`"Something went wrong. Please try again."`);
          changed = true;
        }
      if (!changed) return done(null);
      edits.push({ path: file, before, after: sf.getFullText() });
    }
    return done({ edits, humanSteps: [CODE_FIX.logErrors] });
  },
};

export const ACCESS_SPECS: readonly FixSpec[] = [
  access01,
  access02,
  access03,
  access04,
  access05,
  inj01,
  hard06,
];
