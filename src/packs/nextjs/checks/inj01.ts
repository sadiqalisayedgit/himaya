/**
 * INJ-01 · User input reaches SQL, raw HTML, shell or a request the server sends. See docs/CHECKS.md.
 * Follows request values (the request, a server action's arguments, body, params, search params,
 * form data, headers, cookies) within each server entry point, and one call deep into the
 * project's own functions, into dangerous places: PostgREST filter strings and raw SQL, raw HTML,
 * shell and code evaluation, fetches whose host the user chooses (link previews, "import from
 * URL", webhooks), and file paths. Static: nothing here runs code.
 */
import { Node, SyntaxKind, VariableDeclarationKind } from "ts-morph";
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
import { copyFor, INJ_TEXT } from "../../../copy/checks.js";
import type { ScanContext } from "../../../engine/context.js";
import { ownerColumns, pinsOwner, staffOnlyGate } from "../../supabase/sql.js";
import { authHelpers, checksLogin, resolveCall } from "../auth.js";
import { adminFiles, serverFunctions } from "./access.js";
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

/** How a runner treats its arguments: a whole shell command, or a program with its own arguments. */
type RunnerKind = "shell" | "program";

/** Local names imported from a module (exec imported as run from the child-process module). */
function importedNames(file: Node, module: RegExp): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of file.getDescendantsOfKind(SyntaxKind.ImportDeclaration)) {
    if (!module.test(d.getModuleSpecifierValue())) continue;
    for (const n of d.getNamedImports())
      out.set(n.getAliasNode()?.getText() ?? n.getName(), n.getName());
  }
  return out;
}

const kindOf = (original: string): RunnerKind | null =>
  /^(exec|execSync)$/.test(original)
    ? "shell"
    : /^(execFile|execFileSync|spawn|spawnSync|fork)$/.test(original)
      ? "program"
      : null;

/**
 * Command runners in a file under any name: child_process functions imported under another name,
 * shelljs's exec, and wrapped ones (`const run = promisify(exec)`, `util.promisify(cp.execFile)`,
 * a promisify imported under another name, or the exec from a required child-process module).
 */
const runnerCache = new WeakMap<Node, Map<string, RunnerKind>>();
function runnersIn(file: Node): Map<string, RunnerKind> {
  const cached = runnerCache.get(file);
  if (cached) return cached;
  const out = new Map<string, RunnerKind>();
  runnerCache.set(file, out);
  const cp = importedNames(file, /^(node:)?child_process$/);
  for (const [local, original] of cp) {
    const k = kindOf(original);
    if (k && local !== original) out.set(local, k);
  }
  for (const [local, original] of importedNames(file, /^shelljs$/))
    if (original === "exec") out.set(local, "shell");
  const promisifyNames = new Set(["promisify"]);
  for (const [local, original] of importedNames(file, /^(node:)?util$/))
    if (original === "promisify") promisifyNames.add(local);
  for (const d of file.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const init = d.getInitializer();
    if (!init || !Node.isCallExpression(init)) continue;
    const callee = init.getExpression().getText();
    const name = callee.split(".").pop() ?? "";
    if (!promisifyNames.has(name) && !/(^|\.)promisify$/.test(callee)) continue;
    const target = init.getArguments()[0]?.getText() ?? "";
    const last = target.split(".").pop() ?? "";
    const k = kindOf(cp.get(last) ?? last) ?? out.get(last) ?? null;
    if (k) out.set(d.getName(), k);
  }
  return out;
}

