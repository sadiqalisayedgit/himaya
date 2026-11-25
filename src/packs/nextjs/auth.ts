/**
 * How Himaya recognises login and admin checks in Next.js code (CHECKS.md: ACCESS-01, ACCESS-02).
 * A login check is a call that asks the server who the user is (Supabase `auth.getUser()` /
 * `auth.getSession()`, NextAuth `getServerSession()` / `auth()`, Clerk `currentUser()` / `auth()`),
 * or a call to a project helper whose own body makes one. An admin check also reads a role the
 * user can't edit (a profiles column, `app_metadata`, a role claim) and refuses on failure;
 * anything read from `user_metadata` is editable by the user and doesn't count.
 */
import { Node, SyntaxKind, type SourceFile } from "ts-morph";
import type { CodeModel } from "../../engine/project.js";

const AUTH_CALL =
  /\.auth\.(getUser|getSession|getClaims)\s*\(|\bgetServerSession\s*\(|\bcurrentUser\s*\(|\bauth\s*\(\s*\)|\bgetAuth\s*\(|\bverifySession\s*\(/;
const ROLE_READ =
  /\bis_admin\b|\brole\s*[!=]==?\s*["'`]admin["'`]|["'`]admin["'`]\s*[!=]==?\s*[\w.?]*role\b|app_metadata\??\.role|\.isAdmin\b|\bhas_role\b|\bis_admin\s*\(/;
const EDITABLE_ROLE = /user_metadata/;

export type Helpers = { login: Set<string>; admin: Set<string> };

/** Names of project functions that check the login (and of those that check the admin role). */
export function authHelpers(code: CodeModel): Helpers {
  const login = new Set<string>();
  const admin = new Set<string>();
  const bodies: { name: string; text: string; calls: Set<string> }[] = [];
  for (const [path, sf] of code.files) {
    // Helpers are ordinary server functions: not route handlers, pages, layouts or browser code.
    if (/(^|\/)(page|layout|route)\.(tsx?|jsx?|mjs)$/.test(path)) continue;
    if (code.directives.get(path)?.has("use client")) continue;
    const add = (name: string | undefined, node: Node) => {
      if (!name || HTTP.has(name)) return;
      bodies.push({ name, text: node.getText(), calls: calleeNames(node) });
    };
    for (const fn of sf.getFunctions()) add(fn.getName(), fn);
    for (const v of sf.getVariableDeclarations()) {
      const init = v.getInitializer();
      if (init && (Node.isArrowFunction(init) || Node.isFunctionExpression(init)))
        add(v.getName(), init);
    }
  }
  // Two passes so a helper that calls another helper counts too.
  for (let pass = 0; pass < 2; pass++)
    for (const b of bodies) {
      const callsLogin = AUTH_CALL.test(b.text) || [...login].some((n) => b.calls.has(n));
      if (callsLogin) login.add(b.name);
      const callsAdmin = [...admin].some((n) => b.calls.has(n));
      if ((callsLogin && ROLE_READ.test(b.text) && !EDITABLE_ROLE.test(b.text)) || callsAdmin)
        admin.add(b.name);
    }
  return { login, admin };
}

const HTTP = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
  "middleware",
  "default",
]);

/** Names of the functions a node calls (`requireUser()`, `auth.requireUser()` → requireUser). */
export function calleeNames(node: Node, beforeLine?: number): Set<string> {
  const out = new Set<string>();
  for (const c of node.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (beforeLine !== undefined && c.getStartLineNumber() > beforeLine) continue;
    const name = c.getExpression().getText().split(".").pop();
    if (name) out.add(name.replace(/\W/g, ""));
  }
  return out;
}

/** The text of a function up to (not including) `beforeLine`, or all of it. */
function textBefore(fn: Node, beforeLine?: number): string {
  if (beforeLine === undefined) return fn.getText();
  return fn
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .filter((c) => c.getStartLineNumber() <= beforeLine)
    .map((c) => c.getText())
    .join("\n");
}

/** Whether `fn` checks the login before `beforeLine` (directly or through a helper). */
export function checksLogin(fn: Node, helpers: Helpers, beforeLine?: number): boolean {
  if (AUTH_CALL.test(textBefore(fn, beforeLine))) return true;
  const calls = calleeNames(fn, beforeLine);
  return [...helpers.login, ...helpers.admin].some((n) => calls.has(n));
}

/** Whether `fn` checks the admin role on the server (directly or through a helper). */
export function checksAdmin(fn: Node, helpers: Helpers): boolean {
  const text = fn.getText();
  const calls = calleeNames(fn);
  if ([...helpers.admin].some((n) => calls.has(n))) return true;
  return AUTH_CALL.test(text) && ROLE_READ.test(text) && !EDITABLE_ROLE.test(text);
}

/** Whether a whole file checks the admin role on the server (a layout or page body). */
export function fileChecksAdmin(sf: SourceFile, helpers: Helpers): boolean {
  const text = sf.getFullText();
  if (/^\s*["']use client["']/.test(text)) return false;
  const calls = calleeNames(sf);
  if ([...helpers.admin].some((n) => calls.has(n))) return true;
  return AUTH_CALL.test(text) && ROLE_READ.test(text) && !EDITABLE_ROLE.test(text);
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

/** The middleware file, if it checks a session (protection that may cover routes). */
export function middlewareChecksLogin(code: CodeModel, helpers: Helpers): boolean {
  for (const p of ["middleware.ts", "middleware.js", "src/middleware.ts", "src/middleware.js"]) {
    const sf = code.files.get(p);
    if (sf && checksLogin(sf, helpers)) return true;
  }
  return false;
}
