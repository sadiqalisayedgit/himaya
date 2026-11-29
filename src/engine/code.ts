/**
 * Shared code-analysis helpers for deep-mode checks (ARCHITECTURE: Reading code): route handler
 * exports, Supabase call chains, AI SDK calls and tool definitions, and simple in-function data
 * flow. All static: nothing here runs project code.
 */
import { Node, SyntaxKind, type CallExpression, type SourceFile } from "ts-morph";

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export type FunctionLike = Node;

// ---------- Route handlers ----------

export type RouteHandler = { file: string; method: string; fn: FunctionLike; line: number };

/** True for Next.js App Router route files: app/**\/route.ts (optionally under src/). */
export function isRouteFile(path: string): boolean {
  return /^(src\/)?app\/(.*\/)?route\.(ts|tsx|js|jsx|mjs)$/.test(path);
}

const isFn = (n: Node | undefined): boolean =>
  !!n && (Node.isArrowFunction(n) || Node.isFunctionExpression(n) || Node.isFunctionDeclaration(n));

/** A function written inline, or named and declared in the same file (`const handler = …`). */
function functionFrom(sf: SourceFile, n: Node | undefined): FunctionLike | null {
  if (!n) return null;
  if (isFn(n)) return n;
  if (Node.isIdentifier(n)) {
    const name = n.getText();
    const decl = sf.getFunction(name) ?? sf.getVariableDeclaration(name)?.getInitializer();
    return decl && isFn(decl) ? decl : null;
  }
  return null;
}

const HONO_METHODS: Record<string, string> = {
  get: "GET",
  post: "POST",
  put: "PUT",
  patch: "PATCH",
  delete: "DELETE",
  all: "ANY",
  on: "ANY",
};

/**
 * The request handlers of a Supabase edge function: `Deno.serve(handler)`, `serve(handler)`,
 * `Deno.serve(options, handler)`, `Deno.serve({ handler })`, a handler named and declared in the
 * file, or a Hono app (`Deno.serve(app.fetch)`), whose routes become the handlers.
 */
function edgeHandlers(path: string, sf: SourceFile): RouteHandler[] {
  const out: RouteHandler[] = [];
  const add = (fn: FunctionLike | null, method = "ANY") => {
    if (fn && !out.some((h) => h.fn === fn))
      out.push({ file: path, method, fn, line: fn.getStartLineNumber() });
  };
  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (!/^(Deno\.serve|serve)$/.test(call.getExpression().getText())) continue;
    for (const arg of [...call.getArguments()].reverse()) {
      if (Node.isObjectLiteralExpression(arg)) {
        const h = arg.getProperty("handler");
        add(
          h && Node.isPropertyAssignment(h)
            ? functionFrom(sf, h.getInitializer())
            : h && Node.isMethodDeclaration(h)
              ? null
              : h && Node.isShorthandPropertyAssignment(h)
                ? functionFrom(sf, h.getNameNode())
                : null,
        );
        continue;
      }
      // Hono and similar: Deno.serve(app.fetch) with routes registered on `app`.
      const fetch =
        Node.isPropertyAccessExpression(arg) && arg.getName() === "fetch"
          ? arg.getExpression().getText()
          : null;
      if (fetch) {
        for (const route of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
          const callee = route.getExpression();
          if (
            !Node.isPropertyAccessExpression(callee) ||
            callee.getExpression().getText() !== fetch
          )
            continue;
          const method = HONO_METHODS[callee.getName()];
          if (!method) continue;
          const handlers = route
            .getArguments()
            .map((a) => functionFrom(sf, a))
            .filter((f): f is FunctionLike => f !== null);
          add(handlers[handlers.length - 1] ?? null, method);
        }
        continue;
      }
      add(functionFrom(sf, arg));
    }
  }
  return out;
}

/** The function's name for an edge-function file ("update-order"), or null for any other file. */
export function edgeFunctionName(path: string): string | null {
  return EDGE_FUNCTION.test(path) ? (path.split("/")[2] ?? null) : null;
}

/** A Supabase edge function's entry file: supabase/functions/<name>/index.ts. */
export const EDGE_FUNCTION = /^supabase\/functions\/[^/_][^/]*\/index\.(ts|tsx|js|mjs)$/;

/**
 * Exported GET/POST/... handlers of an App Router route file, default exports in pages/api, and
 * the request handler of a Supabase edge function.
 */
