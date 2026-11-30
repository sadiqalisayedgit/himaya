/**
 * Shared by the fixes whose proofs run the app's own handlers: finding the handler behind a finding,
 * a sample request body that passes the handler's own validation, the project's server-side
 * Supabase client, and the helper files a fix adds.
 */
import { Node, SyntaxKind } from "ts-morph";
import type { Finding } from "../engine/finding.js";
import type { RouteHandler } from "../engine/code.js";
import { serverFunctions } from "../packs/nextjs/checks/access.js";
import type { Tree } from "../proofs/tree.js";
import type { Json } from "../proofs/types.js";
import { USERS } from "../proofs/code.js";
import type { FileEdit } from "./diff.js";
import {
  helperFile,
  isDeno,
  libDir,
  parse,
  RATE_LIMIT_HELPER,
  relSpec,
  SECURITY_HELPER,
} from "./code-edit.js";

export type HandlerRef = {
  file: string;
  method: string;
  kind: "route" | "edge" | "action" | "page";
};

export const obj = (v: Json | undefined): Record<string, Json> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? v : {};
export const arr = (v: Json | undefined): Json[] => (Array.isArray(v) ? v : []);
export const str = (v: Json | undefined): string => (typeof v === "string" ? v : "");

/** The server function a finding points into. */
export function handlerOf(tree: Tree, f: Finding): RouteHandler | null {
  const all = serverFunctions(tree.ctx.code()).filter((h) => h.file === f.location.file);
  return (
    all.find((h) => h.line === f.location.line) ??
    all.find(
      (h) =>
        h.fn.getStartLineNumber() <= f.location.line && h.fn.getEndLineNumber() >= f.location.line,
    ) ??
    null
  );
}

export function refOf(h: RouteHandler): HandlerRef {
  const kind = isDeno(h.file)
    ? "edge"
    : h.method.startsWith("action:")
      ? "action"
      : h.method === "PAGE"
        ? "page"
        : "route";
  return {
    file: h.file,
    method: kind === "action" ? h.method.slice("action:".length) : h.method,
    kind,
  };
}

export const readRef = (v: Json | undefined): HandlerRef => {
  const o = obj(v);
  const kind = str(o.kind);
  return {
    file: str(o.file),
    method: str(o.method),
    kind: kind === "edge" || kind === "action" || kind === "page" ? kind : "route",
  };
};

export const refJson = (r: HandlerRef): Json => ({ file: r.file, method: r.method, kind: r.kind });

/** A value that passes a zod field as written (`z.string().uuid()`, `z.enum([...])`…). */
function sampleFor(field: string): Json {
  if (/\.uuid\(/.test(field)) return "00000000-0000-4000-8000-000000000001";
  const e = /z\.enum\(\s*\[\s*["']([^"']+)["']/.exec(field);
  if (e?.[1]) return e[1];
  if (/\.email\(/.test(field)) return USERS.a.email;
  if (/\.url\(/.test(field)) return "https://example.com/article";
  if (/z\.(coerce\.)?number\(/.test(field)) return 1;
  if (/z\.boolean\(/.test(field)) return true;
  if (/z\.array\(/.test(field)) return [];
  if (/z\.object\(/.test(field)) return {};
  return "Himaya test";
}

/**
 * A body the handler accepts: from its zod schema when it has one, else from the fields it reads
 * out of the JSON (`const { email, code } = await req.json()`), else an empty object.
 */
export function sampleBody(tree: Tree, file: string): Record<string, Json> {
  const text = tree.text(file) ?? "";
  const sf = parse(file, text);
  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (call.getExpression().getText() !== "z.object") continue;
    const shape = call.getArguments()[0];
    if (!shape || !Node.isObjectLiteralExpression(shape)) continue;
    const out: Record<string, Json> = {};
    for (const p of shape.getProperties())
      if (Node.isPropertyAssignment(p))
        out[p.getName()] = sampleFor(p.getInitializer()?.getText() ?? "");
    return out;
  }
  const out: Record<string, Json> = {};
  for (const d of sf.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const init = d.getInitializer()?.getText() ?? "";
    if (!/\.json\(\)/.test(init)) continue;
    const name = d.getNameNode();
    if (Node.isObjectBindingPattern(name))
      for (const el of name.getElements()) {
        const key = el.getPropertyNameNode()?.getText() ?? el.getName();
        out[key] = /email/i.test(key)
          ? USERS.a.email
          : /amount|price|total|qty|quantity/i.test(key)
            ? 1
            : /messages/.test(key)
              ? [{ role: "user", content: "Hello" }]
              : "Himaya test";
      }
  }
  return out;
}

/** The project's own server-side Supabase client helper (`createClient` built on createServerClient). */
export function serverClient(tree: Tree): { file: string; name: string } | null {
  const code = tree.ctx.code();
  for (const [file, sf] of code.files) {
    if (code.clientReachable.has(file) || isDeno(file)) continue;
    if (!/createServerClient\s*\(/.test(sf.getFullText())) continue;
    const fn = sf.getFunctions().find((f) => f.isExported());
    const name = fn?.getName();
    if (name) return { file, name };
  }
  return null;
}

/** The module that exports the service-role (admin) client, and its name. */
export function adminClient(tree: Tree): { file: string; name: string } | null {
  for (const [file, sf] of tree.ctx.code().files) {
    if (isDeno(file)) continue;
    for (const v of sf.getVariableDeclarations())
      if (v.isExported() && /SERVICE_ROLE|SECRET_KEY/.test(v.getInitializer()?.getText() ?? ""))
        return { file, name: v.getName() };
  }
  return null;
}

/** Helper files a fix uses: written once, imported relative to the edited file. */
export function helpers(
  tree: Tree,
  text: (p: string) => string | null,
  forFile: string,
): { security: string; rateLimit: string; edits: FileEdit[] } {
  const deno = isDeno(forFile);
  const dir = deno ? "supabase/functions/_shared" : libDir(tree.ctx.code().files.keys());
  const security = `${dir}/${deno ? "himaya-security.ts" : "security.ts"}`;
  const rate = `${dir}/${deno ? "himaya-rate-limit.ts" : "rate-limit.ts"}`;
  const edits = [
    helperFile(text, security, SECURITY_HELPER),
    helperFile(text, rate, RATE_LIMIT_HELPER),
  ].filter((e): e is FileEdit => e !== null);
  return {
    security: relSpec(forFile, security, deno),
    rateLimit: relSpec(forFile, rate, deno),
    edits,
  };
}
