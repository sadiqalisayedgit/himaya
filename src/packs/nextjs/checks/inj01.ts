/**
 * INJ-01 · User input reaches SQL, raw HTML, shell or a request the server sends. See docs/CHECKS.md.
 * Follows request values (the request, a server action's arguments, body, params, search params,
 * form data, headers, cookies) within each server entry point, and one call deep into the
 * project's own functions, into dangerous places: PostgREST filter strings and raw SQL, raw HTML,
 * shell and code evaluation, fetches whose host the user chooses (link previews, "import from
 * URL", webhooks), and file paths. Static: nothing here runs code.
 */
import { Node, SyntaxKind } from "ts-morph";
import type { Check } from "../../../engine/packs.js";
import type { Finding } from "../../../engine/finding.js";
import type { CodeModel } from "../../../engine/project.js";
import { makeFinding } from "../../../engine/make-finding.js";
import {
  isRequestSource,
  requestTaint,
  stripComments,
  supabaseChains,
  taintIn,
} from "../../../engine/code.js";
import { copyFor } from "../../../copy/checks.js";
import { authHelpers, checksLogin, resolveCall } from "../auth.js";
import { serverFunctions } from "./access.js";
import {
  FILTER_TEXT_HELPER,
  PUBLIC_URL_HELPER,
  hasHimayaGuard,
} from "../../../engine/himaya-guards.js";

const escapeRe = (s: string) => s.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");

/** Every `${…}` in a filter's text goes through Himaya's escaper. */
function allEscaped(argText: string): boolean {
  const holes = [...argText.matchAll(/\$\{([^}]*)\}/g)].map((m) => m[1] ?? "");
  return holes.length > 0 && holes.every((h) => /^\s*himayaFilterText\(/.test(h));
}

/** The fetch is refused unless `if (!himayaPublicUrl(<the same address>))` comes first. */
function publicOnly(fnText: string, argText: string): boolean {
  return new RegExp(
    `if\\s*\\(\\s*!himayaPublicUrl\\(\\s*${escapeRe(argText.trim())}\\s*\\)\\s*\\)`,
  ).test(fnText);
}

export type Kind = "query" | "html" | "shell" | "fetch" | "file";
export type Sink = { kind: Kind; node: Node; args: Node[] };
type Tainted = (expr: Node | undefined) => boolean;

const SQL_TEXT_CALL = /(^|\.)(query|execute|raw)$/;
/** Calls that take raw SQL by design: any request value in any argument is the problem. */
const SQL_UNSAFE_CALL = /(^|\.)(unsafe|\$queryRawUnsafe|\$executeRawUnsafe|\w+Unsafe)$/;
const SHELL_CALL = /(^|\.)(exec|execSync|spawn|spawnSync|execFile|execFileSync|fork)$/;
const VM_CALL = /(^|\.)(runInNewContext|runInThisContext|runInContext|compileFunction)$/;
const FETCH_CALL =
  /^(fetch|axios|axios\.(get|post|put|patch|delete|request)|got|ky|request|undici\.request|http\.get|https\.get)$/;
const FILE_CALL =
  /(^|\.)(readFile|readFileSync|createReadStream|createWriteStream|writeFile|writeFileSync|appendFile|unlink|unlinkSync|rm|rmSync|readdir|stat|open|sendFile)$/;
const SQL_WORDS = /\b(select|insert|update|delete|where|from|drop|union)\b/i;
/** PostgREST filter operators whose value is raw filter syntax. */
const RAW_OPERATORS = new Set(["in", "or"]);

export const SINK_SAYS: Record<Kind, string> = {
  query: "your database query",
  html: "your web page",
  shell: "a command on your server",
  fetch: "a request your server makes",
  file: "a file path on your server",
};

const isText = (n: Node) => Node.isStringLiteral(n) || Node.isNoSubstitutionTemplateLiteral(n);
const isBuilt = (n: Node) =>
  Node.isTemplateExpression(n) ||
  (Node.isBinaryExpression(n) && n.getOperatorToken().getKind() === SyntaxKind.PlusToken);