export function routeHandlers(path: string, sf: SourceFile): RouteHandler[] {
  const out: RouteHandler[] = [];
  if (isRouteFile(path)) {
    for (const [name, decls] of sf.getExportedDeclarations()) {
      if (!(HTTP_METHODS as readonly string[]).includes(name)) continue;
      for (const d of decls) {
        const fn = Node.isVariableDeclaration(d) ? d.getInitializer() : d;
        if (
          fn &&
          (Node.isFunctionDeclaration(fn) ||
            Node.isArrowFunction(fn) ||
            Node.isFunctionExpression(fn))
        ) {
          out.push({ file: path, method: name, fn, line: fn.getStartLineNumber() });
        }
      }
    }
  } else if (EDGE_FUNCTION.test(path)) {
    out.push(...edgeHandlers(path, sf));
  } else if (/^(src\/)?pages\/api\//.test(path)) {
    const def = sf.getDefaultExportSymbol()?.getDeclarations()[0];
    const fn = def && Node.isExportAssignment(def) ? def.getExpression() : def;
    if (fn) out.push({ file: path, method: "ANY", fn, line: fn.getStartLineNumber() });
  }
  return out;
}

/** Exported functions of a "use server" file (server actions). */
export function serverActions(path: string, sf: SourceFile): RouteHandler[] {
  const out: RouteHandler[] = [];
  for (const [name, decls] of sf.getExportedDeclarations()) {
    for (const d of decls) {
      const fn = Node.isVariableDeclaration(d) ? d.getInitializer() : d;
      if (
        fn &&
        (Node.isFunctionDeclaration(fn) ||
          Node.isArrowFunction(fn) ||
          Node.isFunctionExpression(fn))
      ) {
        out.push({ file: path, method: `action:${name}`, fn, line: fn.getStartLineNumber() });
      }
    }
  }
  return out;
}

// ---------- Supabase call chains ----------

export type ChainOp = { name: string; args: Node[]; call: CallExpression };
export type SupabaseChain = {
  file: string;
  line: number;
  kind: "table" | "rpc" | "storage";
  /** Table, function or bucket name, when written as a string literal. */
  target: string | null;
  /** Text of the client expression before `.from(...)`, e.g. "supabaseAdmin" or "supabase". */
  client: string;
  ops: ChainOp[];
  /** The outermost call of the chain. */
  node: CallExpression;
};

function literal(node: Node | undefined): string | null {
  return node && (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node))
    ? node.getLiteralValue()
    : null;
}

/** Collects `.method(args)` calls that follow `start` in a fluent chain. */
function followChain(start: CallExpression): { ops: ChainOp[]; outer: CallExpression } {
  const ops: ChainOp[] = [];
  let outer = start;
  for (;;) {
    const access = outer.getParent();
    if (!access || !Node.isPropertyAccessExpression(access) || access.getExpression() !== outer)
      break;
    const call = access.getParent();
    if (!call || !Node.isCallExpression(call) || call.getExpression() !== access) break;
    ops.push({ name: access.getName(), args: call.getArguments(), call });
    outer = call;
  }
  return { ops, outer };
}

export function supabaseChains(path: string, sf: SourceFile): SupabaseChain[] {
  const out: SupabaseChain[] = [];
  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) continue;
    const name = callee.getName();
    if (name !== "from" && name !== "rpc") continue;
    const receiver = callee.getExpression();
    const receiverText = receiver.getText();
    const isStorage = name === "from" && /\.storage$/.test(receiverText);
    if (name === "from" && !isStorage && receiverText.endsWith(".schema")) continue;
    const { ops, outer } = followChain(call);
    if (
      name === "from" &&
      !isStorage &&
      ops.length === 0 &&
      !/supabase|client|db|admin/i.test(receiverText)
    )
      continue;
    out.push({
      file: path,
      line: call.getStartLineNumber(),
      kind: isStorage ? "storage" : name === "rpc" ? "rpc" : "table",
      target: literal(call.getArguments()[0]),
      client: isStorage ? receiverText.replace(/\.storage$/, "") : receiverText,
      ops,
      node: outer,
    });
  }
  return out;
}

export const SUPABASE_WRITES = new Set(["insert", "update", "upsert", "delete"]);

// ---------- AI SDK calls and tools ----------