/** The arguments of a runner call that can change what runs. */
function runnerArgs(kind: RunnerKind, args: Node[]): Node[] {
  if (kind === "shell") return args;
  // A program and its own arguments: only the program matters, unless a shell is asked for.
  const shellOn = args.some(
    (a) => Node.isObjectLiteralExpression(a) && /\bshell\s*:\s*(true|["'`])/.test(a.getText()),
  );
  return shellOn ? args : args.slice(0, 1);
}

/** `sh -c <text>` (or bash, zsh, /bin/sh, -lc…) through Deno.Command, Bun.spawn or spawn. */
function shellDashC(n: Node): Node | null {
  if (!Node.isCallExpression(n) && !Node.isNewExpression(n)) return null;
  const callee = n.getExpression().getText();
  if (
    !/^(Deno\.Command|Bun\.spawn|Bun\.spawnSync|spawn|spawnSync|\w+\.spawn|\w+\.spawnSync)$/.test(
      callee,
    )
  )
    return null;
  const args = n.getArguments();
  const list = args.flatMap((a) =>
    Node.isArrayLiteralExpression(a)
      ? a.getElements()
      : Node.isObjectLiteralExpression(a)
        ? a.getDescendantsOfKind(SyntaxKind.ArrayLiteralExpression).flatMap((x) => x.getElements())
        : [a],
  );
  if (!list.some((a) => /^["'`](\/(usr\/)?bin\/)?(ba|z|da)?sh["'`]$/.test(a.getText())))
    return null;
  const i = list.findIndex((a) => /^["'`]-[a-z]*c["'`]$/.test(a.getText()));
  return i >= 0 ? (list[i + 1] ?? null) : null;
}

export function sinksIn(fn: Node, chains: ReturnType<typeof supabaseChains>): Sink[] {
  const out: Sink[] = [];
  const fileText = fn.getSourceFile().getFullText();
  // Shell and vm calls only count in files that import them (a RegExp's .exec isn't a shell).
  const shellImported = /["'](node:)?(child_process|vm)["']/.test(fileText);
  const runners = runnersIn(fn.getSourceFile());
  const shelljs = /["']shelljs["']/.test(fileText);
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
    } else if (shellDashC(call)) {
      const c = shellDashC(call);
      if (c) out.push({ kind: "shell", node: call, args: [c] });
    } else if (runners.has(name)) {
      out.push({ kind: "shell", node: call, args: runnerArgs(runners.get(name) ?? "shell", args) });
    } else if (shellImported && SHELL_CALL.test(name)) {
      const k = kindOf(name.split(".").pop() ?? "") ?? "shell";
      out.push({ kind: "shell", node: call, args: runnerArgs(k, args) });
    } else if (
      /^(eval|Function)$/.test(name) ||
      (shellImported && VM_CALL.test(name)) ||
      (shelljs && /^(shell|sh|shelljs)\.exec$/.test(name))
    )
      out.push({ kind: "shell", node: call, args });
    else if (FETCH_CALL.test(name)) out.push({ kind: "fetch", node: call, args: [first] });
    else if (FILE_CALL.test(name) && !/^(JSON|path|url)\./.test(name))
      out.push({ kind: "file", node: call, args: [first] });
    else if (/^document\.write(ln)?$/.test(name))
      out.push({ kind: "html", node: call, args: [first] });
  }
  for (const n of fn.getDescendantsOfKind(SyntaxKind.NewExpression)) {
    if (n.getExpression().getText() === "Function")
      out.push({ kind: "shell", node: n, args: n.getArguments() });
    const dashC = shellDashC(n);
    if (dashC) out.push({ kind: "shell", node: n, args: [dashC] });
  }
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
      (/\.startsWith\(\s*\w*(root|base|dir|folder)\w*/i.test(fnText) &&
        /resolve\(|normalize\(/.test(fnText)) ||
      dotDotAndPrefix(fnText, argText)
    );
  return false;
}

/**
 * A relative path refused when it holds `..` and when it doesn't start with a fixed folder, in an
 * `if` that throws or returns, before it is joined into the path that is read. Both are needed: a
 * prefix alone lets `skills/../../` out, and refusing `..` alone lets an absolute path through.
 */
function dotDotAndPrefix(fnText: string, argText: string): boolean {
  // A decoded path can carry an encoded `..` past the check.
  if (/decodeURI(Component)?\s*\(|unescape\s*\(/.test(fnText)) return false;
  for (const m of fnText.matchAll(/\b(\w+)\.includes\(\s*["'`]\.\.["'`]\s*\)/g)) {
    const v = m[1] ?? "";
    // Each check in an `if` that throws or returns, joined only by `||` (an `&&` lets one side pass).
    const ifWith = (test: string) =>
      [...fnText.matchAll(/if\s*\(([^{;]*)\)\s*\{?\s*(throw|return)\b/g)].some(
        (c) => new RegExp(test).test(c[1] ?? "") && !/&&/.test(c[1] ?? ""),
      );
    const refused = ifWith(`\\b${v}\\.includes\\(\\s*["'\`]\\.\\.["'\`]\\s*\\)`);
    // The fixed folder ends with "/", so a sibling folder ("guides-private") doesn't match.
    const prefixed = ifWith(`!\\s*${v}\\.startsWith\\(\\s*["'\`][\\w.@/-]*\\/["'\`]\\s*\\)`);
    const joined =
      new RegExp(`\\b${v}\\b`).test(argText) ||
      new RegExp(`\\b(join|resolve)\\([^;]*?\\b${v}\\b`).test(fnText);
    if (refused && prefixed && joined) return true;
  }
  return false;
}

/** A value narrowed directly by a strict parser: a number, an enum member, a UUID, a boolean. */
const STRICT =
  /^(await\s+)?(Number|parseInt|parseFloat|Boolean)\(|^(await\s+)?z\.(enum\(|number\(|coerce\.number\(|boolean\(|string\(\)\.uuid\(\))/;

/**
 * `.replace(/[^a-z0-9]/g, "")`: an allow-list that keeps only letters, digits, `_`, `-` and spaces,
 * so nothing that has meaning in a query filter or in HTML survives.
 */
export function allowListReplace(call: Node): boolean {
  if (!Node.isCallExpression(call)) return false;
  const callee = call.getExpression();
  if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== "replace") return false;
  const [re, by] = call.getArguments();
  if (!re || !by || !Node.isRegularExpressionLiteral(re)) return false;
  if (!/^["'`]\s?["'`]$/.test(by.getText())) return false;
  const m = /^\/\[\^([^\]]*)\]\+?\/([a-z]*)$/.exec(re.getText());
  if (!m?.[2]?.includes("g")) return false;
  const rest = (m[1] ?? "")
    .replace(/a-z|A-Z|0-9|\\w|\\d|\\s|[_ ]/g, "")
    .replace(/^-|-$/g, "")
    .replace(/[^\p{ASCII}]/gu, "");
  return rest === "";
}

const PURE_LINKS = new Set([
  "filter",
  "slice",
  "map",
  "join",
  "trim",
  "toLowerCase",
  "toUpperCase",
  "split",
]);

/** A callback that uses nothing but its own parameters (and literals). */
function selfContained(cb: Node): boolean {
  if (!Node.isArrowFunction(cb) && !Node.isFunctionExpression(cb)) return false;
  const params = new Set(cb.getParameters().map((p) => p.getName()));
  return cb
    .getBody()
    .getDescendantsOfKind(SyntaxKind.Identifier)
    .every((i) => {
      const parent = i.getParent();
      if (Node.isPropertyAccessExpression(parent) && parent.getNameNode() === i) return true;
      if (Node.isPropertyAssignment(parent) && parent.getNameNode() === i) return true;
      return params.has(i.getText()) || ["String", "Number", "Boolean"].includes(i.getText());
    });
}

/**
 * A `const` whose value is request text cut down by an allow-list replace (directly, or on each
 * word in a `.map`), followed only by steps that add nothing from elsewhere; or one made the same
 * way from another such `const`.
 */
function allowListed(fn: Node, name: string, depth = 0): boolean {
  if (depth > 3) return false;
  const decls = fn
    .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
    .filter((d) => d.getName() === name);
  const decl = decls[0];
  const list = decl?.getVariableStatement()?.getDeclarationKind();
  if (decls.length !== 1 || !decl || list !== VariableDeclarationKind.Const) return false;
  let node = decl.getInitializer();
  const links: { name: string; call: Node; args: Node[] }[] = [];
  while (node && Node.isCallExpression(node)) {
    const callee = node.getExpression();
    // The chain starts at a plain call such as String(question).
    if (!Node.isPropertyAccessExpression(callee)) break;
    links.unshift({ name: callee.getName(), call: node, args: node.getArguments() });
    node = callee.getExpression();
  }
  if (!node || !links.length) return false;
  const cleaning = (l: (typeof links)[number]) => {
    if (allowListReplace(l.call)) return true;
    const cb = l.args[0];
    if (l.name !== "map" || !cb || !Node.isArrowFunction(cb) || !selfContained(cb)) return false;
    const body = cb.getBody();
    return allowListReplace(body);
  };
  const pure = (l: (typeof links)[number]) =>
    PURE_LINKS.has(l.name) && l.args.every((a) => Node.isLiteralExpression(a) || selfContained(a));
  const at = links.map(cleaning).lastIndexOf(true);
  if (at >= 0) return links.slice(at + 1).every(pure);
  return Node.isIdentifier(node) && links.every(pure) && allowListed(fn, node.getText(), depth + 1);
}

function narrowed(fn: Node, arg: Node, kind: Kind): boolean {
  const ids = [arg, ...arg.getDescendants()].filter(Node.isIdentifier).map((i) => i.getText());
  const decls = fn
    .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
    .filter((d) => ids.includes(d.getName()));
  // Only for query filters and HTML: in a command, a space still separates arguments.
  const listed = (name: string) => (kind === "query" || kind === "html") && allowListed(fn, name);
  if (Node.isIdentifier(arg) || decls.length) {
    const init = (d: (typeof decls)[number]) => d.getInitializer()?.getText() ?? "";
    return (
      decls.length > 0 &&
      decls.every(
        (d) => (STRICT.test(init(d)) && !/z\.object\(/.test(init(d))) || listed(d.getName()),
      )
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
      s.kind === "fetch" ? hostTainted(fn, a, tainted) : tainted(a) && !narrowed(fn, a, s.kind),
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

// ---------- Stored content shown as raw HTML (stored XSS) ----------

/** A table ordinary users can write, and whether visitors who aren't logged in can too. */
type Writable = { table: string; anon: boolean };

/**
 * Tables whose saved text one user can write and other people read: row security off, or a write
 * rule for visitors or signed-in users that isn't staff-only, plus a read rule that isn't limited
 * to the row's owner (text only its writer sees can't attack anyone else). Null when the app's
 * rules can't be seen (no migrations).
 */
async function sharedWritableTables(ctx: ScanContext): Promise<Map<string, Writable> | null> {
  const schema = await ctx.schema();
  if (!schema) return null;
  const out = new Map<string, Writable>();
  const visitorRole = (r: string) => r === "public" || r === "anon" || r === "authenticated";
  for (const t of schema.tables.filter((x) => x.schema === "public")) {
    const rules = schema.policies.filter(
      (p) => p.schema === "public" && p.table === t.name && p.permissive,
    );
    if (!t.rls) {
      out.set(t.name, { table: t.name, anon: true });
      continue;
    }
    const writes = rules.filter(
      (p) =>
        (p.cmd === "INSERT" || p.cmd === "UPDATE" || p.cmd === "ALL") &&
        p.roles.some(visitorRole) &&
        !staffOnlyGate(p.cmd === "INSERT" ? p.withCheck : (p.withCheck ?? p.qual)),
    );
    const owners = ownerColumns(t);
    const sharedRead = rules.some(
      (p) =>
        (p.cmd === "SELECT" || p.cmd === "ALL") &&
        p.roles.some(visitorRole) &&
        !pinsOwner(p.qual, owners),
    );
    if (writes.length && sharedRead)
      out.set(t.name, {
        table: t.name,
        anon: writes.some((p) => p.roles.includes("anon") || p.roles.includes("public")),
      });
  }
  return out;
}

/**
 * Without the app's rules, only tables the app's own non-admin code writes to (a comment box, a
 * profile form) count, at a lower rating.
 */
function writtenByAppCode(code: CodeModel, table: string, admin: Set<string>): boolean {
  for (const [file, sf] of code.files) {
    if (admin.has(file)) continue;
    if (
      supabaseChains(file, sf).some(
        (ch) =>
          ch.kind === "table" &&
          ch.target === table &&
          ch.ops.some((o) => ["insert", "upsert", "update"].includes(o.name)),
      )
    )
      return true;
  }
  return false;
}

/** An AI call: what comes out of it is AI-02's to judge, not stored content. */
const AI_CALL =
  /\b(chat\.completions\.create|responses\.create|messages\.create|generateText|streamText|generateObject|generateContent)\s*\(/;

/** Like taintIn, but values made by an AI call stop the trail (AI-02 covers them). */
function taintStopAtAi(fn: Node, isSource: (n: Node) => boolean, seed: readonly string[]): Tainted {
  const tainted = new Set<string>(seed);
  const contains = (expr: Node): boolean =>
    isSource(expr) ||
    (Node.isIdentifier(expr) && tainted.has(expr.getText())) ||
    expr
      .getDescendants()
      .some((d) => isSource(d) || (Node.isIdentifier(d) && tainted.has(d.getText())));
  const names = (b: Node): string[] =>
    Node.isIdentifier(b)
      ? [b.getText()]
      : b.getDescendantsOfKind(SyntaxKind.BindingElement).map((x) => x.getName());
  for (let pass = 0; pass < 5; pass++) {
    const before = tainted.size;
    for (const d of fn.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
      const init = d.getInitializer();
      if (init && !AI_CALL.test(init.getText()) && contains(init))
        for (const n of names(d.getNameNode())) tainted.add(n);
    }
    for (const b of fn.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
      if (b.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) continue;
      const left = b.getLeft();
      if (
        Node.isIdentifier(left) &&
        !AI_CALL.test(b.getRight().getText()) &&
        contains(b.getRight())
      )
        tainted.add(left.getText());
    }
    if (tainted.size === before) break;
  }
  return (expr) => (expr ? contains(expr) : false);
}

const LIST_CALLBACK = /^(map|forEach|filter|find|flatMap|some|every|then|reduce)$/;

/**
 * Follows rows read from `tables` inside one component or function: through variables, React
 * state (`const [rows, setRows] = useState()` … `setRows(data)`), and the parameters of list and
 * promise callbacks (`rows.map((r) => …)`, `.then(({ data }) => …)`).
 */
function storedTaint(
  fn: Node,
  chains: ReturnType<typeof supabaseChains>,
  isStored: (table: string | null) => boolean,
): Tainted {
  const sources = new Set(
    chains
      .filter(
        (ch) =>
          ch.kind === "table" &&
          ch.ops.some((o) => o.name === "select") &&
          !ch.ops.some((o) => ["insert", "update", "upsert", "delete"].includes(o.name)) &&
          isStored(ch.target) &&
          ch.node.getPos() >= fn.getPos() &&
          ch.node.getEnd() <= fn.getEnd(),
      )
      .map((ch) => ch.node),
  );
  if (!sources.size) return () => false;
  const isSource = (n: Node) => Node.isCallExpression(n) && sources.has(n);
  const seed: string[] = [];
  let tainted = taintStopAtAi(fn, isSource, seed);
  const names = (n: Node): string[] =>
    Node.isIdentifier(n)
      ? [n.getText()]
      : n.getDescendantsOfKind(SyntaxKind.BindingElement).map((b) => b.getName());
  const setters = new Map<string, string>();
  for (const d of fn.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const nameNode = d.getNameNode();
    if (
      Node.isArrayBindingPattern(nameNode) &&
      /useState\b/.test(d.getInitializer()?.getText() ?? "")
    ) {
      const [value, setter] = nameNode.getElements();
      if (value && setter && Node.isBindingElement(value) && Node.isBindingElement(setter))
        setters.set(setter.getName(), value.getName());
    }
  }
  for (let pass = 0; pass < 4; pass++) {
    const before = seed.length;
    for (const call of fn.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const callee = call.getExpression();
      const args = call.getArguments();
      // setRows(data): rows now holds the stored rows.
      const state = setters.get(callee.getText());
      if (
        state &&
        args.some((a) => tainted(a) && !AI_CALL.test(a.getText())) &&
        !seed.includes(state)
      )
        seed.push(state);
      // rows.map((r) => …), query.then(({ data }) => …)
      const onQuery = (n: Node) =>
        [...sources].some(
          (src) =>
            (n.getPos() >= src.getPos() && n.getEnd() <= src.getEnd()) ||
            (src.getPos() >= n.getPos() && src.getEnd() <= n.getEnd()),
        );
      if (
        Node.isPropertyAccessExpression(callee) &&
        LIST_CALLBACK.test(callee.getName()) &&
        (tainted(callee.getExpression()) || onQuery(callee.getExpression()))
      ) {
        const cb = args[0];
        if (cb && (Node.isArrowFunction(cb) || Node.isFunctionExpression(cb))) {
          const p = cb.getParameters()[callee.getName() === "reduce" ? 1 : 0];
          if (p) for (const n of names(p.getNameNode())) if (!seed.includes(n)) seed.push(n);
        }
      }
    }
    if (seed.length === before) break;
    tainted = taintStopAtAi(fn, isSource, seed);
  }
  return tainted;
}

/** Components and functions declared at the top of a file (where pages render rows). */
function topFunctions(sf: Node): Node[] {
  const out: Node[] = [];
  for (const st of sf.getChildSyntaxList()?.getChildren() ?? []) {
    if (Node.isFunctionDeclaration(st)) out.push(st);
    else if (Node.isVariableStatement(st))
      for (const d of st.getDeclarations()) {
        const init = d.getInitializer();
        if (init && (Node.isArrowFunction(init) || Node.isFunctionExpression(init))) out.push(init);
      }
    else if (Node.isExportAssignment(st)) {
      const e = st.getExpression();
      if (Node.isArrowFunction(e) || Node.isFunctionExpression(e)) out.push(e);
    }
  }
  return out;
}

/** Sanitisers, by name, and project helpers whose body calls one (`clean(c.body)`). */
const SANITISER =
  /DOMPurify|sanitize(Html)?\(|sanitizeHtml|escapeHtml|filterXSS\(|\bxss\(|\bhe\.(encode|escape)\(|rehypeSanitize|rehype-sanitize/;

function cleanedByHelper(code: CodeModel, argNodes: readonly Node[]): boolean {
  return argNodes.some((a) =>
    [a, ...a.getDescendants()].filter(Node.isCallExpression).some((call) => {
      const key = resolveCall(code, call);
      if (!key) return false;
      const [file = "", name = ""] = key.split("#");
      const sf = code.files.get(file);
      const decl = sf?.getFunction(name) ?? sf?.getVariableDeclaration(name)?.getInitializer();
      return !!decl && SANITISER.test(decl.getText());
    }),
  );
}

type StoredHit = { file: string; node: Node; table: string; known: boolean; anon: boolean };

async function storedHits(ctx: ScanContext, code: CodeModel): Promise<StoredHit[]> {
  // The database rules are read only once a component that shows stored rows as HTML turns up.
  let rules: Map<string, Writable> | null | undefined;
  let admin: Set<string> | undefined;
  const out: StoredHit[] = [];
  for (const [file, sf] of code.files) {
    const text = sf.getFullText();
    if (!/dangerouslySetInnerHTML|innerHTML|outerHTML|document\.write/.test(text)) continue;
    const chains = supabaseChains(file, sf).filter((ch) => ch.kind === "table" && ch.target);
    if (!chains.length) continue;
    for (const fn of topFunctions(sf)) {
      const sinks = sinksIn(fn, []).filter((x) => x.kind === "html");
      if (!sinks.length) continue;
      const inside = chains.filter(
        (ch) => ch.node.getPos() >= fn.getPos() && ch.node.getEnd() <= fn.getEnd(),
      );
      for (const ch of inside) {
        const table = ch.target ?? "";
        rules ??= await sharedWritableTables(ctx);
        let anon = false;
        if (rules) {
          const w = rules.get(table);
          if (!w) continue;
          anon = w.anon;
        } else {
          admin ??= adminFiles(code);
          if (!writtenByAppCode(code, table, admin)) continue;
        }
        const tainted = storedTaint(fn, [ch], (t) => t === table);
        for (const s of sinks) {
          const reach = s.args.filter((a) => tainted(a));
          if (!reach.length) continue;
          if (guarded("html", fn.getText(), reach.map((a) => a.getText()).join(" "), text))
            continue;
          if (
            SANITISER.test(reach.map((a) => a.getText()).join(" ")) ||
            cleanedByHelper(code, reach)
          )
            continue;
          out.push({ file, node: s.node, table, known: rules !== null, anon });
        }
      }
    }
  }
  return out;
}

export const inj01: Check = {
  id: "INJ-01",
  async run(ctx) {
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
    // Text users saved earlier, shown to others as raw HTML (stored XSS).
    for (const hit of await storedHits(ctx, code)) {
      const line = hit.node.getStartLineNumber();
      const key = `${hit.file}:${line}:html`;
      if (reported.has(key)) continue;
      reported.add(key);
      out.push(
        makeFinding(ctx, {
          checkId: "INJ-01",
          pack: "nextjs",
          tracks: ["TT-02"],
          file: hit.file,
          line,
          anchor: `stored:${hit.table}:${line}`,
          title: INJ_TEXT.storedSays,
          explanation: INJ_TEXT.stored(hit.file, hit.table),
          evidence: hit.node.getText().split("\n").join(" ").slice(0, 160),
          exposure: hit.anon ? "public" : "authenticated",
          touches: ["personal-data"],
          confidence: hit.known ? "certain" : "likely",
          severity: hit.known ? ("high" as const) : ("medium" as const),
          severityReason: hit.known ? INJ_TEXT.storedWhy(hit.table) : INJ_TEXT.storedUnknown,
          subject: hit.table,
        }),
      );
    }
    return out;
  },
};
