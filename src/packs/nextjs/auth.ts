/**
 * How Himaya recognises login and admin checks in Next.js code (CHECKS.md: ACCESS-01, ACCESS-02).
 *
 * A check counts only when it refuses: an `if` on the check's result that throws, returns,
 * redirects or calls `notFound()`. Reading the user or the role and carrying on (to show a link,
 * to log) is not a check.
 *   - Login: asking the server who the user is (Supabase `auth.getUser/getSession/getClaims`,
 *     NextAuth `getServerSession`/`auth()`, Clerk `currentUser`/`auth()`), or calling a project
 *     helper that does, resolved through the caller's own imports (never by bare name).
 *   - Admin: also reading a role the user can't edit (a profiles column, `app_metadata.role`, a
 *     role claim) and refusing when it isn't admin. A role read from `user_metadata` never counts.
 * A helper that refuses by itself protects every caller; a helper that returns the user (or the
 * admin flag) protects a caller only when the caller refuses on what it returned.
 */
import { Node, SyntaxKind, type CallExpression, type SourceFile } from "ts-morph";
import type { CodeModel } from "../../engine/project.js";

const AUTH_CALL =
  /\.auth\.(getUser|getSession|getClaims)\s*\(|\bgetServerSession\s*\(|\bcurrentUser\s*\(|\bauth\s*\(\s*\)|\bgetAuth\s*\(|\bverifySession\s*\(/;
const ROLE_READ =
  /\.from\(\s*["'`]\w*(admin|staff|moderator|manager)\w*["'`]\s*\)|\bis_admin\b|\brole\s*[!=]==?\s*["'`]admin["'`]|["'`]admin["'`]\s*[!=]==?\s*[\w.?]*role\b|app_metadata\??\.role|\.isAdmin\b|\bhas_role\b|\bis_admin\s*\(/;
/** A role read from data the user can edit. */
const EDITABLE_ROLE =
  /user_metadata\??\.(role|is_admin|isAdmin|admin)|user_metadata\??\[["'`](role|is_admin)/;
const REFUSES =
  /\bthrow\b|\breturn\b|\bredirect\s*\(|\bnotFound\s*\(|\bpermanentRedirect\s*\(|\bunauthorized\s*\(|\bforbidden\s*\(/;
const NEGATIVE = /!|\bnull\b|\bundefined\b|===?\s*false|!==?\s*true/;
/** Refusing the request itself: a helper that only returns null leaves the refusing to its caller. */
const REFUSES_HARD =
  /\bthrow\b|\bredirect\s*\(|\bnotFound\s*\(|\bpermanentRedirect\s*\(|\bunauthorized\s*\(|\bforbidden\s*\(|\bResponse\b[\s\S]*\b40[13]\b/;

type Kind = "login" | "admin";
type Helper = { kind: Kind; refusesItself: boolean };
export type Helpers = Map<string, Helper>;

/** The file a node lives in, as a project path. */
export const fileOf = (node: Node): string => node.getSourceFile().getFilePath().replace(/^\//, "");

/** `if` statements directly in `fn` (not in nested functions) whose condition matches and that refuse. */
function refusingIfs(
  fn: Node,
  cond: (text: string) => boolean,
  beforeLine?: number,
  refuses: RegExp = REFUSES,
): boolean {
  return fn.getDescendantsOfKind(SyntaxKind.IfStatement).some((s) => {
    if (beforeLine !== undefined && s.getStartLineNumber() > beforeLine) return false;
    const text = s.getExpression().getText();
    return cond(text) && refuses.test(s.getThenStatement().getText());
  });
}

const loginCond = (text: string) =>
  NEGATIVE.test(text) && /(user|session|data|claims|auth|uid|userId)/i.test(text);
const adminCond = (text: string) => ROLE_READ.test(text) || /\b(admin|isAdmin|role)\b/i.test(text);

/** Resolves a call to the project function it calls: "file#name", through local functions and imports. */
export function resolveCall(code: CodeModel, call: CallExpression): string | null {
  const expr = call.getExpression();
  if (!Node.isIdentifier(expr)) return null;
  const name = expr.getText();
  const sf = call.getSourceFile();
  const file = fileOf(call);
  if (sf.getFunction(name) || sf.getVariableDeclaration(name)) return `${file}#${name}`;
  for (const imp of sf.getImportDeclarations()) {
    const target = code.resolve(file, imp.getModuleSpecifierValue());
    if (!target) continue;
    for (const n of imp.getNamedImports()) {
      const local = n.getAliasNode()?.getText() ?? n.getName();
      if (local === name) return `${target}#${n.getName()}`;
    }
    if (imp.getDefaultImport()?.getText() === name) return `${target}#default`;
  }
  return null;
}

const helperCache = new WeakMap<CodeModel, Helpers>();

/** Project functions that check the login or the admin role (helpers), keyed "file#name". */
export function authHelpers(code: CodeModel): Helpers {
  const cached = helperCache.get(code);
  if (cached) return cached;
  const found = findHelpers(code);
  helperCache.set(code, found);
  return found;
}

function findHelpers(code: CodeModel): Helpers {
  const bodies: { key: string; node: Node }[] = [];
  for (const [path, sf] of code.files) {
    // Helpers are ordinary server functions: not route handlers, pages, layouts or browser code.
    if (/(^|\/)(page|layout|route|middleware)\.(tsx?|jsx?|mjs)$/.test(path)) continue;
    if (code.directives.get(path)?.has("use client")) continue;
    for (const fn of sf.getFunctions()) {
      const name = fn.getName();
      if (name) bodies.push({ key: `${path}#${name}`, node: fn });
    }
    for (const v of sf.getVariableDeclarations()) {
      const init = v.getInitializer();
      if (init && (Node.isArrowFunction(init) || Node.isFunctionExpression(init)))
        bodies.push({ key: `${path}#${v.getName()}`, node: init });
    }
  }
  const helpers: Helpers = new Map();
  // A few passes so helpers built on other helpers are found too.
  for (let pass = 0; pass < 3; pass++)
    for (const b of bodies) {
      const text = b.node.getText();
      const called = b.node
        .getDescendantsOfKind(SyntaxKind.CallExpression)
        .map((c) => helpers.get(resolveCall(code, c) ?? ""))
        .filter((h): h is Helper => !!h);
      const asksWho = AUTH_CALL.test(text) || called.length > 0;
      if (!asksWho) continue;
      const editable = EDITABLE_ROLE.test(text);
      const readsRole =
        (ROLE_READ.test(text) && !editable) || called.some((h) => h.kind === "admin");
      // Returning early on success and ending with a refusal refuses everyone else too:
      // `if (check.ok) return …; if (…) redirect(…); notFound();`.
      const ends = endsInRefusal(b.node);
      const refusesLogin =
        refusingIfs(b.node, loginCond, undefined, REFUSES_HARD) ||
        called.some((h) => h.refusesItself) ||
        ends;
      const refusesAdmin =
        (refusingIfs(b.node, adminCond, undefined, REFUSES_HARD) && !editable) ||
        called.some((h) => h.kind === "admin" && h.refusesItself) ||
        (ends && !editable);
      const kind: Kind = readsRole ? "admin" : "login";
      helpers.set(b.key, { kind, refusesItself: kind === "admin" ? refusesAdmin : refusesLogin });
    }
  return helpers;
}

/** Whether a function's last statement refuses the request (redirect, notFound, throw…). */
function endsInRefusal(fn: Node): boolean {
  const body =
    Node.isFunctionDeclaration(fn) || Node.isArrowFunction(fn) || Node.isFunctionExpression(fn)
      ? fn.getBody()
      : undefined;
  if (!body || !Node.isBlock(body)) return false;
  const last = body.getStatements().at(-1);
  if (!last) return false;
  if (Node.isThrowStatement(last)) return true;
  if (!Node.isExpressionStatement(last)) return false;
  let e: Node = last.getExpression();
  if (Node.isAwaitExpression(e)) e = e.getExpression();
  return (
    Node.isCallExpression(e) &&
    /^(redirect|notFound|permanentRedirect|unauthorized|forbidden)$/.test(
      e.getExpression().getText(),
    )
  );
}

/** Variables a call's result is stored in (`const s = await requireUser()`, `const { user } = …`). */
function resultNames(call: Node): string[] {
  const decl = call.getFirstAncestorByKind(SyntaxKind.VariableDeclaration);
  if (!decl) return [];
  const name = decl.getNameNode();
  return Node.isIdentifier(name)
    ? [name.getText()]
    : name.getDescendantsOfKind(SyntaxKind.BindingElement).map((b) => b.getName());
}

function check(
  code: CodeModel,
  helpers: Helpers,
  fn: Node,
  kind: Kind,
  beforeLine?: number,
): boolean {
  const calls = fn
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .filter((c) => beforeLine === undefined || c.getStartLineNumber() <= beforeLine);
  for (const c of calls) {
    const h = helpers.get(resolveCall(code, c) ?? "");
    if (!h || (kind === "admin" && h.kind !== "admin")) continue;
    if (h.refusesItself) return true;
    // The helper returns the user or the flag: the caller must refuse on it.
    const names = resultNames(c);
    const awaited = c.getParent();
    const inline = awaited && Node.isAwaitExpression(awaited) ? awaited.getParent() : awaited;
    if (inline && Node.isPrefixUnaryExpression(inline)) return true; // if (!(await isAdmin())) …
    if (
      names.length &&
      refusingIfs(
        fn,
        (t) =>
          (names.some((n) => new RegExp(`\\b${n}\\b`).test(t)) && NEGATIVE.test(t)) ||
          (kind === "admin" && adminCond(t) && names.some((n) => t.includes(n))),
        beforeLine,
      )
    )
      return true;
  }
  // Directly in the function: ask who the user is, then refuse.
  const text = calls.map((c) => c.getText()).join("\n");
  if (!AUTH_CALL.test(text)) return false;
  if (kind === "login") {
    if (refusingIfs(fn, loginCond, beforeLine)) return true;
    // `const { data, error } = await x.auth.getUser(token); if (error) throw error;`: the error
    // from the login check, refused on, is a login check too (an invalid or missing token errors).
    const errors = fn
      .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
      .filter((d) => AUTH_CALL.test(d.getInitializer()?.getText() ?? ""))
      .flatMap((d) =>
        d
          .getDescendantsOfKind(SyntaxKind.BindingElement)
          .filter((b) => (b.getPropertyNameNode()?.getText() ?? b.getName()) === "error")
          .map((b) => b.getName()),
      );
    return (
      errors.length > 0 &&
      refusingIfs(fn, (t) => errors.some((n) => new RegExp(`\\b${n}\\b`).test(t)), beforeLine)
    );
  }
  return (
    !EDITABLE_ROLE.test(fn.getText()) &&
    refusingIfs(fn, (t) => adminCond(t) && !EDITABLE_ROLE.test(t), beforeLine)
  );
}

/** Whether `fn` checks the login (and refuses) before `beforeLine`. An admin check counts too. */
export function checksLogin(
  code: CodeModel,
  helpers: Helpers,
  fn: Node,
  beforeLine?: number,
): boolean {
  return (
    check(code, helpers, fn, "login", beforeLine) || check(code, helpers, fn, "admin", beforeLine)
  );
}

/** Whether `fn` checks on the server that the caller is an admin, and refuses otherwise. */
export function checksAdmin(code: CodeModel, helpers: Helpers, fn: Node): boolean {
  return check(code, helpers, fn, "admin");
}

/** Whether a page or layout file checks the admin role on the server (never browser code). */
export function fileChecksAdmin(code: CodeModel, helpers: Helpers, sf: SourceFile): boolean {
  if (code.directives.get(fileOf(sf))?.has("use client")) return false;
  return checksAdmin(code, helpers, sf);
}

/** Whether any code in the project asks the server who the user is, or has a login page. */
export function anyLogin(code: CodeModel): boolean {
  for (const [path, sf] of code.files) {
    if (/(^|\/)(login|sign-?in|auth)(\/|\.|$)/.test(path)) return true;
    const text = sf.getFullText();
    if (AUTH_CALL.test(text) || /\bsignInWith\w*\s*\(|\bsignIn\s*\(/.test(text)) return true;
  }
  return false;
}

export type Middleware = { login: boolean; admin: boolean; covers: (url: string) => boolean };

/**
 * One Next.js matcher pattern (path-to-regexp syntax) as a regular expression: literal text,
 * `:name` parameters with `*`, `+` or `?`, and regular-expression groups in parentheses kept as
 * written (`/((?!_next/static|favicon.ico).*)`).
 */
export function matcherRegex(pattern: string): RegExp | null {
  let out = "^";
  let i = 0;
  const group = (from: number): number => {
    let depth = 0;
    for (let j = from; j < pattern.length; j++) {
      const c = pattern[j];
      if (c === "\\") j++;
      else if (c === "(") depth++;
      else if (c === ")" && --depth === 0) return j;
    }
    return -1;
  };
  while (i < pattern.length) {
    const c = pattern[i] ?? "";
    if (c === "(") {
      const end = group(i);
      if (end < 0) return null;
      out += pattern.slice(i, end + 1);
      i = end + 1;
      const mod = pattern[i];
      if (mod === "*" || mod === "+" || mod === "?") {
        out += mod;
        i++;
      }
      continue;
    }
    if (c === ":") {
      const name = /^\w+/.exec(pattern.slice(i + 1))?.[0] ?? "";
      if (!name) return null;
      i += 1 + name.length;
      let param = "[^/]+";
      if (pattern[i] === "(") {
        const end = group(i);
        if (end < 0) return null;
        param = pattern.slice(i + 1, end);
        i = end + 1;
      }
      const mod = pattern[i];
      // A parameter after a slash takes the slash with it, so "/:path*" also matches nothing.
      const slash = out.endsWith("/");
      if (slash) out = out.slice(0, -1);
      const unit = `${slash ? "/" : ""}(?:${param})`;
      if (mod === "*" || mod === "+" || mod === "?") {
        out += mod === "*" ? `(?:${unit})*` : mod === "+" ? `(?:${unit})+` : `(?:${unit})?`;
        i++;
      } else out += unit;
      continue;
    }
    out += /[.+*?^${}|[\]\\]/.test(c) ? `\\${c}` : c;
    i++;
  }
  try {
    return new RegExp(`${out}$`);
  } catch {
    return null;
  }
}

/** The paths a middleware `config` (its text) sends through the middleware, as regular expressions. */
export function matcherRegexes(configText: string): RegExp[] {
  return [...configText.matchAll(/["'`](\/[^"'`]*)["'`]/g)]
    .map((m) => matcherRegex(m[1] ?? ""))
    .filter((r): r is RegExp => r !== null);
}

/** What middleware.ts enforces, and which paths its `config.matcher` covers. */
export function middlewareGuard(code: CodeModel, helpers: Helpers): Middleware {
  for (const p of ["middleware.ts", "middleware.js", "src/middleware.ts", "src/middleware.js"]) {
    const sf = code.files.get(p);
    if (!sf) continue;
    const fn =
      sf.getFunction("middleware") ??
      sf.getVariableDeclaration("middleware")?.getInitializer() ??
      sf;
    const matchers = matcherRegexes(sf.getVariableDeclaration("config")?.getText() ?? "");
    return {
      login: checksLogin(code, helpers, fn),
      admin: checksAdmin(code, helpers, fn),
      covers: (url) => matchers.length === 0 || matchers.some((m) => m.test(url)),
    };
  }
  return { login: false, admin: false, covers: () => false };
}
