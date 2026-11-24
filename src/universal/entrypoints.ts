/**
 * Entry points in any supported language, read from syntax trees only (never by running code):
 * HTTP routes and handlers, server actions, edge functions, pages and middleware.
 */
import { parse, stringValue, line, type GrammarName, type TsNode } from "./parsers.js";

export type EntryKind =
  "http-route" | "http-handler" | "page" | "server-action" | "edge-function" | "middleware";

export type EntryPoint = {
  file: string;
  line: number;
  language: string;
  kind: EntryKind;
  method?: string;
  path?: string;
  framework?: string;
  name?: string;
};

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
const ROUTE_CALLS = new Set(["get", "post", "put", "patch", "delete", "all", "head", "options"]);
const STRING_TYPES = [
  "string",
  "interpreted_string_literal",
  "raw_string_literal",
  "string_literal",
  "encapsed_string",
  "template_string",
];

const nn = (list: (TsNode | null)[]): TsNode[] => list.filter((n): n is TsNode => n !== null);

function firstString(node: TsNode | null | undefined): string | null {
  if (!node) return null;
  const direct = stringValue(node);
  if (direct !== null) return direct;
  for (const d of nn(node.descendantsOfType(STRING_TYPES))) {
    const v = stringValue(d);
    if (v !== null) return v;
  }
  return null;
}

function firstArg(args: TsNode | null): TsNode | null {
  return args ? (nn(args.namedChildren).find((c) => c.type !== "comment") ?? null) : null;
}

/** "GET /orders" (Go 1.22 patterns) or "/orders". */
function splitPattern(value: string): { method?: string; path: string } {
  const m = /^([A-Z]+)\s+(\/.*)$/.exec(value);
  return m?.[1] && m[2] && HTTP_METHODS.includes(m[1])
    ? { method: m[1], path: m[2] }
    : { path: value };
}

/**
 * Hand-written routing: `if method == "GET" and path == "/x"` (Python) or
 * `req.method === "GET" && url.pathname === "/x"` (JS). Only files that compare an HTTP method count.
 */
function manualRoutes(root: TsNode, file: string, language: string): EntryPoint[] {
  const out: EntryPoint[] = [];
  for (const cond of nn(root.descendantsOfType(["if_statement", "elif_clause"]))) {
    const test = cond.childForFieldName("condition");
    if (!test) continue;
    let method: string | undefined;
    let path: string | undefined;
    for (const cmp of nn(
      test.descendantsOfType(["comparison_operator", "binary_expression"]),
    ).concat(test.type.includes("comparison") || test.type === "binary_expression" ? [test] : [])) {
      const text = cmp.text;
      if (!/(==|===)/.test(text)) continue;
      const strings = nn(cmp.descendantsOfType(STRING_TYPES))
        .map(stringValue)
        .filter((s): s is string => s !== null);
      const m = strings.find((s) => HTTP_METHODS.includes(s));
      if (m && /method|command/i.test(text)) method = m;
      const p = strings.find((s) => s.startsWith("/"));
      if (p && /path|url|route/i.test(text)) path = p;
    }
    for (const call of nn(test.descendantsOfType(["call", "call_expression"]))) {
      const fn = call.childForFieldName("function");
      if (!fn || !/\.(startswith|startsWith)$/.test(fn.text) || !/path|url|route/i.test(fn.text))
        continue;
      const p = firstString(call.childForFieldName("arguments"));
      if (p?.startsWith("/")) path = `${p.replace(/\/$/, "")}/*`;
    }
    if (method && path)
      out.push({
        file,
        line: line(cond),
        language,
        kind: "http-route",
        method,
        path,
        framework: "hand-written",
      });
  }
  return out;
}

