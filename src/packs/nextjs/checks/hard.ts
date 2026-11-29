/**
 * HARD-01 to HARD-07 (docs/CHECKS.md: Hardening) for Next.js apps: missing security headers, no
 * rate limit on logins, codes, checkout and public forms, server input used unchecked, public
 * production source maps, secrets or personal data in logs, raw errors shown to visitors, and
 * security events that leave no record. Static: nothing here runs code.
 */
import { Node, SyntaxKind, type CallExpression } from "ts-morph";
import type { Check } from "../../../engine/packs.js";
import type { Finding } from "../../../engine/finding.js";
import type { CodeModel } from "../../../engine/project.js";
import { makeFinding } from "../../../engine/make-finding.js";
import {
  requestTaint,
  supabaseChains,
  WRITE_METHODS,
  type RouteHandler,
  edgeFunctionName,
} from "../../../engine/code.js";
import { stripComments } from "../../../engine/code.js";
import { secretKind } from "../../../engine/secrets-names.js";
import { copyFor, HARD_TEXT } from "../../../copy/checks.js";
import { authHelpers, checksLogin, middlewareGuard, resolveCall } from "../auth.js";
import { adminFiles, routeUrl, serverFunctions } from "./access.js";
import { paymentFlows, webhookHandlers } from "../../payments/checks.js";