export function sinksIn(fn: Node, chains: ReturnType<typeof supabaseChains>): Sink[] {
  const out: Sink[] = [];
  // Shell and vm calls only count in files that import them (a RegExp's .exec isn't a shell).
  const shellImported = /["'](node:)?(child_process|vm)["']/.test(fn.getSourceFile().getFullText());
  for (const ch of chains) {
    if (ch.node.getPos() < fn.getPos() || ch.node.getEnd() > fn.getEnd()) continue;
    for (const op of ch.ops) {
      const last = op.args[op.args.length - 1];
      if (op.name === "or" && op.args[0])
        out.push({ kind: "query", node: op.call, args: [op.args[0]] });
      else if ((op.name === "filter" || op.name === "not") && op.args.length >= 3) {
        // The value is raw filter syntax only for in/or, or when the operator itself comes from the request.
        const operator = op.args[1];
        const raw =
          operator && isText(operator) && RAW_OPERATORS.has(operator.getText().slice(1, -1));
        const args = [operator, ...(raw && last ? [last] : [])].filter((a): a is Node => !!a);
        out.push({ kind: "query", node: op.call, args });
      } else if (op.name === "textSearch" && last && isBuilt(last))
        out.push({ kind: "query", node: op.call, args: [last] });
    }
  }
  for (const call of fn.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const name = call.getExpression().getText();
    const args = call.getArguments();
    const first = args[0];
    if (!first) continue;
    if (SQL_UNSAFE_CALL.test(name)) out.push({ kind: "query", node: call, args });
    else if (SQL_TEXT_CALL.test(name) && isBuilt(first))
      out.push({ kind: "query", node: call, args: [first] });
    else if (/(^|\.)rpc$/.test(name)) {
      // A database function handed SQL text built in code ("exec_sql").
      const built = (args[1]?.getDescendants() ?? []).filter(
        (d) => isBuilt(d) && SQL_WORDS.test(d.getText()),
      );
      if (built.length) out.push({ kind: "query", node: call, args: built });
    } else if (
      /^(eval|Function)$/.test(name) ||
      (shellImported && (SHELL_CALL.test(name) || VM_CALL.test(name)))
    )
      out.push({ kind: "shell", node: call, args });
    else if (FETCH_CALL.test(name)) out.push({ kind: "fetch", node: call, args: [first] });
    else if (FILE_CALL.test(name) && !/^(JSON|path|url)\./.test(name))
      out.push({ kind: "file", node: call, args: [first] });
    else if (/^document\.write(ln)?$/.test(name))
      out.push({ kind: "html", node: call, args: [first] });
  }
  for (const n of fn.getDescendantsOfKind(SyntaxKind.NewExpression))
    if (n.getExpression().getText() === "Function")
      out.push({ kind: "shell", node: n, args: n.getArguments() });
  for (const attr of fn.getDescendantsOfKind(SyntaxKind.JsxAttribute))
    if (attr.getNameNode().getText() === "dangerouslySetInnerHTML") {
      const init = attr.getInitializer();
      if (init) out.push({ kind: "html", node: attr, args: [init] });
    }
  for (const b of fn.getDescendantsOfKind(SyntaxKind.BinaryExpression))
    if (
      b.getOperatorToken().getKind() === SyntaxKind.EqualsToken &&
      /\.(innerHTML|outerHTML)$/.test(b.getLeft().getText())
    )
      out.push({ kind: "html", node: b, args: [b.getRight()] });
  return out;
}

/** The request's own address, used as a base URL: the app's own origin, not the user's choice. */
const OWN_ORIGIN = /^(req|request)\.(url|nextUrl(\.origin)?)$|^(req|request)\.nextUrl\.origin$/;

/** Whether the user chooses where a fetch goes (scheme or host), not just a path or query on a fixed host. */
export function hostTainted(fn: Node, arg: Node, tainted: Tainted, depth = 0): boolean {
  if (depth > 4) return tainted(arg);
  if (isText(arg)) return false;
  const fixedStart = (text: string) =>
    /^[a-z][\w+.-]*:\/\/[^/?#]+[/?#]/i.test(text) || /^\/(?!\/)/.test(text);
  if (Node.isTemplateExpression(arg)) {
    const head = arg.getHead().getLiteralText();
    // A host must be followed by "/", "?" or "#" in the fixed text: "https://api.x.com${v}" lets
    // v add "@elsewhere" and change the host.
    if (fixedStart(head)) return false;
    return tainted(arg);
  }
  if (Node.isBinaryExpression(arg) && arg.getOperatorToken().getKind() === SyntaxKind.PlusToken) {
    let left: Node = arg;
    while (Node.isBinaryExpression(left)) left = left.getLeft();
    if (isText(left) && fixedStart(left.getText().slice(1, -1))) return false;
    return tainted(arg);
  }
  if (Node.isNewExpression(arg) && arg.getExpression().getText() === "URL") {
    const [path, base] = arg.getArguments();
    if (!path) return false;
    if (isText(path)) {
      const p = path.getText().slice(1, -1);
      if (/^[a-z][\w+.-]*:/i.test(p) || p.startsWith("//")) return false; // the literal names the host
      return base
        ? !OWN_ORIGIN.test(base.getText()) && hostTainted(fn, base, tainted, depth + 1)
        : false;
    }
    return (
      tainted(path) ||
      (base ? !OWN_ORIGIN.test(base.getText()) && hostTainted(fn, base, tainted, depth + 1) : false)
    );
  }
  if (Node.isIdentifier(arg)) {
    const decl = fn
      .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
      .find((d) => d.getName() === arg.getText());
    const init = decl?.getInitializer();
    if (init) return hostTainted(fn, init, tainted, depth + 1);
  }
  if (Node.isAwaitExpression(arg)) return hostTainted(fn, arg.getExpression(), tainted, depth + 1);
  return tainted(arg);
}

/**
 * The guard that makes a sink safe, read from the function around it. Himaya's own helpers count
 * only when the file holds them exactly as Himaya writes them (engine/himaya-guards.ts).
 */
export function guarded(kind: Kind, rawFnText: string, rawArgText: string, fileText = ""): boolean {
  // A guard named only in a comment ("// TODO DOMPurify") guards nothing.
  const fnText = stripComments(rawFnText);
  const argText = stripComments(rawArgText);
  if (kind === "query" && hasHimayaGuard(fileText, FILTER_TEXT_HELPER) && allEscaped(argText))
    return true;
  if (
    kind === "fetch" &&
    hasHimayaGuard(fileText, PUBLIC_URL_HELPER) &&
    publicOnly(fnText, argText)
  )
    return true;
  if (kind === "html")
    return /DOMPurify|sanitize(Html)?\(|sanitizeHtml|escapeHtml|xss\(/.test(argText + fnText);
  if (kind === "fetch")
    return /(ALLOWED|allow(ed)?_?hosts?|allowlist|whitelist)\w*\.(has|includes)\(|\.(has|includes)\(\s*\w+\.(hostname|host|origin)\s*\)/i.test(
      fnText,
    );
  if (kind === "file")
    return (
      /\.startsWith\(\s*\w*(root|base|dir|folder)\w*/i.test(fnText) &&
      /resolve\(|normalize\(/.test(fnText)
    );
  return false;
}

/** A value narrowed directly by a strict parser: a number, an enum member, a UUID, a boolean. */
const STRICT =
  /^(await\s+)?(Number|parseInt|parseFloat|Boolean)\(|^(await\s+)?z\.(enum\(|number\(|coerce\.number\(|boolean\(|string\(\)\.uuid\(\))/;

function narrowed(fn: Node, arg: Node): boolean {
  const ids = [arg, ...arg.getDescendants()].filter(Node.isIdentifier).map((i) => i.getText());
  const decls = fn
    .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
    .filter((d) => ids.includes(d.getName()));
  if (Node.isIdentifier(arg) || decls.length) {
    const init = (d: (typeof decls)[number]) => d.getInitializer()?.getText() ?? "";
    return (
      decls.length > 0 && decls.every((d) => STRICT.test(init(d)) && !/z\.object\(/.test(init(d)))
    );
  }
  return STRICT.test(arg.getText());
}

type Hit = { file: string; node: Node; kind: Kind };

/** Sinks in `fn` that a tainted value reaches. */
function hitsIn(
  file: string,
  fn: Node,
  tainted: Tainted,
  chains: ReturnType<typeof supabaseChains>,
): Hit[] {
  const fnText = fn.getText();
  const out: Hit[] = [];
  for (const s of sinksIn(fn, chains)) {
    const reach = s.args.filter((a) =>
      s.kind === "fetch" ? hostTainted(fn, a, tainted) : tainted(a) && !narrowed(fn, a),
    );
    const argText = reach.map((a) => a.getText()).join(" ");
    if (!reach.length || guarded(s.kind, fnText, argText, fn.getSourceFile().getFullText()))
      continue;
    out.push({ file, node: s.node, kind: s.kind });
  }
  return out;
}

const FN = (n: Node | undefined) =>
  !!n && (Node.isFunctionDeclaration(n) || Node.isArrowFunction(n) || Node.isFunctionExpression(n));

/** One call deep: project functions the entry point hands a request value to, with those parameters tainted. */
function calleeHits(code: CodeModel, fn: Node, tainted: Tainted): Hit[] {
  const out: Hit[] = [];
  const seen = new Set<string>();
  for (const call of fn.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const args = call.getArguments();
    const hot = args.map((a) => tainted(a));
    if (!hot.some(Boolean)) continue;
    const key = resolveCall(code, call);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const [file = "", name = ""] = key.split("#");
    const sf = code.files.get(file);
    const decl = sf?.getFunction(name) ?? sf?.getVariableDeclaration(name)?.getInitializer();
    if (!sf || !decl || !FN(decl) || decl === fn) continue;
    if (!(
      Node.isFunctionDeclaration(decl) ||
      Node.isArrowFunction(decl) ||
      Node.isFunctionExpression(decl)
    ))
      continue;
    const seed = decl.getParameters().flatMap((p, i) => {
      if (!hot[i]) return [];
      const n = p.getNameNode();
      return Node.isIdentifier(n)
        ? [n.getText()]
        : n.getDescendantsOfKind(SyntaxKind.BindingElement).map((b) => b.getName());
    });
    out.push(...hitsIn(file, decl, taintIn(decl, isRequestSource, seed), supabaseChains(file, sf)));
  }
  return out;
}

export const inj01: Check = {
  id: "INJ-01",
  run(ctx) {
    const code = ctx.code();
    const helpers = authHelpers(code);
    const c = copyFor("INJ-01");
    const out: Finding[] = [];
    const reported = new Set<string>();
    for (const h of serverFunctions(code)) {
      const sf = code.files.get(h.file);
      if (!sf) continue;
      const tainted = requestTaint(h);
      const hits = [
        ...hitsIn(h.file, h.fn, tainted, supabaseChains(h.file, sf)),
        ...calleeHits(code, h.fn, tainted),
      ];
      const loggedIn = checksLogin(code, helpers, h.fn);
      for (const hit of hits) {
        const line = hit.node.getStartLineNumber();
        const key = `${hit.file}:${line}:${hit.kind}`;
        if (reported.has(key)) continue;
        reported.add(key);
        const dangerous = hit.kind === "query" || hit.kind === "shell";
        const via = hit.file === h.file ? "" : ` (called from ${h.file})`;
        out.push(
          makeFinding(ctx, {
            checkId: "INJ-01",
            pack: "nextjs",
            tracks: ["TT-02"],
            file: hit.file,
            line,
            anchor: `${h.method}:${hit.kind}:${hit.file === h.file ? line : hit.file}`,
            title: c.says(SINK_SAYS[hit.kind]),
            explanation: c.explain(
              `${hit.file}${via} passes request text into ${SINK_SAYS[hit.kind]}`,
            ),
            evidence: hit.node.getText().split("\n").join(" ").slice(0, 160),
            exposure: loggedIn ? "authenticated" : "public",
            touches: hit.kind === "query" ? ["personal-data"] : [],
            ...(dangerous && !loggedIn
              ? {
                  severity: "critical" as const,
                  severityReason: "anyone can reach it without logging in",
                }
              : {}),
          }),
        );
      }
    }
    return out;
  },
};
