/**
 * Small, exact edits to the project's code for `fix --patch`: find the handler a finding names,
 * add statements at its start, add an import. Each edit works on a fresh in-memory copy of the
 * file (never the scan's shared model) and returns the new text; the patch carries the change.
 */
import { posix } from "node:path";
import {
  Node,
  Project,
  SyntaxKind,
  type ArrowFunction,
  type Block,
  type FunctionDeclaration,
  type FunctionExpression,
  type SourceFile,
} from "ts-morph";
import type { FileEdit } from "./diff.js";

export type Fn = ArrowFunction | FunctionDeclaration | FunctionExpression;

export function parse(path: string, text: string): SourceFile {
  return new Project({
    useInMemoryFileSystem: true,
    skipLoadingLibFiles: true,
    compilerOptions: { allowJs: true, jsx: 1 },
  }).createSourceFile(`/${path}`, text, { overwrite: true });
}

const isFn = (n: Node): n is Fn =>
  Node.isArrowFunction(n) || Node.isFunctionDeclaration(n) || Node.isFunctionExpression(n);

/** The callback given to Deno.serve (a Supabase edge function's handler). */
export function denoHandler(sf: SourceFile): Fn | null {
  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (call.getExpression().getText() !== "Deno.serve") continue;
    const fn = call.getArguments().find(isFn);
    if (fn) return fn;
  }
  return null;
}

/** An exported function by name (`export async function POST`, `export const POST = async () =>`). */
export function exportedFn(sf: SourceFile, name: string): Fn | null {
  const decl = sf.getFunction(name);
  if (decl?.isExported()) return decl;
  const v = sf.getVariableDeclaration(name);
  const init = v?.getInitializer();
  if (v?.isExported() && init && isFn(init)) return init;
  if (name === "default") {
    const d = sf.getDefaultExportSymbol()?.getDeclarations()[0];
    const fn = d && Node.isExportAssignment(d) ? d.getExpression() : d;
    if (fn && isFn(fn)) return fn;
  }
  return null;
}

/** The outermost function containing a line (the handler a finding points into). */
export function fnAtLine(sf: SourceFile, line: number): Fn | null {
  const all = sf.getDescendants().filter(isFn);
  const containing = all.filter(
    (f) => f.getStartLineNumber() <= line && f.getEndLineNumber() >= line,
  );
  return containing.sort((a, b) => a.getStart() - b.getStart())[0] ?? null;
}

export function bodyOf(fn: Fn): Block | null {
  const b = fn.getBody();
  return b && Node.isBlock(b) ? b : null;
}

/** The handler's first parameter name (the request), or null. */
export function firstParam(fn: Fn): string | null {
  const p = fn.getParameters()[0];
  return p ? p.getName() : null;
}

/** Inserts statements at the start of the body, after an OPTIONS preflight return if there is one. */
export function insertAtStart(fn: Fn, statements: string): boolean {
  const body = bodyOf(fn);
  if (!body) return false;
  const first = body.getStatements()[0];
  const skip =
    first && /OPTIONS/.test(first.getText()) && /\breturn\b/.test(first.getText()) ? 1 : 0;
  body.insertStatements(skip, statements);
  return true;
}

/** Makes sure `name` is imported from `spec`; returns the local name to use (aliased on a clash). */
export function ensureImport(
  sf: SourceFile,
  name: string,
  spec: string,
  isDefault = false,
): string {
  for (const d of sf.getImportDeclarations()) {
    if (d.getModuleSpecifierValue() !== spec) continue;
    if (isDefault && d.getDefaultImport()) return d.getDefaultImport()?.getText() ?? name;
    const n = d.getNamedImports().find((x) => x.getName() === name);
    if (n) return n.getAliasNode()?.getText() ?? name;
  }
  const taken = new Set(sf.getDescendantsOfKind(SyntaxKind.Identifier).map((i) => i.getText()));
  const local = taken.has(name) ? `himaya${name.charAt(0).toUpperCase()}${name.slice(1)}` : name;
  const existing = sf
    .getImportDeclarations()
    .find((d) => d.getModuleSpecifierValue() === spec && !d.isTypeOnly());
  if (existing && !isDefault)
    existing.addNamedImport(local === name ? name : { name, alias: local });
  else
    sf.insertImportDeclaration(sf.getImportDeclarations().length, {
      ...(isDefault
        ? { defaultImport: local }
        : { namedImports: [local === name ? name : { name, alias: local }] }),
      moduleSpecifier: spec,
    });
  return local;
}

/** A relative import from one project file to another (with `.ts` for Deno-style code). */
export function relSpec(from: string, to: string, deno: boolean): string {
  let rel = posix.relative(posix.dirname(from) || ".", to);
  if (!rel.startsWith(".")) rel = `./${rel}`;
  return deno ? rel : rel.replace(/\.(t|j)sx?$/, "");
}

export const isDeno = (path: string) => path.startsWith("supabase/functions/");

/** Where helper files go: src/lib when the app keeps its code under src/, lib otherwise. */
export function libDir(paths: Iterable<string>): string {
  for (const p of paths) if (/^src\/(app|lib|pages)\//.test(p)) return "src/lib/himaya";
  return "lib/himaya";
}

// ---------- the helper files fixes add ----------

export const SECURITY_HELPER = `/**
 * Added by Himaya. Logging that never writes secrets or personal details, and security events
 * the owner can watch for (HARD-05, HARD-07). Values under sensitive keys are replaced.
 */
const SENSITIVE =
  /(pass(word)?|secret|token|key|auth|cookie|session|email|phone|contact|mobile|address|card|cvv|vpa|upi|iban|account|otp|code|name|notes)/i;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[cut]";
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>))
      out[k] = SENSITIVE.test(k) ? "[redacted]" : redact(v, depth + 1);
    return out;
  }
  if (typeof value === "string" && /@|\\d{6,}/.test(value)) return "[redacted]";
  return typeof value === "string" ? value.slice(0, 200) : value;
}

export function logSafe(label: string, value?: unknown): void {
  console.info(label, value === undefined ? "" : JSON.stringify(redact(value)));
}

/** One line per security event (a refused login, a bad signature): IDs only, never secrets. */
export function securityEvent(type: string, details: Record<string, unknown> = {}): void {
  console.warn(\`security:\${type}\`, JSON.stringify(redact(details)));
}
`;

export const RATE_LIMIT_HELPER = `/**
 * Added by Himaya (HARD-02, AI-01). A small in-memory limiter: it counts per server process, so an
 * app running on several servers should move this to a shared store (Redis, Upstash, a database
 * table) before relying on it.
 */
const hits = new Map<string, number[]>();

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => t > now - windowMs);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 10_000) for (const k of hits.keys()) if (hits.delete(k) && hits.size < 5_000) break;
  return recent.length <= limit;
}

export function clientIp(req: Request): string {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
}
`;

/** Adds a helper file once (an existing file of the same name is left alone). */
export function helperFile(
  text: (path: string) => string | null,
  path: string,
  body: string,
): FileEdit | null {
  return text(path) === null ? { path, before: null, after: body } : null;
}