const fileOfNode = (n: Node) => n.getSourceFile().getFilePath().replace(/^\//, "");
const within = (outer: Node, inner: Node) =>
  inner.getPos() >= outer.getPos() && inner.getEnd() <= outer.getEnd();
const takesBody = (h: RouteHandler) =>
  WRITE_METHODS.has(h.method) || h.method === "ANY" || h.method.startsWith("action:");
const keyOf = (h: RouteHandler) => `${h.file}#${h.method}`;
const where = (h: RouteHandler) => {
  const edge = edgeFunctionName(h.file);
  return edge && h.method === "ANY"
    ? HARD_TEXT.rateWhere(HARD_TEXT.edgeFunction(edge), h.file)
    : HARD_TEXT.rateWhere(
        h.method.startsWith("action:") ? HARD_TEXT.serverAction(h.method.slice(7)) : h.method,
        h.file,
      );
};

export { stripComments };

/** A project function `call` resolves to, with its body. */
function calleeOf(code: CodeModel, call: CallExpression): Node | null {
  const key = resolveCall(code, call);
  if (!key) return null;
  const [file = "", name = ""] = key.split("#");
  const sf = code.files.get(file);
  return sf?.getFunction(name) ?? sf?.getVariableDeclaration(name)?.getInitializer() ?? null;
}

// ---------- HARD-01 and HARD-04: next.config, middleware and host config ----------

const HEADERS: { name: string; present: RegExp }[] = [
  {
    name: "Content-Security-Policy (frame-ancestors)",
    present:
      /Content-Security-Policy(?!-Report-Only)[\s\S]{0,400}frame-ancestors|frame-ancestors[\s\S]{0,400}Content-Security-Policy(?!-Report-Only)/i,
  },
  { name: "X-Content-Type-Options", present: /X-Content-Type-Options/i },
  { name: "Referrer-Policy", present: /Referrer-Policy/i },
  { name: "Strict-Transport-Security", present: /Strict-Transport-Security/i },
  { name: "Permissions-Policy", present: /Permissions-Policy/i },
];
const HOST_CONFIG =
  /(^|\/)(vercel\.json|netlify\.toml|_headers|firebase\.json|staticwebapp\.config\.json)$/;

export const hard01: Check = {
  id: "HARD-01",
  run(ctx) {
    const d = ctx.discovered.nextjs;
    const hostConfigs = ctx.files.filter((f) => HOST_CONFIG.test(f.path)).map((f) => f.path);
    // A Vite app's headers come from its host; with no host config here, Himaya can't see them
    // (Lovable's own hosting, for example) and says so instead of guessing.
    if (ctx.discovered.vite.present && hostConfigs.length === 0) {
      ctx.notes.push({ kind: "headers-unknown", message: HARD_TEXT.hostHeadersUnknown });
      return [];
    }
    const sources = [
      d.configFile,
      d.middleware,
      // A content policy set in the page itself.
      ...(ctx.discovered.vite.present ? ["index.html"] : []),
      ...hostConfigs,
    ]
      .filter((p): p is string => !!p)
      .map((p) => stripComments(ctx.text(p) ?? ""))
      .join("\n");
    const missing = HEADERS.filter((h) => !h.present.test(sources)).map((h) => h.name);
    if (!missing.length) return [];
    const c = copyFor("HARD-01");
    const file = d.configFile ?? hostConfigs[0] ?? "package.json";
    return [
      makeFinding(ctx, {
        checkId: "HARD-01",
        pack: "nextjs",
        tracks: ["TT-02"],
        file,
        line: 1,
        anchor: "headers",
        title: c.says(""),
        explanation: c.explain(HARD_TEXT.missingHeaders(missing)),
        evidence: missing.join(", "),
        exposure: "public",
        touches: [],
      }),
    ];
  },
};

export const hard04: Check = {
  id: "HARD-04",
  run(ctx) {
    const file = ctx.discovered.nextjs.configFile;
    const raw = file ? ctx.text(file) : null;
    if (!file || !raw) return [];
    const text = stripComments(raw);
    const m = /productionBrowserSourceMaps\s*:\s*true/.exec(text);
    if (!m) return [];
    const c = copyFor("HARD-04");
    return [
      makeFinding(ctx, {
        checkId: "HARD-04",
        pack: "nextjs",
        tracks: ["TT-02"],
        file,
        line: text.slice(0, m.index).split("\n").length,
        anchor: "source-maps",
        title: c.says(""),
        explanation: c.explain(file),
        evidence: m[0],
        exposure: "public",
        touches: [],
      }),
    ];
  },
};

// ---------- HARD-02: rate limits ----------

const LIMITER = /^(rate_?limit\w*|ratelimit\w*|limiter\w*|throttle\w*|checkRateLimit|slowDown)$/i;

/** A rate-limiting call: a limiter helper, or `.limit()` on a limiter object (never a query's `.limit(1)`). */
function isLimiterCall(call: CallExpression): boolean {
  const expr = call.getExpression();
  const parts = expr.getText().split(".");
  const last = parts[parts.length - 1] ?? "";
  if (LIMITER.test(last)) return true;
  const root = /^[\w$]+/.exec(expr.getText())?.[0] ?? "";
  return last === "limit" && parts.length > 1 && /rate|limit/i.test(root);
}

export function limitsIn(code: CodeModel, fn: Node, depth = 0): boolean {
  for (const call of fn.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (isLimiterCall(call)) return true;
    if (depth < 1) {
      const callee = calleeOf(code, call);
      if (callee && callee !== fn && limitsIn(code, callee, depth + 1)) return true;
    }
  }
  return false;
}

const SENDS_CODE =
  /signInWithOtp|sendOtp|resetPasswordForEmail|sendMagicLink|send(Login|Verification)Code/;
const CODE_PATH =
  /(^|\/)(send-?code|otp|magic-?link|login-?code|forgot(-?password)?|reset-?password)(\/|\.|$)/i;
const LOGIN_PATH = /(^|\/)(verify-?code|verify-?otp|login|sign-?in|password)(\/|\.|$)/i;
const LOGS_IN = /signInWithPassword|verifyOtp|bcrypt\.compare|argon2\.verify|verifyPassword/;
/** A contact form that only sends an email (Resend, Nodemailer, SendGrid, Postmark). */
const SENDS_EMAIL = /\.emails\.send\(|\.sendMail\(|sgMail\.send\(|\.sendEmail\(|postmark\w*\.send/;
const AI_CALL =
  /openai|anthropic|\.chat\.completions|\.messages\.create|generateText|streamText|generateObject/;

type RateKind = keyof typeof HARD_TEXT.rateWhat;

/** What kind of abuse-prone handler this is, if any. */
export function rateKind(
  code: CodeModel,
  h: RouteHandler,
  payments: Set<string>,
  hooks: Set<string>,
  loggedIn: boolean,
): RateKind | null {
  if (!takesBody(h) || hooks.has(keyOf(h))) return null;
  const text = h.fn.getText();
  if (SENDS_CODE.test(text) || CODE_PATH.test(h.file)) return "codes";
  if (LOGS_IN.test(text) || LOGIN_PATH.test(h.file)) return "login";
  if (payments.has(keyOf(h))) return "checkout";
  if (loggedIn || AI_CALL.test(text)) return null;
  const sf = code.files.get(h.file);
  const writes =
    !!sf &&
    supabaseChains(h.file, sf).some(
      (ch) =>
        within(h.fn, ch.node) &&
        (ch.kind === "rpc" || ch.ops.some((o) => o.name === "insert" || o.name === "upsert")),
    );
  return writes || SENDS_EMAIL.test(text) ? "form" : null;
}

export const hard02: Check = {
  id: "HARD-02",
  run(ctx) {
    const code = ctx.code();
    const helpers = authHelpers(code);
    const payments = new Set(paymentFlows(code).map(keyOf));
    const hooks = new Set(webhookHandlers(code).map(keyOf));
    const middleware = ctx.discovered.nextjs.middleware
      ? code.files.get(ctx.discovered.nextjs.middleware)
      : undefined;
    const middlewareLimits = !!middleware && limitsIn(code, middleware);
    const covers = middlewareGuard(code, helpers).covers;
    const c = copyFor("HARD-02");
    const out: Finding[] = [];
    // Supabase Auth called from the browser: its built-in limits apply (CHECKS.md: noted as fine).
    const browserAuth = [...code.files].some(
      ([p, sf]) =>
        (code.directives.get(p)?.has("use client") || code.clientReachable.has(p)) &&
        /\.auth\.(signInWithOtp|signInWithPassword|resetPasswordForEmail)\(/.test(sf.getFullText()),
    );
    if (browserAuth)
      ctx.notes.push({ kind: "hard-02-supabase-auth", message: HARD_TEXT.supabaseAuthNote });
    for (const h of serverFunctions(code)) {
      const loggedIn = checksLogin(code, helpers, h.fn);
      const kind = rateKind(code, h, payments, hooks, loggedIn);
      if (!kind || limitsIn(code, h.fn)) continue;
      // A server action is posted to the page that uses it.
      const url = routeUrl(h.file) ?? routeUrl(h.file.replace(/[^/]+$/, "page.tsx"));
      if (middlewareLimits && url !== null && covers(url)) continue;
      out.push(
        makeFinding(ctx, {
          checkId: "HARD-02",
          pack: "nextjs",
          tracks: ["TT-02", "TT-06"],
          file: h.file,
          line: h.line,
          anchor: `${h.method}:rate`,
          title: c.says(HARD_TEXT.rateWhat[kind]),
          explanation: c.explain(where(h)),
          evidence: h.method,
          exposure: loggedIn ? "authenticated" : "public",
          touches: kind === "checkout" ? ["payments"] : kind === "form" ? [] : ["auth"],
        }),
      );
    }
    return out;
  },
};

// ---------- HARD-03: input validation ----------

const SCHEMA_CALL =
  /(^|\.)(parse|safeParse|parseAsync|safeParseAsync|validate|validateSync|assert|is)$/;
/** Built-ins with a parse-like name that check nothing about the input's shape. */
const NOT_A_SCHEMA =
  /^(JSON|Date|Object|Number|Array|Reflect|Buffer|URL|Math|path|qs|querystring)\./;
const BODY_READ =
  /^(await\s+)?[\w$.]*\b(req|request)\.(json|formData)\(\)$|^(await\s+)?[\w$.]*\.formData\(\)$/;

const isSchemaCall = (call: CallExpression) => {
  const t = call.getExpression().getText();
  return SCHEMA_CALL.test(t) && !NOT_A_SCHEMA.test(t);
};
const unwrap = (n: Node): Node =>
  Node.isAwaitExpression(n) || Node.isParenthesizedExpression(n) || Node.isAsExpression(n)
    ? unwrap(n.getExpression())
    : n;

/** Names a variable declaration binds (`body`, or `name`, `email` from `{ name, email }`). */
function boundNames(d: Node): string[] {
  if (!Node.isVariableDeclaration(d)) return [];
  const n = d.getNameNode();
  return Node.isIdentifier(n)
    ? [n.getText()]
    : n.getDescendantsOfKind(SyntaxKind.BindingElement).map((b) => b.getName());
}

type Input = { names: string[]; fields: string[]; destructured: boolean; node: Node };

/** What the handler reads from the request: the bound names and the fields it uses. */
function inputsOf(h: RouteHandler): Input[] {
  const out: Input[] = [];
  for (const call of h.fn.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (!BODY_READ.test(call.getText())) continue;
    const decl = call.getFirstAncestorByKind(SyntaxKind.VariableDeclaration);
    const direct = decl && unwrap(decl.getInitializer() ?? decl) === call;
    if (!decl || !direct) {
      out.push({ names: [], fields: [], destructured: false, node: call });
      continue;
    }
    const nameNode = decl.getNameNode();
    if (Node.isObjectBindingPattern(nameNode)) {
      const names = nameNode.getElements().map((e) => e.getName());
      out.push({ names, fields: names, destructured: true, node: call });
    } else {
      const v = nameNode.getText();
      const fields = new Set<string>();
      for (const pa of h.fn.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression))
        if (pa.getExpression().getText() === v) fields.add(pa.getName());
      for (const c of h.fn.getDescendantsOfKind(SyntaxKind.CallExpression))
        if (
          /\.get$/.test(c.getExpression().getText()) &&
          c.getExpression().getText().startsWith(`${v}.`)
        ) {
          const a = c.getArguments()[0];
          if (a && Node.isStringLiteral(a)) fields.add(a.getLiteralValue());
        }
      out.push({
        names: [v],
        fields: [...fields].filter((f) => f !== "get"),
        destructured: false,
        node: call,
      });
    }
  }
  if (
    h.method.startsWith("action:") &&
    (Node.isFunctionDeclaration(h.fn) ||
      Node.isArrowFunction(h.fn) ||
      Node.isFunctionExpression(h.fn))
  )
    for (const p of h.fn.getParameters()) {
      const names = Node.isIdentifier(p.getNameNode())
        ? [p.getName()]
        : p
            .getNameNode()
            .getDescendantsOfKind(SyntaxKind.BindingElement)
            .map((b) => b.getName());
      out.push({ names, fields: names, destructured: true, node: p });
    }
  return out;
}

/** Whether a schema call takes `name` (or the read itself) as its input, whole. */
function parsesWhole(call: CallExpression, names: readonly string[], read: Node): boolean {
  return call.getArguments().some((a) => {
    const u = unwrap(a);
    if (u === read || u.getText() === read.getText()) return true;
    if (Node.isIdentifier(u) && names.includes(u.getText())) return true;
    // Object.fromEntries(formData), or an object literal of every destructured name.
    if (Node.isCallExpression(u) && /^Object\.fromEntries$/.test(u.getExpression().getText()))
      return u.getArguments().some((x) => names.includes(x.getText()));
    if (Node.isObjectLiteralExpression(u)) {
      const inside = new Set(u.getDescendantsOfKind(SyntaxKind.Identifier).map((i) => i.getText()));
      return names.length > 0 && names.every((n) => inside.has(n));
    }
    return false;
  });
}

/** Whether every field used is checked with typeof before use. */
function typeChecksAll(fn: Node, input: Input): boolean {
  if (!input.fields.length) return false;
  const checked = new Set(
    fn
      .getDescendantsOfKind(SyntaxKind.TypeOfExpression)
      .map((t) => t.getExpression().getText().split(".").pop() ?? ""),
  );
  return input.fields.every((f) => checked.has(f));
}

/** Whether `call` hands the input to a project function that parses its own parameters whole. */
function delegates(code: CodeModel, call: CallExpression): boolean {
  const callee = calleeOf(code, call);
  if (
    !callee ||
    !(
      Node.isFunctionDeclaration(callee) ||
      Node.isArrowFunction(callee) ||
      Node.isFunctionExpression(callee)
    )
  )
    return false;
  const params = callee.getParameters().map((p) => p.getName());
  if (!params.length) return false;
  const schemaCalls = callee.getDescendantsOfKind(SyntaxKind.CallExpression).filter(isSchemaCall);
  return params.every((p) => schemaCalls.some((sc) => parsesWhole(sc, [p], sc)));
}

export const hard03: Check = {
  id: "HARD-03",
  run(ctx) {
    const code = ctx.code();
    const helpers = authHelpers(code);
    const c = copyFor("HARD-03");
    const out: Finding[] = [];
    // Payment webhooks are PAY-02's: once the signature is checked, the data comes from the provider.
    const hooks = new Set(webhookHandlers(code).map(keyOf));
    for (const h of serverFunctions(code)) {
      if (!takesBody(h) || hooks.has(keyOf(h))) continue;
      const schemaCalls = h.fn.getDescendantsOfKind(SyntaxKind.CallExpression).filter(isSchemaCall);
      const calls = h.fn.getDescendantsOfKind(SyntaxKind.CallExpression);
      const unchecked = inputsOf(h).filter((input) => {
        if (schemaCalls.some((sc) => parsesWhole(sc, input.names, input.node))) return false;
        if (typeChecksAll(h.fn, input)) return false;
        // Handed whole to a project function that validates it (an inline action calling the real one).
        const handed = calls.filter(
          (call) =>
            calleeOf(code, call) !== null &&
            call.getArguments().some((a) => {
              const ids = [a, ...a.getDescendants()]
                .filter(Node.isIdentifier)
                .map((i) => i.getText());
              return (
                input.names.some((n) => ids.includes(n)) ||
                a.getText().includes(input.node.getText())
              );
            }),
        );
        return !(handed.length > 0 && handed.every((call) => delegates(code, call)));
      });
      const first = unchecked[0];
      if (!first) continue;
      const fields =
        first.destructured && first.fields.length ? first.fields.map((f) => `\`${f}\``) : [];
      const isAction =
        h.method.startsWith("action:") && first.node.getKind() === SyntaxKind.Parameter;
      out.push(
        makeFinding(ctx, {
          checkId: "HARD-03",
          pack: "nextjs",
          tracks: ["TT-02"],
          file: h.file,
          line: first.node.getStartLineNumber(),
          anchor: `${h.method}:input`,
          title: c.says(""),
          explanation: c.explain(
            isAction
              ? HARD_TEXT.unvalidated(h.file, HARD_TEXT.itsArguments, true)
              : fields.length
                ? HARD_TEXT.unvalidated(h.file, HARD_TEXT.fieldList(fields), fields.length > 1)
                : HARD_TEXT.unvalidated(h.file, HARD_TEXT.itsFields, true),
          ),
          evidence: first.node.getText().split("\n")[0]?.slice(0, 160) ?? "",
          exposure: checksLogin(code, helpers, h.fn) ? "authenticated" : "public",
          touches: [],
        }),
      );
    }
    return out;
  },
};

// ---------- HARD-05: logs ----------

const LOG_CALL =
  /^(console\.(log|info|warn|error|debug|trace)|logger\.(log|info|warn|error|debug|trace)|log\.(info|warn|error|debug))$/;
const WHOLE: Record<string, keyof typeof HARD_TEXT.logWhat> = {
  req: "request",
  request: "request",
  body: "request",
  input: "request",
  formData: "request",
  headers: "headers",
  cookies: "headers",
  event: "payload",
  payload: "payload",
  webhook: "payload",
  user: "person",
  customer: "person",
  profile: "person",
  account: "person",
  email: "person",
  phone: "person",
  address: "person",
  session: "token",
  token: "token",
  accessToken: "token",
  refreshToken: "token",
  jwt: "token",
  otp: "token",
  password: "token",
  secret: "token",
};
const SENSITIVE_PROP: [RegExp, keyof typeof HARD_TEXT.logWhat][] = [
  [/^(headers|cookies?|authorization)$/i, "headers"],
  [/^(body|rawBody|formData)$/i, "request"],
  [/(token|secret|password|passwd|session|otp|apiKey|api_key|card)/i, "token"],
  [/^(email|phone|address|user|customer|profile)$/i, "person"],
  [/^(payload|event)$/i, "payload"],
];

/** Field names that describe something rather than hold it (`passwordUpdatedAt`, `tokensUsed`, `isAdmin`). */
const DESCRIPTIVE =
  /(^id$|Id$|_id$|Ids?$|count$|Count$|length$|status$|Status$|type$|Type$|kind$|^event$|At$|_at$|Expired$|Used$|Brand$|Length$|^(is|has)[A-Z])/;

type Tainted = (e: Node | undefined) => boolean;

/** What sensitive thing a logged expression carries, if any. */
function sensitive(e: Node, tainted: Tainted = () => false): keyof typeof HARD_TEXT.logWhat | null {
  const again = (n: Node) => sensitive(n, tainted);
  if (Node.isIdentifier(e)) return WHOLE[e.getText()] ?? (tainted(e) ? "request" : null);
  if (Node.isPropertyAccessExpression(e) || Node.isElementAccessExpression(e)) {
    const t = e.getText();
    if (t === "process.env") return "secret";
    const env = /^process\.env(?:\.(\w+)|\[["'](\w+)["']\])$/.exec(t);
    if (env) return secretKind(env[1] ?? env[2] ?? "") ? "secret" : null;
    const last = Node.isPropertyAccessExpression(e) ? e.getName() : "";
    if (DESCRIPTIVE.test(last)) return null;
    return SENSITIVE_PROP.find(([re]) => re.test(last))?.[1] ?? null;
  }
  if (Node.isObjectLiteralExpression(e)) {
    for (const p of e.getProperties()) {
      if (Node.isShorthandPropertyAssignment(p)) {
        const s = again(p.getNameNode());
        if (s) return s;
      } else if (Node.isPropertyAssignment(p)) {
        const init = p.getInitializer();
        const s = init ? again(init) : null;
        if (s) return s;
      } else if (Node.isSpreadAssignment(p)) {
        const s = again(p.getExpression());
        if (s) return s;
      }
    }
    return null;
  }
  if (Node.isTemplateExpression(e)) {
    for (const span of e.getTemplateSpans()) {
      const s = again(span.getExpression());
      if (s) return s;
    }
    return null;
  }
  if (Node.isCallExpression(e)) {
    const callee = e.getExpression().getText();
    if (callee === "JSON.stringify" || callee === "Object.fromEntries") {
      const a = e.getArguments()[0];
      return a ? again(a) : null;
    }
    if (/^(headers|cookies)$/.test(callee)) return "headers";
    if (/^(req|request)\.(json|formData|text)$/.test(callee)) return "request";
    return null;
  }
  if (Node.isAwaitExpression(e) || Node.isParenthesizedExpression(e) || Node.isAsExpression(e))
    return again(e.getExpression());
  return null;
}

export const hard05: Check = {
  id: "HARD-05",
  run(ctx) {
    const code = ctx.code();
    const c = copyFor("HARD-05");
    const out: Finding[] = [];
    // Inside a server entry point, a whole request value counts whatever it's called (`data`, `values`).
    const handlers = serverFunctions(code);
    const taints = new Map<RouteHandler, Tainted>();
    const taintFor = (call: Node): Tainted => {
      const h = handlers.find((x) => x.file === fileOfNode(call) && within(x.fn, call));
      if (!h) return () => false;
      let t = taints.get(h);
      if (!t) {
        t = requestTaint(h);
        taints.set(h, t);
      }
      return t;
    };
    for (const [path, sf] of code.files) {
      if (code.directives.get(path)?.has("use client")) continue;
      if (/(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[jt]sx?$/.test(path)) continue;
      for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
        if (!LOG_CALL.test(call.getExpression().getText())) continue;
        const tainted = taintFor(call);
        const what = call
          .getArguments()
          .map((a) => sensitive(a, tainted))
          .find((s) => s !== null);
        if (!what) continue;
        out.push(
          makeFinding(ctx, {
            checkId: "HARD-05",
            pack: "nextjs",
            tracks: ["TT-02"],
            file: path,
            line: call.getStartLineNumber(),
            anchor: `log:${call.getStartLineNumber()}`,
            title: c.says(""),
            explanation: c.explain(HARD_TEXT.logs(path, HARD_TEXT.logWhat[what])),
            evidence: call.getText().split("\n")[0]?.slice(0, 160) ?? "",
            exposure: "internal",
            touches:
              what === "person" || what === "payload"
                ? ["personal-data"]
                : what === "token" || what === "secret"
                  ? ["auth"]
                  : [],
          }),
        );
      }
    }
    return out;
  },
};

// ---------- HARD-06: raw errors in responses ----------

const RESPONSE_CALL =
  /^(NextResponse\.json|Response\.json|NextResponse\.text|res\.(json|send)|res\.status\(\d+\)\.(json|send))$/;
const ERROR_DETAIL = /^(message|stack|details|hint|cause)$/;

/** Variables in `fn` that hold an error: catch variables and `{ error }` from an awaited call. */
function errorVars(fn: Node): Set<string> {
  const out = new Set<string>();
  for (const cc of fn.getDescendantsOfKind(SyntaxKind.CatchClause)) {
    const v = cc.getVariableDeclaration()?.getName();
    if (v) out.add(v);
  }
  for (const d of fn.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const name = d.getNameNode();
    if (!Node.isObjectBindingPattern(name) || !/^await\b/.test(d.getInitializer()?.getText() ?? ""))
      continue;
    for (const el of name.getElements())
      if ((el.getPropertyNameNode()?.getText() ?? el.getName()) === "error") out.add(el.getName());
  }
  return out;
}

/** Whether `e` puts a raw error (its message, stack or the object itself) into a response. */
function leaksError(e: Node, errs: Set<string>): boolean {
  if (Node.isIdentifier(unwrap(e)) && errs.has(unwrap(e).getText())) return true;
  const nodes = [e, ...e.getDescendants()];
  return nodes.some((n) => {
    if (Node.isPropertyAccessExpression(n))
      return ERROR_DETAIL.test(n.getName()) && errs.has(unwrap(n.getExpression()).getText());
    if (Node.isShorthandPropertyAssignment(n)) return errs.has(n.getName());
    if (Node.isPropertyAssignment(n)) {
      const init = n.getInitializer();
      return !!init && Node.isIdentifier(init) && errs.has(init.getText());
    }
    if (Node.isTemplateSpan(n)) return errs.has(n.getExpression().getText());
    if (Node.isCallExpression(n) && n.getExpression().getText() === "String")
      return n.getArguments().some((a) => errs.has(a.getText()));
    return false;
  });
}

export const hard06: Check = {
  id: "HARD-06",
  run(ctx) {
    const code = ctx.code();
    const c = copyFor("HARD-06");
    const out: Finding[] = [];
    for (const h of serverFunctions(code)) {
      if (h.method === "PAGE") continue;
      const errs = errorVars(h.fn);
      if (!errs.size) continue;
      const sinks: Node[] = [];
      for (const call of h.fn.getDescendantsOfKind(SyntaxKind.CallExpression))
        if (RESPONSE_CALL.test(call.getExpression().getText()))
          sinks.push(...call.getArguments().slice(0, 1));
      for (const n of h.fn.getDescendantsOfKind(SyntaxKind.NewExpression))
        if (/^(Response|NextResponse)$/.test(n.getExpression().getText()))
          sinks.push(...n.getArguments().slice(0, 1));
      // A server action's return value goes back to the browser too.
      if (h.method.startsWith("action:"))
        for (const r of h.fn.getDescendantsOfKind(SyntaxKind.ReturnStatement)) {
          const e = r.getExpression();
          if (e && r.getFirstAncestor((a) => Node.isFunctionLikeDeclaration(a)) === h.fn)
            sinks.push(e);
        }
      const leak = sinks.find((s) => leaksError(s, errs));
      if (!leak) continue;
      out.push(
        makeFinding(ctx, {
          checkId: "HARD-06",
          pack: "nextjs",
          tracks: ["TT-02"],
          file: h.file,
          line: leak.getStartLineNumber(),
          anchor: `${h.method}:error`,
          title: c.says(""),
          explanation: c.explain(h.file),
          evidence: leak.getText().split("\n")[0]?.slice(0, 160) ?? "",
          exposure: "public",
          touches: [],
        }),
      );
    }
    return out;
  },
};

// ---------- HARD-07: security events ----------

const LOGGER_CALL =
  /(^|\.)(securityEvent|logSafe|logSecurity\w*|auditLog|audit|recordEvent|captureException|captureMessage)$|^(console\.(warn|error|info|log)|logger\.\w+|log\.\w+|Sentry\.\w+|logtail\.\w+|axiom\.\w+|posthog\.capture|span\.\w+|tracer\.\w+)$/;

/** Whether `node` calls a logger, directly or through a project helper that does. */
function logs(code: CodeModel, node: Node, depth = 0): boolean {
  for (const call of node.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (LOGGER_CALL.test(call.getExpression().getText())) return true;
    if (depth < 2) {
      const callee = calleeOf(code, call);
      if (callee && !within(callee, node) && logs(code, callee, depth + 1)) return true;
    }
  }
  return false;
}

/** A refusal for lack of login or permission: 401/403, an auth error, or a redirect to log in. */
const DENIED =
  /\bstatus\s*:\s*40[13]\b|\bthrow\b[^;]*(sign(ed)?[ -]?in|log(ged)?[ -]?in|unauthori[sz]ed|forbidden|not allowed|permission|denied|admin)|\bredirect\s*\(\s*["'`][^"'`]*(login|sign-?in)|\bunauthorized\s*\(|\bforbidden\s*\(/i;
/** A condition on who the caller is: word-for-word user, session, role or admin fields. */
const AUTH_COND = /\b(user|session|claims|role|isAdmin|is_admin|admin)\b/;
const SIGNATURE_COND = /signature|verif|valid/i;
const LOGIN_COND = /\b(code|password|otp|ok|valid|match|matches|correct)\b/i;
const LOGIN_REFUSAL =
  /\bstatus\s*:\s*40[13]\b|wrong|incorrect|invalid (code|password|credentials|login)/i;
const AUTH_SOURCE =
  /\.auth\.(getUser|getSession|getClaims)\s*\(|\bgetServerSession\s*\(|\bcurrentUser\s*\(|\bauth\s*\(\s*\)/;
const identifiers = (t: string) => new Set(t.match(/[A-Za-z_$][\w$]*/g) ?? []);

type Unrecorded = keyof typeof HARD_TEXT.unrecorded;

/** The first security path in `h` that returns or throws without recording anything. */
function unrecorded(
  code: CodeModel,
  h: RouteHandler,
  admin: Set<string>,
  hooks: Set<string>,
): { kind: Unrecorded; node: Node } | null {
  const hook = hooks.has(keyOf(h));
  const fnText = h.fn.getText();
  const loginFlow = LOGIN_PATH.test(h.file) || LOGS_IN.test(fnText);
  // Variables from helpers that record the refusal themselves (`const session = await requireUser()`),
  // and variables holding who the caller is (`const { data } = await supabase.auth.getUser()`).
  const recordedNames = new Set<string>();
  const authNames = new Set<string>();
  const helpers = authHelpers(code);
  for (const d of h.fn.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const init = d.getInitializer();
    const call = init && (Node.isAwaitExpression(init) ? init.getExpression() : init);
    if (!call || !Node.isCallExpression(call)) continue;
    const names = boundNames(d);
    const callee = calleeOf(code, call);
    if (callee && logs(code, callee, 1)) for (const n of names) recordedNames.add(n);
    if (AUTH_SOURCE.test(call.getText()) || helpers.has(resolveCall(code, call) ?? ""))
      for (const n of names) authNames.add(n);
  }
  const recordedCond = (t: string) => [...identifiers(t)].some((n) => recordedNames.has(n));
  const authCond = (t: string) =>
    AUTH_COND.test(t) || [...identifiers(t)].some((n) => authNames.has(n));
  for (const s of h.fn.getDescendantsOfKind(SyntaxKind.IfStatement)) {
    if (s.getFirstAncestor((a) => Node.isFunctionLikeDeclaration(a)) !== h.fn) continue;
    const cond = s.getExpression().getText();
    const then = s.getThenStatement();
    const thenText = then.getText();
    if (
      !/\b(return|throw)\b|\bredirect\s*\(/.test(thenText) ||
      logs(code, then) ||
      recordedCond(cond)
    )
      continue;
    if (hook && SIGNATURE_COND.test(cond)) return { kind: "badSignature", node: s };
    if (loginFlow && LOGIN_COND.test(cond) && LOGIN_REFUSAL.test(thenText))
      return { kind: "loginFailed", node: s };
    if (authCond(cond) && DENIED.test(thenText)) return { kind: "denied", node: s };
  }
  // A signature check in try/catch: the catch is the refusal.
  if (hook)
    for (const cc of h.fn.getDescendantsOfKind(SyntaxKind.CatchClause)) {
      const tryText = cc.getParentIfKind(SyntaxKind.TryStatement)?.getTryBlock().getText() ?? "";
      if (/constructEvent|verify|signature/i.test(tryText) && !logs(code, cc.getBlock()))
        return { kind: "badSignature", node: cc };
    }
  if (takesBody(h) && (SENDS_CODE.test(fnText) || CODE_PATH.test(h.file)) && !logs(code, h.fn))
    return { kind: "codeRequested", node: h.fn };
  if (admin.has(h.file) && takesBody(h) && !logs(code, h.fn)) {
    const sf = code.files.get(h.file);
    const writes =
      !!sf &&
      supabaseChains(h.file, sf).some(
        (ch) =>
          within(h.fn, ch.node) &&
          (ch.kind === "rpc" ||
            ch.ops.some((o) => ["insert", "update", "upsert", "delete"].includes(o.name))),
      );
    if (writes) return { kind: "adminAction", node: h.fn };
  }
  return null;
}

/**
 * Every login-failure and permission-denied refusal in a handler, logged or not: where pattern
 * alerts (M7f) count failed logins and denials. Each is the `if` that refuses.
 */
export function securityRefusals(
  code: CodeModel,
  h: RouteHandler,
): { kind: "loginFailed" | "denied"; node: Node }[] {
  const out: { kind: "loginFailed" | "denied"; node: Node }[] = [];
  const fnText = h.fn.getText();
  const loginFlow = LOGIN_PATH.test(h.file) || LOGS_IN.test(fnText);
  const authNames = new Set<string>();
  const helpers = authHelpers(code);
  for (const d of h.fn.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const init = d.getInitializer();
    const call = init && (Node.isAwaitExpression(init) ? init.getExpression() : init);
    if (!call || !Node.isCallExpression(call)) continue;
    if (AUTH_SOURCE.test(call.getText()) || helpers.has(resolveCall(code, call) ?? ""))
      for (const n of boundNames(d)) authNames.add(n);
  }
  const authCond = (t: string) =>
    AUTH_COND.test(t) || [...identifiers(t)].some((n) => authNames.has(n));
  for (const s of h.fn.getDescendantsOfKind(SyntaxKind.IfStatement)) {
    if (s.getFirstAncestor((a) => Node.isFunctionLikeDeclaration(a)) !== h.fn) continue;
    const cond = s.getExpression().getText();
    const thenText = s.getThenStatement().getText();
    if (!/\b(return|throw)\b|\bredirect\s*\(/.test(thenText)) continue;
    if (loginFlow && LOGIN_COND.test(cond) && LOGIN_REFUSAL.test(thenText))
      out.push({ kind: "loginFailed", node: s });
    else if (authCond(cond) && DENIED.test(thenText)) out.push({ kind: "denied", node: s });
  }
  return out;
}

export const hard07: Check = {
  id: "HARD-07",
  run(ctx) {
    const code = ctx.code();
    const admin = adminFiles(code);
    const hooks = new Set(webhookHandlers(code).map(keyOf));
    const c = copyFor("HARD-07");
    const out: Finding[] = [];
    for (const h of serverFunctions(code)) {
      if (h.method === "PAGE") continue;
      const u = unrecorded(code, h, admin, hooks);
      if (!u) continue;
      out.push(
        makeFinding(ctx, {
          checkId: "HARD-07",
          pack: "nextjs",
          tracks: ["TT-02", "TT-06"],
          file: h.file,
          line: u.node.getStartLineNumber(),
          anchor: `${h.method}:${u.kind}`,
          title: c.says(""),
          explanation: c.explain(HARD_TEXT.unrecorded[u.kind](h.file)),
          evidence: u.node.getText().split("\n")[0]?.slice(0, 160) ?? "",
          exposure: "internal",
          touches: ["auth"],
        }),
      );
    }
    return out;
  },
};

export const HARD_NEXTJS: Check[] = [hard01, hard02, hard03, hard04, hard05, hard06, hard07];