export type AiCall = {
  file: string;
  line: number;
  provider: string;
  node: CallExpression;
  /** The first argument when it is an object literal (model options). */
  options: Node | null;
  hasOutputCap: boolean;
  tools: AiTool[];
};
export type AiTool = { name: string | null; node: Node; execute: Node | null };

const AI_CALLEES: [RegExp, string][] = [
  [/\.chat\.completions\.(create|parse|stream)$/, "OpenAI"],
  [/\.responses\.(create|stream)$/, "OpenAI"],
  [/\.messages\.(create|stream)$/, "Anthropic"],
  [/\.models\.generateContent(Stream)?$|\.generateContent(Stream)?$/, "Google"],
  [/^(generateText|streamText|generateObject|streamObject)$/, "AI SDK"],
];
const AI_HOSTS =
  /api\.openai\.com|ai\.gateway\.lovable\.dev|api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.groq\.com|openrouter\.ai|api\.mistral\.ai/;

function objectProp(obj: Node | null | undefined, name: string): Node | undefined {
  if (!obj || !Node.isObjectLiteralExpression(obj)) return undefined;
  const p = obj.getProperty(name);
  if (!p) return undefined;
  if (Node.isPropertyAssignment(p)) return p.getInitializer();
  if (Node.isShorthandPropertyAssignment(p)) return p.getNameNode();
  return p;
}

/** Resolves an identifier to its initializer in the same file (one step), else returns the node. */
export function resolveLocal(node: Node | undefined): Node | undefined {
  if (!node || !Node.isIdentifier(node)) return node;
  for (const def of node.getDefinitionNodes()) {
    if (Node.isVariableDeclaration(def)) return def.getInitializer() ?? node;
  }
  return node;
}

function toolsFrom(value: Node | undefined): AiTool[] {
  const v = resolveLocal(value);
  const out: AiTool[] = [];
  if (!v) return out;
  if (Node.isArrayLiteralExpression(v)) {
    for (const el of v.getElements()) {
      const fn = objectProp(el, "function");
      const name = literal(objectProp(fn ?? el, "name"));
      out.push({ name, node: el, execute: null });
    }
  } else if (Node.isObjectLiteralExpression(v)) {
    // Vercel AI SDK: tools: { name: tool({ execute }) }
    for (const p of v.getProperties()) {
      if (!Node.isPropertyAssignment(p)) continue;
      const init = p.getInitializer();
      const toolArg = init && Node.isCallExpression(init) ? init.getArguments()[0] : init;
      out.push({ name: p.getName(), node: p, execute: objectProp(toolArg, "execute") ?? null });
    }
  }
  return out;
}

export function aiCalls(path: string, sf: SourceFile): AiCall[] {
  const out: AiCall[] = [];
  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const text = call.getExpression().getText();
    let provider = AI_CALLEES.find(([re]) => re.test(text))?.[1];
    if (!provider && text === "fetch") {
      const url = call.getArguments()[0]?.getText() ?? "";
      if (AI_HOSTS.test(url)) provider = "HTTP API";
    }
    if (!provider) continue;
    const first = call.getArguments()[0];
    const options = first && Node.isObjectLiteralExpression(first) ? first : null;
    const capNames = [
      "max_tokens",
      "max_completion_tokens",
      "max_output_tokens",
      "maxTokens",
      "maxOutputTokens",
    ];
    const config = objectProp(options, "generationConfig") ?? objectProp(options, "config");
    const bodyText = provider === "HTTP API" ? (call.getArguments()[1]?.getText() ?? "") : "";
    out.push({
      file: path,
      line: call.getStartLineNumber(),
      provider,
      node: call,
      options,
      hasOutputCap:
        capNames.some(
          (n) => objectProp(options, n) !== undefined || objectProp(config, n) !== undefined,
        ) || capNames.some((n) => bodyText.includes(n)),
      tools: toolsFrom(objectProp(options, "tools")),
    });
  }
  return out;
}

// ---------- In-function data flow ----------