function pythonRoutes(root: TsNode, file: string): EntryPoint[] {
  const out: EntryPoint[] = [];
  for (const dec of nn(root.descendantsOfType("decorator"))) {
    const call = nn(dec.namedChildren).find((c) => c.type === "call");
    const fn = call?.childForFieldName("function");
    if (!call || !fn || fn.type !== "attribute") continue;
    const attr = fn.childForFieldName("attribute")?.text ?? "";
    if (attr !== "route" && attr !== "api_route" && !ROUTE_CALLS.has(attr)) continue;
    const args = call.childForFieldName("arguments");
    const path = firstString(firstArg(args));
    if (!path?.startsWith("/")) continue;
    let method = ROUTE_CALLS.has(attr) ? attr.toUpperCase() : "GET";
    for (const kw of nn(args?.descendantsOfType("keyword_argument") ?? [])) {
      if (kw.childForFieldName("name")?.text === "methods")
        method = firstString(kw.childForFieldName("value")) ?? method;
    }
    const def = dec.parent?.childForFieldName("definition");
    out.push({
      file,
      line: line(dec),
      language: "Python",
      kind: "http-route",
      method: method.toUpperCase(),
      path,
      framework: ROUTE_CALLS.has(attr) ? "FastAPI-style" : "Flask-style",
      ...(def?.childForFieldName("name")
        ? { name: def.childForFieldName("name")?.text ?? "" }
        : {}),
    });
  }
  if (/(^|\/)urls\.py$/.test(file)) {
    for (const call of nn(root.descendantsOfType("call"))) {
      const fn = call.childForFieldName("function")?.text;
      if (fn !== "path" && fn !== "re_path") continue;
      const p = firstString(firstArg(call.childForFieldName("arguments")));
      if (p !== null)
        out.push({
          file,
          line: line(call),
          language: "Python",
          kind: "http-route",
          path: `/${p}`,
          framework: "Django",
        });
    }
  }
  for (const cls of nn(root.descendantsOfType("class_definition"))) {
    const bases = cls.childForFieldName("superclasses")?.text ?? "";
    if (!/BaseHTTPRequestHandler|SimpleHTTPRequestHandler/.test(bases)) continue;
    for (const fn of nn(cls.descendantsOfType("function_definition"))) {
      const name = fn.childForFieldName("name")?.text ?? "";
      const m = /^do_([A-Z]+)$/.exec(name);
      if (m?.[1])
        out.push({
          file,
          line: line(fn),
          language: "Python",
          kind: "http-handler",
          method: m[1],
          framework: "http.server",
          name,
        });
    }
  }
  return out.concat(manualRoutes(root, file, "Python"));
}

function goRoutes(root: TsNode, file: string): EntryPoint[] {
  const out: EntryPoint[] = [];
  for (const call of nn(root.descendantsOfType("call_expression"))) {
    const fn = call.childForFieldName("function");
    if (fn?.type !== "selector_expression") continue;
    const name = fn.childForFieldName("field")?.text ?? "";
    const isHandle = name === "HandleFunc" || name === "Handle";
    if (!isHandle && !HTTP_METHODS.includes(name.toUpperCase())) continue;
    const value = firstString(firstArg(call.childForFieldName("arguments")));
    if (!value) continue;
    const { method, path } = splitPattern(value);
    if (!path.startsWith("/")) continue;
    const m = isHandle ? method : name.toUpperCase();
    out.push({
      file,
      line: line(call),
      language: "Go",
      kind: "http-route",
      path,
      framework: isHandle ? "net/http" : "Go router",
      ...(m ? { method: m } : {}),
    });
  }
  return out;
}