/** Request values a visitor controls (body, query, params, headers, cookies, form data). */
export function isRequestSource(node: Node): boolean {
  if (Node.isCallExpression(node)) {
    const t = node.getExpression().getText();
    if (/^(req|request)\.(json|text|formData|arrayBuffer)$/.test(t)) return true;
    if (/\b(searchParams|headers|cookies\(\)|formData|fd|form)\.(get|getAll)$/.test(t)) return true;
    if (/^cookies\(\)\.get$/.test(t)) return true;
    if (/^(req|request)\.cookies\.(get|getAll)$/.test(t)) return true;
    // Next.js request helpers: const h = await headers(); const c = await cookies();
    if (/^(headers|cookies|draftMode)$/.test(t)) return true;
  }
  if (Node.isPropertyAccessExpression(node)) {
    const t = node.getExpression().getText();
    if (/^(params|searchParams|query|body|ctx\.params)$/.test(t)) return true;
    if (/^(req|request)\.(body|query|params|nextUrl\.searchParams)$/.test(node.getText()))
      return true;
  }
  if (Node.isIdentifier(node) && /^(params|searchParams)$/.test(node.getText())) {
    const parent = node.getParent();
    return !!parent && Node.isParameterDeclaration(parent) === false;
  }
  return false;
}

/**
 * Taint within one function (and nothing more, in v0.1): names whose value comes from a source,
 * through declarations, destructuring and assignments. Returns a test for any expression.
 */
export function taintIn(
  fn: Node,
  isSource: (n: Node) => boolean = isRequestSource,
  /** Parameter names that hold request data (a server action's arguments, a handler's request). */
  seed: readonly string[] = [],
  /** Whether route params objects (`{ params }`) count as tainted; off when tracing something else, like model output. */
  routeParams = true,
): (expr: Node | undefined) => boolean {
  const tainted = new Set<string>(seed);
  const contains = (expr: Node): boolean => {
    if (isSource(expr)) return true;
    if (Node.isIdentifier(expr) && tainted.has(expr.getText())) return true;
    return expr
      .getDescendants()
      .some((d) => isSource(d) || (Node.isIdentifier(d) && tainted.has(d.getText())));
  };
  const names = (binding: Node): string[] => {
    if (Node.isIdentifier(binding)) return [binding.getText()];
    return binding.getDescendantsOfKind(SyntaxKind.BindingElement).map((b) => b.getName());
  };
  for (const p of routeParams ? fn.getDescendantsOfKind(SyntaxKind.Parameter) : []) {
    // Route params objects ({ params }) are request data.
    if (/\bparams\b|\bsearchParams\b/.test(p.getNameNode().getText()))
      for (const n of names(p.getNameNode())) tainted.add(n);
  }
  for (let pass = 0; pass < 5; pass++) {
    const before = tainted.size;
    for (const d of fn.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
      const init = d.getInitializer();
      if (init && contains(init)) for (const n of names(d.getNameNode())) tainted.add(n);
    }
    for (const b of fn.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
      if (b.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) continue;
      const left = b.getLeft();
      if (Node.isIdentifier(left) && contains(b.getRight())) tainted.add(left.getText());
    }
    if (tainted.size === before) break;
  }
  return (expr) => (expr ? contains(expr) : false);
}

/** The function-like node that contains `node` (the handler a statement belongs to). */
export function enclosingFunction(node: Node): Node | undefined {
  return node.getFirstAncestor(
    (a) =>
      Node.isFunctionDeclaration(a) ||
      Node.isArrowFunction(a) ||
      Node.isFunctionExpression(a) ||
      Node.isMethodDeclaration(a),
  );
}

/**
 * Request taint for a server entry point: a route handler's request parameter (whatever it is
 * called) and every argument of a server action are the caller's data, on top of the usual sources.
 */
export function requestTaint(h: RouteHandler): (expr: Node | undefined) => boolean {
  const params =
    Node.isFunctionDeclaration(h.fn) ||
    Node.isArrowFunction(h.fn) ||
    Node.isFunctionExpression(h.fn)
      ? h.fn.getParameters()
      : [];
  const names = (p: (typeof params)[number]) => {
    const n = p.getNameNode();
    return Node.isIdentifier(n)
      ? [n.getText()]
      : n.getDescendantsOfKind(SyntaxKind.BindingElement).map((b) => b.getName());
  };
  const seed = h.method.startsWith("action:")
    ? params.flatMap(names)
    : h.method === "PAGE"
      ? []
      : params.slice(0, 1).flatMap(names);
  return taintIn(h.fn, isRequestSource, seed);
}

/** Source text with comments blanked out (line numbers kept), so a comment never counts as code. */
export function stripComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
}