/** Next.js App Router path from a file path: app/api/orders/[id]/route.ts -> /api/orders/[id]. */
export function nextRoutePath(file: string): string {
  const parts = file
    .replace(/^src\//, "")
    .split("/")
    .slice(1, -1)
    .filter((p) => !/^\(.*\)$/.test(p) && !p.startsWith("@"));
  return `/${parts.join("/")}`;
}

function exportedNames(root: TsNode): { name: string; line: number }[] {
  const out: { name: string; line: number }[] = [];
  for (const ex of nn(root.descendantsOfType("export_statement"))) {
    for (const d of nn(ex.namedChildren)) {
      if (d.type === "function_declaration" || d.type === "generator_function_declaration") {
        const n = d.childForFieldName("name")?.text;
        if (n) out.push({ name: n, line: line(d) });
      } else if (d.type === "lexical_declaration") {
        for (const v of nn(d.descendantsOfType("variable_declarator"))) {
          const n = v.childForFieldName("name")?.text;
          if (n) out.push({ name: n, line: line(v) });
        }
      }
    }
  }
  return out;
}

function hasDirective(root: TsNode, directive: string): boolean {
  for (const st of nn(root.namedChildren)) {
    if (st.type === "comment") continue;
    if (st.type !== "expression_statement") return false;
    const v = stringValue(nn(st.namedChildren)[0]);
    if (v === directive) return true;
    if (v === null) return false;
  }
  return false;
}

function jsRoutes(root: TsNode, file: string): EntryPoint[] {
  const language = /\.(ts|tsx|mts|cts)$/.test(file) ? "TypeScript" : "JavaScript";
  const out: EntryPoint[] = [];
  const p = file.replace(/^src\//, "");

  if (/^app\/(.*\/)?route\.(ts|js|tsx|jsx|mjs)$/.test(p)) {
    for (const e of exportedNames(root)) {
      if (HTTP_METHODS.includes(e.name))
        out.push({
          file,
          line: e.line,
          language,
          kind: "http-route",
          method: e.name,
          path: nextRoutePath(file),
          framework: "Next.js",
        });
    }
  } else if (/^app\/(.*\/)?page\.(ts|js|tsx|jsx)$/.test(p)) {
    out.push({
      file,
      line: 1,
      language,
      kind: "page",
      method: "GET",
      path: nextRoutePath(file),
      framework: "Next.js",
    });
  } else if (/^pages\/api\//.test(p)) {
    out.push({
      file,
      line: 1,
      language,
      kind: "http-route",
      path: `/${p.replace(/^pages\//, "").replace(/(\/index)?\.(ts|js|tsx|jsx|mjs)$/, "")}`,
      framework: "Next.js",
    });
  } else if (/^pages\/(?!_).+\.(tsx|jsx|ts|js)$/.test(p)) {
    out.push({
      file,
      line: 1,
      language,
      kind: "page",
      method: "GET",
      path: `/${p.replace(/^pages\//, "").replace(/(\/?index)?\.(tsx|jsx|ts|js)$/, "")}`,
      framework: "Next.js",
    });
  } else if (/^middleware\.(ts|js)$/.test(p)) {
    out.push({ file, line: 1, language, kind: "middleware", framework: "Next.js" });
  } else if (/^supabase\/functions\/([^/]+)\/index\.(ts|js)$/.test(file)) {
    const name = file.split("/")[2] ?? "";
    out.push({
      file,
      line: 1,
      language,
      kind: "edge-function",
      path: `/functions/v1/${name}`,
      framework: "Supabase Edge Functions",
      name,
    });
  }

  if (hasDirective(root, "use server")) {
    for (const e of exportedNames(root))
      out.push({
        file,
        line: e.line,
        language,
        kind: "server-action",
        name: e.name,
        framework: "Next.js",
      });
  }

  for (const call of nn(root.descendantsOfType("call_expression"))) {
    const callee = call.childForFieldName("function")?.text ?? "";
    if (
      /^(http|https|http2)\.createServer$|^createServer$/.test(callee) &&
      /node:http|["']http["']/.test(root.text)
    ) {
      out.push({
        file,
        line: line(call),
        language,
        kind: "http-handler",
        framework: "Node http",
        name: "createServer",
      });
    }
  }
  for (const call of nn(root.descendantsOfType("call_expression"))) {
    const fn = call.childForFieldName("function");
    if (fn?.type !== "member_expression") continue;
    const prop = fn.childForFieldName("property")?.text ?? "";
    const obj = fn.childForFieldName("object")?.text ?? "";
    if (
      !ROUTE_CALLS.has(prop) ||
      /^(axios|fetch|supabase|params|searchParams|headers|cookies|map|cache|url)$/i.test(obj)
    )
      continue;
    const path = firstString(firstArg(call.childForFieldName("arguments")));
    if (path?.startsWith("/"))
      out.push({
        file,
        line: line(call),
        language,
        kind: "http-route",
        method: prop === "all" ? "ANY" : prop.toUpperCase(),
        path,
        framework: "Express-style",
      });
  }
  return out.concat(manualRoutes(root, file, language));
}

function rubyRoutes(root: TsNode, file: string): EntryPoint[] {
  if (!/(^|\/)config\/routes\.rb$/.test(file)) return [];
  const out: EntryPoint[] = [];
  for (const call of nn(root.descendantsOfType("call"))) {
    const m = call.childForFieldName("method")?.text ?? "";
    if (!ROUTE_CALLS.has(m) && m !== "resources" && m !== "resource") continue;
    const path = firstString(call.childForFieldName("arguments"));
    if (path !== null)
      out.push({
        file,
        line: line(call),
        language: "Ruby",
        kind: "http-route",
        method: ROUTE_CALLS.has(m) ? m.toUpperCase() : "ANY",
        path: path.startsWith("/") ? path : `/${path}`,
        framework: "Rails",
      });
  }
  return out;
}

function phpRoutes(root: TsNode, file: string): EntryPoint[] {
  const out: EntryPoint[] = [];
  for (const call of nn(root.descendantsOfType("scoped_call_expression"))) {
    if (call.childForFieldName("scope")?.text !== "Route") continue;
    const m = call.childForFieldName("name")?.text ?? "";
    if (!ROUTE_CALLS.has(m)) continue;
    const path = firstString(call.childForFieldName("arguments"));
    if (path !== null)
      out.push({
        file,
        line: line(call),
        language: "PHP",
        kind: "http-route",
        method: m.toUpperCase(),
        path: path.startsWith("/") ? path : `/${path}`,
        framework: "Laravel",
      });
  }
  return out;
}

function javaRoutes(root: TsNode, file: string): EntryPoint[] {
  const out: EntryPoint[] = [];
  for (const ann of nn(root.descendantsOfType(["annotation", "marker_annotation"]))) {
    const name = ann.childForFieldName("name")?.text ?? "";
    const m = /^(Get|Post|Put|Patch|Delete|Request)Mapping$/.exec(name);
    if (!m?.[1]) continue;
    const path = firstString(ann.childForFieldName("arguments")) ?? "/";
    out.push({
      file,
      line: line(ann),
      language: "Java",
      kind: "http-route",
      method: m[1] === "Request" ? "ANY" : m[1].toUpperCase(),
      path,
      framework: "Spring",
    });
  }
  return out;
}

export function grammarFor(file: string): GrammarName | null {
  if (/\.py$/.test(file)) return "python";
  if (/\.go$/.test(file)) return "go";
  if (/\.tsx$/.test(file)) return "tsx";
  if (/\.(ts|mts|cts)$/.test(file)) return "typescript";
  if (/\.(js|jsx|mjs|cjs)$/.test(file)) return "javascript";
  if (/\.rb$/.test(file)) return "ruby";
  if (/\.php$/.test(file)) return "php";
  if (/\.java$/.test(file)) return "java";
  return null;
}

export async function entryPointsIn(file: string, text: string): Promise<EntryPoint[]> {
  const grammar = grammarFor(file);
  if (!grammar || file.endsWith(".d.ts")) return [];
  const tree = await parse(grammar, text);
  if (!tree) return [];
  const root = tree.rootNode;
  try {
    switch (grammar) {
      case "python":
        return pythonRoutes(root, file);
      case "go":
        return goRoutes(root, file);
      case "ruby":
        return rubyRoutes(root, file);
      case "php":
        return phpRoutes(root, file);
      case "java":
        return javaRoutes(root, file);
      default:
        return jsRoutes(root, file);
    }
  } finally {
    tree.delete();
  }
}
