/**
 * AI-01, AI-02, AI-03 and AI-05 (docs/CHECKS.md: AI features): AI endpoints anyone can use without
 * limits, model output flowing into code, SQL, HTML, redirects, requests or file paths, AI tools
 * that change data beyond the signed-in user or act without confirmation, and assistants holding
 * all three risky powers at once (Meta's Rule of Two). Static: nothing here runs code or calls a model.
 */
import {
  Node,
  SyntaxKind,
  type CallExpression,
  type NewExpression,
  type ParameterDeclaration,
  type VariableDeclaration,
} from "ts-morph";
import type { Check } from "../../../engine/packs.js";
import type { ScanContext } from "../../../engine/context.js";
import type { Finding } from "../../../engine/finding.js";
import type { CodeModel } from "../../../engine/project.js";
import { makeFinding } from "../../../engine/make-finding.js";
import { AI_SDKS } from "../../../engine/discover.js";
import {
  edgeFunctionName,
  stripComments,
  supabaseChains,
  taintIn,
  type RouteHandler,
  type SupabaseChain,
} from "../../../engine/code.js";
import { AI_TEXT, HARD_TEXT, copyFor } from "../../../copy/checks.js";
import { authHelpers, checksAdmin, checksLogin, fileOf, resolveCall } from "../../nextjs/auth.js";
import { adminClient, routeUrl, serverFunctions } from "../../nextjs/checks/access.js";
import { limitsIn } from "../../nextjs/checks/hard.js";
import { guarded, hostTainted, SINK_SAYS, sinksIn } from "../../nextjs/checks/inj01.js";

const within = (outer: Node, inner: Node) =>
  inner.getPos() >= outer.getPos() && inner.getEnd() <= outer.getEnd();
const words = (s: string) => s.replace(/_/g, " ");
const singular = (s: string) => words(s).replace(/ies$/, "y").replace(/s$/, "");
const REFUSES = /\b(return|throw)\b/;

// ---------- finding AI calls ----------

const AI_HOSTS =
  /api\.openai\.com|ai\.gateway\.lovable\.dev|api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.groq\.com|api\.mistral\.ai|openrouter\.ai\/api/;
const AI_METHOD =
  /(\.chat\.completions\.(create|parse|stream)|\.responses\.(create|stream|parse)|\.completions\.create|\.messages\.(create|stream)|\.generateContent(Stream)?|\.chat\.(complete|stream))$/;
const LANGCHAIN_METHOD = /\.(invoke|stream|call|batch)$/;
const AI_FUNCTION = /^(generateText|streamText|generateObject|streamObject)$/;
/** Calls that hand tools to a model: LangChain's binding and agent builders. */
const TOOL_BINDING =
  /(\.bindTools|^createReactAgent|^createToolCallingAgent|^createOpenAIToolsAgent|^AgentExecutor\.fromAgentAndTools)$/;
const TOKEN_CAP =
  /\b(max_tokens|maxTokens|max_output_tokens|maxOutputTokens|max_completion_tokens)\b/;

const isAiPackage = (p: string, langchain: boolean) =>
  langchain
    ? /^@?langchain/.test(p)
    : AI_SDKS.includes(p) ||
      p.startsWith("@ai-sdk/") ||
      /^@?langchain/.test(p) ||
      p === "groq-sdk" ||
      p === "@mistralai/mistralai";

/** A variable declared in a function around `at` (nearest first), or at the top of its file. */
function declarationOf(at: Node, name: string): VariableDeclaration | undefined {
  for (const scope of at.getAncestors()) {
    if (!Node.isFunctionLikeDeclaration(scope)) continue;
    const d = scope
      .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
      .find((v) => v.getName() === name);
    if (d) return d;
  }
  return at.getSourceFile().getVariableDeclaration(name);
}

/**
 * Whether an identifier in `at`'s file comes from a package `isPkg` accepts: imported from one,
 * imported from a project file that imports one, or built from one in a variable in scope.
 */
function fromPackage(
  code: CodeModel,
  at: Node,
  name: string,
  isPkg: (p: string) => boolean,
  depth = 0,
): boolean {
  if (depth > 3) return false;
  const sf = at.getSourceFile();
  const file = fileOf(at);
  for (const imp of sf.getImportDeclarations()) {
    const binds =
      imp.getNamedImports().some((n) => (n.getAliasNode()?.getText() ?? n.getName()) === name) ||
      imp.getDefaultImport()?.getText() === name ||
      imp.getNamespaceImport()?.getText() === name;
    if (!binds) continue;
    const spec = imp.getModuleSpecifierValue();
    if (isPkg(spec)) return true;
    const target = code.resolve(file, spec);
    return !!target && [...(code.packageImports.get(target) ?? [])].some(isPkg);
  }
  // A local client: `const openai = new OpenAI()`, also inside the function that uses it.
  const init = declarationOf(at, name)?.getInitializer();
  const root = init ? /^(?:await\s+)?(?:new\s+)?([\w$]+)/.exec(init.getText())?.[1] : undefined;
  return !!root && root !== name && fromPackage(code, at, root, isPkg, depth + 1);
}

/** Whether an identifier in `at`'s file comes from an AI SDK. */
const fromAiSdk = (code: CodeModel, at: Node, name: string, langchain: boolean) =>
  fromPackage(code, at, name, (p) => isAiPackage(p, langchain));

/** A call that sends a prompt to an AI provider. */
export function isAiCall(code: CodeModel, call: CallExpression): boolean {
  const t = call.getExpression().getText();
  const root = /^[\w$]+/.exec(t)?.[0] ?? "";
  if (AI_FUNCTION.test(t)) return fromAiSdk(code, call, t, false);
  if (t === "fetch") {
    const a = call.getArguments()[0];
    if (!a) return false;
    if (AI_HOSTS.test(a.getText())) return true;
    // The provider URL kept in a constant (OPENAI_URL) and passed to fetch.
    const decl = Node.isIdentifier(a)
      ? call.getSourceFile().getVariableDeclaration(a.getText())
      : undefined;
    return AI_HOSTS.test(decl?.getInitializer()?.getText() ?? "");
  }
  if (AI_METHOD.test(t)) return fromAiSdk(code, call, root, false);
  if (LANGCHAIN_METHOD.test(t)) return fromAiSdk(code, call, root, true);
  return false;
}

const aiCallsIn = (code: CodeModel, n: Node) =>
  n.getDescendantsOfKind(SyntaxKind.CallExpression).filter((c) => isAiCall(code, c));

/** The project function a call resolves to. */
function calleeOf(code: CodeModel, call: CallExpression): Node | null {
  const key = resolveCall(code, call);
  if (!key) return null;
  const [file = "", name = ""] = key.split("#");
  const sf = code.files.get(file);
  return sf?.getFunction(name) ?? sf?.getVariableDeclaration(name)?.getInitializer() ?? null;
}

/** AI calls a server function makes, directly or one project helper deep. */
function aiCallsOf(code: CodeModel, fn: Node): CallExpression[] {
  const direct = aiCallsIn(code, fn);
  for (const call of fn.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = calleeOf(code, call);
    if (callee && !within(callee, fn) && !within(fn, callee))
      direct.push(...aiCallsIn(code, callee));
  }
  return direct;
}

const providerOf = (code: CodeModel, calls: readonly CallExpression[]) => {
  const text =
    calls.flatMap((c) => [...(code.packageImports.get(fileOf(c)) ?? [])]).join(" ") +
    calls.map((c) => c.getText()).join(" ");
  return AI_TEXT.providers.find(([re]) => re.test(text))?.[1] ?? AI_TEXT.provider;
};

/** Whether the app uses AI at all: an SDK in package.json, or a fetch to a provider's API. */
export const usesAi = (ctx: ScanContext): boolean =>
  ctx.discovered.aiSdks.length > 0 ||
  [...ctx.code().files.values()].some((sf) => AI_HOSTS.test(sf.getFullText()));

// ---------- AI-01 ----------

const USAGE_CAP = /(budget|quota|usage|credits?|spend|allowance)/i;

/** A usage cap that refuses requests: an `if` on a budget/quota call (here or one helper deep) that returns or throws. */
function capRefuses(code: CodeModel, fn: Node): boolean {
  const capCall = (call: CallExpression): boolean => {
    if (USAGE_CAP.test(call.getExpression().getText())) return true;
    const callee = calleeOf(code, call);
    return (
      !!callee &&
      callee
        .getDescendantsOfKind(SyntaxKind.CallExpression)
        .some((x) => USAGE_CAP.test(x.getExpression().getText()))
    );
  };
  return fn.getDescendantsOfKind(SyntaxKind.IfStatement).some((s) => {
    const cond = s.getExpression();
    const calls = [cond, ...cond.getDescendants()].filter(Node.isCallExpression);
    return calls.some(capCall) && REFUSES.test(s.getThenStatement().getText());
  });
}

/** A quota or rate-limit call: the function's own name, or a database function's name, says so. */
const QUOTA_NAME =
  /rate.?limit|daily.?(limit|cap)|quota|usage|budget|allowance|credits?|consume(?!r)|\bcap\b|Cap\b|limit/i;

function quotaCall(call: CallExpression): boolean {
  const callee = call.getExpression();
  const name = Node.isPropertyAccessExpression(callee) ? callee.getName() : callee.getText();
  if (QUOTA_NAME.test(name)) return true;
  const first = call.getArguments()[0];
  return (
    name === "rpc" &&
    !!first &&
    (Node.isStringLiteral(first) || Node.isNoSubstitutionTemplateLiteral(first)) &&
    QUOTA_NAME.test(first.getLiteralValue())
  );
}

/**
 * A per-user quota checked through a variable: `const cap = await consumeQuota(user)`, then
 * `if (!cap.ok) return …`, before the AI is called. The `if` must test a result field (ok,
 * allowed, remaining, exceeded, limited) or compare a number, and return or throw. Reading a
 * credits column and only checking that the row exists doesn't count.
 */
function quotaRefuses(code: CodeModel, fn: Node): boolean {
  const decls = fn.getDescendantsOfKind(SyntaxKind.VariableDeclaration);
  const firstAi = Math.min(
    ...aiCallsIn(code, fn).map((c) => c.getStart()),
    Number.MAX_SAFE_INTEGER,
  );
  return fn.getDescendantsOfKind(SyntaxKind.IfStatement).some((s) => {
    if (s.getStart() > firstAi) return false;
    if (!REFUSES.test(s.getThenStatement().getText())) return false;
    const cond = s.getExpression();
    const condText = cond.getText();
    if (!/\.(ok|allowed|remaining|exceeded|limited|success)\b|[<>]=?\s*\d|\d\s*[<>]/.test(condText))
      return false;
    return [cond, ...cond.getDescendants()].filter(Node.isIdentifier).some((id) => {
      const init = decls.find((v) => v.getName() === id.getText())?.getInitializer();
      if (!init) return false;
      return [init, ...init.getDescendants()].filter(Node.isCallExpression).some(quotaCall);
    });
  });
}

const TOO_MANY = /\bstatus\s*:\s*429\b|\.status\(\s*429\s*\)|\b429\b\s*\)/;

/** Names a declaration binds: `x`, or each name in `{ a, b: c }` / `[a, b]`. */
function boundNames(d: Node): string[] {
  if (!Node.isVariableDeclaration(d)) return [];
  return [d.getNameNode(), ...d.getNameNode().getDescendants()]
    .filter(Node.isIdentifier)
    .filter((i) => {
      const parent = i.getParent();
      return !(Node.isBindingElement(parent) && parent.getPropertyNameNode() === i);
    })
    .map((i) => i.getText());
}

/** An `if` before `pos` that tests one of `names` and returns or throws. */
function refusesOn(fn: Node, names: readonly string[], pos: number): boolean {
  return fn
    .getDescendantsOfKind(SyntaxKind.IfStatement)
    .some(
      (s) =>
        s.getStart() < pos &&
        REFUSES.test(s.getThenStatement().getText()) &&
        [s.getExpression(), ...s.getExpression().getDescendants()]
          .filter(Node.isIdentifier)
          .some((i) => names.includes(i.getText())),
    );
}

/** The project helpers called (awaited into a variable) before `pos`, with what they bind. */
function helperResults(code: CodeModel, fn: Node, pos: number) {
  return fn
    .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
    .filter((d) => d.getStart() < pos)
    .flatMap((d) => {
      const init = d.getInitializer();
      const call = init && Node.isAwaitExpression(init) ? init.getExpression() : init;
      if (!call || !Node.isCallExpression(call)) return [];
      const callee = calleeOf(code, call);
      return callee ? [{ call, callee, names: boundNames(d) }] : [];
    });
}

/**
 * A "too many requests" refusal (429) in an `if` that compares a count or a time (`>= 5`,
 * `.length`, `Date.now() - …`), before the first AI call: in the handler, or in a project helper
 * that doesn't call the AI itself (passing on the provider's own 429 isn't a limit) and whose
 * result the handler refuses on.
 */
function limitIf(scope: Node, before: number): boolean {
  return scope.getDescendantsOfKind(SyntaxKind.IfStatement).some((s) => {
    if (s.getStart() > before) return false;
    const cond = s.getExpression().getText();
    return (
      TOO_MANY.test(s.getThenStatement().getText()) &&
      /[<>]=?|\.length\b|Date\.now\(\)|getTime\(\)/.test(cond) &&
      !/\bstatus\b/.test(cond)
    );
  });
}

function tooManyBefore(code: CodeModel, fn: Node): boolean {
  const firstAi = Math.min(
    ...aiCallsOf(code, fn).map((c) => (within(fn, c) ? c.getStart() : Number.MAX_SAFE_INTEGER)),
    ...fn
      .getDescendantsOfKind(SyntaxKind.CallExpression)
      .filter((c) => {
        const callee = calleeOf(code, c);
        return !!callee && callee !== fn && aiCallsIn(code, callee).length > 0;
      })
      .map((c) => c.getStart()),
    Number.MAX_SAFE_INTEGER,
  );
  if (firstAi === Number.MAX_SAFE_INTEGER) return false;
  if (limitIf(fn, firstAi)) return true;
  return helperResults(code, fn, firstAi).some(
    (h) =>
      aiCallsIn(code, h.callee).length === 0 &&
      limitIf(h.callee, Number.MAX_SAFE_INTEGER) &&
      refusesOn(fn, h.names, firstAi),
  );
}

/**
 * An API key from a request header, checked by a project helper that looks it up in a table
 * (`const { data } = await db.from(…).select(…).eq(col, key)…`) and refuses with 401/403 in an
 * `if` on that result, with the handler refusing on the helper's answer before the AI call. The
 * public `apikey` and `authorization` headers don't count.
 */
function keyHelperRefuses(code: CodeModel, fn: Node): boolean {
  const firstAi = Math.min(
    ...aiCallsOf(code, fn).map((c) => c.getStart()),
    Number.MAX_SAFE_INTEGER,
  );
  const keys = fn
    .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
    .filter((d) => {
      const m = /headers\.get\(\s*["'`]([^"'`]+)["'`]\s*\)/.exec(
        d.getInitializer()?.getText() ?? "",
      );
      const header = (m?.[1] ?? "").toLowerCase();
      return /(key|token)/.test(header) && !/^(apikey|authorization)$/.test(header);
    })
    .map((d) => d.getName());
  if (!keys.length) return false;
  return helperResults(code, fn, firstAi).some((h) => {
    const arg = h.call.getArguments()[0]?.getText() ?? "";
    if (!keys.includes(arg) || !refusesOn(fn, h.names, firstAi)) return false;
    const params =
      Node.isFunctionDeclaration(h.callee) ||
      Node.isArrowFunction(h.callee) ||
      Node.isFunctionExpression(h.callee)
        ? h.callee.getParameters().map((p) => p.getName())
        : [];
    const first = params[0];
    if (first === undefined) return false;
    const body = h.callee.getText();
    const lookup = new RegExp(
      `(?:const|let)\\s+\\{[^}]*?(?:data\\s*:\\s*)?(\\w+)[^}]*\\}\\s*=\\s*await[^;]*?\\.select\\([^;]*?\\.eq\\(\\s*["'\`][\\w.]+["'\`]\\s*,\\s*${first}\\s*\\)`,
    ).exec(body);
    const found = lookup?.[1];
    return (
      !!found &&
      // `if (!found)` or `if (error || !found)`: refusing when any part is true; never `&&`.
      [...body.matchAll(/if\s*\(([^{;]*)\)\s*\{?[^;]*?\b(401|403)\b/g)].some(
        (c) =>
          new RegExp(`(^|\\|\\|)\\s*!\\s*${found}\\s*(\\|\\||$)`).test((c[1] ?? "").trim()) &&
          !/&&/.test(c[1] ?? ""),
      )
    );
  });
}

export const ai01: Check = {
  id: "AI-01",
  run(ctx) {
    if (!usesAi(ctx)) return [];
    const code = ctx.code();
    const helpers = authHelpers(code);
    const demos = new Set(ctx.profile.publicAi.map((d) => d.route));
    const c = copyFor("AI-01");
    const out: Finding[] = [];
    for (const h of serverFunctions(code)) {
      if (h.method === "PAGE") continue;
      const calls = aiCallsOf(code, h.fn);
      if (!calls.length) continue;
      // Admin-only actions aren't open to anyone: only the owner's team can run up the bill.
      if (checksAdmin(code, helpers, h.fn)) continue;
      const loggedIn = checksLogin(code, helpers, h.fn) || keyHelperRefuses(code, h.fn);
      const limited = limitsIn(code, h.fn) || quotaRefuses(code, h.fn) || tooManyBefore(code, h.fn);
      const capped = capRefuses(code, h.fn);
      const tokens = calls.every((x) => TOKEN_CAP.test(x.getText()));
      const url = routeUrl(h.file);
      const demo = url !== null && demos.has(url);
      // CHECKS.md: fine when signed-in and rate-limited, or a declared public demo with a limit and a cap.
      if (loggedIn ? limited : demo && limited && capped) continue;
      // Limited and capped but open: it would be fine as a declared demo, so point to public_ai.
      const missing = [
        ...(loggedIn ? [] : [limited && capped ? AI_TEXT.missing.demo : AI_TEXT.missing.login]),
        ...(limited ? [] : [AI_TEXT.missing.limit]),
        ...(capped || loggedIn ? [] : [AI_TEXT.missing.cap]),
        ...(tokens ? [] : [AI_TEXT.missing.tokens]),
      ];
      out.push(
        makeFinding(ctx, {
          checkId: "AI-01",
          pack: "core",
          tracks: ["TT-03"],
          file: h.file,
          line: h.line,
          anchor: `${h.method}:ai`,
          title: c.says(""),
          explanation: c.explain(
            AI_TEXT.open(
              edgeFunctionName(h.file) && h.method === "ANY"
                ? `${HARD_TEXT.edgeFunction(edgeFunctionName(h.file) ?? "")} in ${h.file}`
                : `${h.method.replace(/^action:/, "")} in ${h.file}`,
              missing,
            ),
          ),
          evidence: calls[0]?.getText().split("\n")[0]?.slice(0, 160) ?? h.method,
          exposure: loggedIn ? "authenticated" : "public",
          touches: ["payments"],
          humanStep: AI_TEXT.spendStep(providerOf(code, calls)),
        }),
      );
    }
    return out;
  },
};

// ---------- AI-02 ----------

const SCHEMA_PARSE = /\.(parse|safeParse|parseAsync|safeParseAsync)$/;
const SANITISER =
  /^(DOMPurify\.sanitize|purify\.sanitize|sanitizeHtml|sanitize|escapeHtml|xss|filterXSS)$/;
/** A strict schema: every value is narrowed (enums, literals, numbers, booleans); a free `z.string()` is not. */
const STRICT_SCHEMA = (text: string) =>
  /z\.(enum|literal|nativeEnum|number|boolean|coerce\.number)\(/.test(text) &&
  !/z\.string\(\)(?!\.(uuid|regex|datetime|date|cuid2?|ulid)\()/.test(text) &&
  // Fields that let anything through make the whole schema loose.
  !/z\.(any|unknown|record|custom|instanceof|lazy)\(|\.(passthrough|catchall)\(/.test(text);

/** A schema's text: written inline, or the initializer of the variable it names. */
function schemaText(at: Node, v: Node | undefined): string {
  if (!v) return "";
  if (Node.isIdentifier(v))
    return declarationOf(at, v.getText())?.getInitializer()?.getText() ?? "";
  return v.getText();
}

/**
 * An AI call whose output the SDK itself validates against a strict schema: `generateObject` or
 * `streamObject` with a strict `schema`, or OpenAI's `response_format: zodResponseFormat(strict)`.
 */
function validatedOutput(call: CallExpression): boolean {
  const opts = call.getArguments().find(Node.isObjectLiteralExpression);
  if (!opts) return false;
  const prop = (key: string) => {
    const p = opts.getProperty(key);
    return p && Node.isPropertyAssignment(p)
      ? p.getInitializer()
      : p && Node.isShorthandPropertyAssignment(p)
        ? p.getNameNode()
        : undefined;
  };
  if (/^(generateObject|streamObject)$/.test(call.getExpression().getText()))
    return STRICT_SCHEMA(schemaText(call, prop("schema")));
  const format = prop("response_format");
  if (
    !format ||
    !Node.isCallExpression(format) ||
    format.getExpression().getText() !== "zodResponseFormat"
  )
    return false;
  return STRICT_SCHEMA(schemaText(call, format.getArguments()[0]));
}

/** Whether `call` cleans model output: a strict schema parse, or a known HTML sanitiser. */
function isCleaner(call: CallExpression): boolean {
  const t = call.getExpression().getText();
  if (SANITISER.test(t)) return true;
  if (!SCHEMA_PARSE.test(t)) return false;
  const receiver = t.replace(SCHEMA_PARSE, "");
  if (/^(JSON|Date|URL|marked|markdown|md|remark|Number|Object)$/.test(receiver)) return false;
  // The schema written inline, or declared by name in this file.
  const decl = declarationOf(call, receiver);
  return STRICT_SCHEMA(decl?.getInitializer()?.getText() ?? receiver);
}

const cleans = (n: Node) =>
  [n, ...n.getDescendants()].filter(Node.isCallExpression).some(isCleaner);

/** Whether an identifier in `n` was declared from a cleaning call. */
function cleanedName(fn: Node, n: Node): boolean {
  const ids = [n, ...n.getDescendants()].filter(Node.isIdentifier).map((i) => i.getText());
  return fn.getDescendantsOfKind(SyntaxKind.VariableDeclaration).some((d) => {
    const init = d.getInitializer();
    return (
      !!init &&
      ids.some((id) => d.getNameNode().getText().split(/\W+/).includes(id)) &&
      cleans(init)
    );
  });
}

const REDIRECT =
  /^(redirect|permanentRedirect|NextResponse\.redirect|Response\.redirect|res\.redirect)$/;

type AiSink = {
  kind: string;
  node: Node;
  args: Node[];
  base: "query" | "html" | "shell" | "fetch" | "file";
  redirect: boolean;
};

/** INJ-01's sinks plus redirects, inside `fn`. */
function aiSinks(fn: Node, path: string, sf: Node): AiSink[] {
  const file = sf.getSourceFile();
  return [
    ...sinksIn(fn, supabaseChains(path, file)).map((s) => ({
      kind: SINK_SAYS[s.kind],
      node: s.node,
      args: s.args,
      base: s.kind,
      redirect: false,
    })),
    ...fn
      .getDescendantsOfKind(SyntaxKind.CallExpression)
      .filter((x) => REDIRECT.test(x.getExpression().getText()))
      .map((x) => ({
        kind: AI_TEXT.redirectSink,
        node: x,
        args: x.getArguments().slice(0, 1),
        base: "fetch" as const,
        redirect: true,
      })),
  ];
}

/** Browser code rendering a chat's messages as raw HTML (`useChat()` → `dangerouslySetInnerHTML`). */
const CHAT_HOOK = /\b(useChat|useCompletion|useAssistant|useObject)\s*\(/;
const RAW_MARKDOWN = /rehypeRaw|allowDangerousHtml\s*:\s*true|skipHtml\s*:\s*false/;

/** Top-level named functions in a file (the ones calls can resolve to), and its default export. */
function namedFunctions(sf: Node): { name: string; fn: Node }[] {
  const out: { name: string; fn: Node }[] = [];
  if (!Node.isSourceFile(sf)) return out;
  for (const d of sf.getFunctions()) {
    const name = d.getName();
    if (name) out.push({ name, fn: d });
    if (d.isDefaultExport()) out.push({ name: "default", fn: d });
  }
  for (const v of sf.getVariableDeclarations()) {
    const init = v.getInitializer();
    if (init && (Node.isArrowFunction(init) || Node.isFunctionExpression(init)))
      out.push({ name: v.getName(), fn: init });
  }
  return out;
}

/**
 * A returned value that isn't the model's text any more: a comparison or check, a number or
 * boolean, an allow-listed pick (`LIST.includes(x) ? x : "general"`), JSX (escaped by React) or a
 * Response.
 */
function notRawText(e: Node): boolean {
  const t = e.getText();
  return (
    /^(Number|parseInt|parseFloat|Boolean)\(/.test(t) ||
    /\.includes\([^)]*\)\s*\?/.test(t) ||
    /^new\s+Response\(/.test(t) ||
    Node.isJsxElement(e) ||
    Node.isJsxSelfClosingElement(e) ||
    Node.isJsxFragment(e) ||
    (Node.isParenthesizedExpression(e) && notRawText(e.getExpression())) ||
    (Node.isBinaryExpression(e) &&
      /^(===|!==|==|!=|<|>|<=|>=|&&|\|\|)$/.test(e.getOperatorToken().getText()) &&
      !/^(&&|\|\|)$/.test(e.getOperatorToken().getText())) ||
    Node.isPrefixUnaryExpression(e)
  );
}

/**
 * Project functions that return model output: they call an AI (or a function already found to
 * return model output, so helpers two or three deep count) and return something made from its
 * answer, unchecked. A call to one of them is model output too (`const answer = await ask(q)`).
 */
function aiReturningFunctions(code: CodeModel): Set<string> {
  const out = new Set<string>();
  for (let pass = 0; pass < 3; pass++) {
    const before = out.size;
    for (const [path, sf] of code.files) {
      for (const { name, fn } of namedFunctions(sf)) {
        const key = `${path}#${name}`;
        if (out.has(key)) continue;
        const own = (n: Node) =>
          n.getFirstAncestor((a) => Node.isFunctionLikeDeclaration(a)) === fn;
        const sources = new Set<Node>([
          ...aiCallsIn(code, fn).filter((x) => !validatedOutput(x)),
          ...fn
            .getDescendantsOfKind(SyntaxKind.CallExpression)
            .filter((c) => own(c) && out.has(resolveCall(code, c) ?? "")),
        ]);
        if (!sources.size) continue;
        const raw = taintIn(fn, (n) => sources.has(n), [], false);
        const returned = [
          ...fn
            .getDescendantsOfKind(SyntaxKind.ReturnStatement)
            .filter(own)
            .map((r) => r.getExpression()),
          ...(Node.isArrowFunction(fn) && !Node.isBlock(fn.getBody()) ? [fn.getBody()] : []),
        ].filter((e): e is Node => !!e);
        if (returned.some((e) => raw(e) && !notRawText(e) && !cleans(e) && !cleanedName(fn, e)))
          out.add(key);
      }
    }
    if (out.size === before) break;
  }
  return out;
}

export const ai02: Check = {
  id: "AI-02",
  run(ctx) {
    if (!usesAi(ctx)) return [];
    const code = ctx.code();
    const c = copyFor("AI-02");
    const out: Finding[] = [];
    const seen = new Set<string>();
    const returnsAi = aiReturningFunctions(code);
    const report = (path: string, node: Node, kind: string, base: AiSink["base"], via?: string) => {
      const line = node.getStartLineNumber();
      if (seen.has(`${path}:${line}`)) return;
      seen.add(`${path}:${line}`);
      out.push(
        makeFinding(ctx, {
          checkId: "AI-02",
          pack: "core",
          tracks: ["TT-05"],
          file: path,
          line,
          anchor: `ai-output:${base}:${line}`,
          title: c.says(kind),
          explanation: c.explain(
            via
              ? `${AI_TEXT.output(path, kind)} (handed in by ${via})`
              : AI_TEXT.output(path, kind),
          ),
          evidence: node.getText().split("\n")[0]?.slice(0, 160) ?? "",
          exposure: "public",
          touches: base === "query" ? ["personal-data"] : [],
        }),
      );
    };
    const check = (
      path: string,
      fn: Node,
      tainted: (n: Node | undefined) => boolean,
      via?: string,
    ) => {
      for (const s of aiSinks(fn, path, fn)) {
        const hit = s.args.some((a) =>
          s.base === "fetch" && !s.redirect ? hostTainted(fn, a, tainted) : tainted(a),
        );
        if (hit && !guarded(s.base, fn.getText(), s.args.map((a) => a.getText()).join(" ")))
          report(path, s.node, s.kind, s.base, via);
      }
    };
    for (const [path, sf] of code.files) {
      if (code.directives.get(path)?.has("use client")) {
        // Client components: chat messages rendered as raw HTML, or markdown with raw HTML switched on.
        const text = sf.getFullText();
        if (!CHAT_HOOK.test(text)) continue;
        for (const attr of sf.getDescendantsOfKind(SyntaxKind.JsxAttribute)) {
          const name = attr.getNameNode().getText();
          const value = attr.getInitializer()?.getText() ?? "";
          if (
            name === "dangerouslySetInnerHTML" &&
            /\b(content|text|completion|parts)\b/.test(value) &&
            !/sanitize|DOMPurify/.test(value)
          )
            report(path, attr, SINK_SAYS.html, "html");
          if (name === "rehypePlugins" && RAW_MARKDOWN.test(value))
            report(path, attr, SINK_SAYS.html, "html");
        }
        continue;
      }
      const ownCall = (fn: Node) => (call: Node) =>
        call.getFirstAncestor((a) => Node.isFunctionLikeDeclaration(a)) === fn;
      const helperCalls = (fn: Node) =>
        fn
          .getDescendantsOfKind(SyntaxKind.CallExpression)
          .filter((call) => ownCall(fn)(call) && returnsAi.has(resolveCall(code, call) ?? ""));
      const fns = [
        ...sf.getDescendantsOfKind(SyntaxKind.FunctionDeclaration),
        ...sf.getDescendantsOfKind(SyntaxKind.ArrowFunction),
        ...sf.getDescendantsOfKind(SyntaxKind.FunctionExpression),
        ...sf.getDescendantsOfKind(SyntaxKind.MethodDeclaration),
      ].filter((fn) => aiCallsIn(code, fn).some(ownCall(fn)) || helperCalls(fn).length > 0);
      for (const fn of fns) {
        // Output the SDK already checked against a strict schema is clean from the start; a
        // project helper that returns model output is a source too.
        const sources = new Set<Node>([
          ...aiCallsIn(code, fn).filter((x) => !validatedOutput(x)),
          ...helperCalls(fn),
        ]);
        // Model output taints what is derived from it, until a strict schema or sanitiser cleans it.
        // Route params are request data, not AI output: INJ-01 covers those.
        const raw = taintIn(fn, (n) => Node.isCallExpression(n) && sources.has(n), [], false);
        const tainted = (n: Node | undefined) => !!n && raw(n) && !cleans(n) && !cleanedName(fn, n);
        check(path, fn, tainted);
        // Model output handed to a project helper: followed into the helper, one call deep.
        for (const call of fn.getDescendantsOfKind(SyntaxKind.CallExpression)) {
          const hot = call.getArguments().map((a) => tainted(a));
          if (!hot.some(Boolean)) continue;
          const key = resolveCall(code, call);
          if (!key || returnsAi.has(key)) continue;
          const [file = ""] = key.split("#");
          const callee = calleeOf(code, call);
          if (!callee || callee === fn || !Node.isFunctionLikeDeclaration(callee)) continue;
          const args = call.getArguments();
          const seed = callee.getParameters().flatMap((prm, i) => {
            if (!hot[i]) return [];
            const nn = prm.getNameNode();
            if (Node.isIdentifier(nn)) return [nn.getText()];
            // A destructured parameter: only the properties the caller fills with model output.
            const arg = args[i];
            const hotProps = new Set(
              arg && Node.isObjectLiteralExpression(arg)
                ? arg
                    .getProperties()
                    .filter(
                      (pp) =>
                        (Node.isPropertyAssignment(pp) && tainted(pp.getInitializer())) ||
                        (Node.isShorthandPropertyAssignment(pp) && tainted(pp.getNameNode())),
                    )
                    .map((pp) =>
                      Node.isPropertyAssignment(pp) || Node.isShorthandPropertyAssignment(pp)
                        ? pp.getName()
                        : "",
                    )
                : [],
            );
            return nn
              .getDescendantsOfKind(SyntaxKind.BindingElement)
              .filter(
                (b) =>
                  hotProps.size === 0 ||
                  hotProps.has(b.getPropertyNameNode()?.getText() ?? b.getName()),
              )
              .map((b) => b.getName());
          });
          if (!seed.length) continue;
          const inner = taintIn(callee, () => false, seed, false);
          check(
            file,
            callee,
            (n) => !!n && inner(n) && !cleans(n) && !cleanedName(callee, n),
            `${path}:${call.getStartLineNumber()}`,
          );
        }
      }
    }
    // A tool's arguments are model output too (`execute: ({ query }) => sql.unsafe(query)`).
    for (const tool of aiTools(code)) {
      const raw = taintIn(tool.handler, () => false, tool.argNames, false);
      check(
        tool.file,
        tool.handler,
        (n) => !!n && raw(n) && !cleans(n) && !cleanedName(tool.handler, n),
      );
    }
    return out;
  },
};

// ---------- tools ----------

export type AiTool = {
  name: string;
  file: string;
  /** Where the tool's work happens: an `execute` function, or a `case` in a dispatcher. */
  handler: Node;
  /** Names that hold the model's arguments inside the handler. */
  argNames: string[];
};

const OWNER_COLUMN =
  /^(user_id|owner_id|customer_id|author_id|created_by|profile_id|account_id|member_id)$/;
const PROPOSAL_TABLE = /(proposal|pending|draft|confirmation|approval)/i;
const MONEY_CALL =
  /(\.refund|refunds\.create|transfers?\.create|payouts?\.create|charges\.create|paymentIntents\.(create|capture)|payments\.capture)$/;
const MESSAGE_CALL =
  /(\.emails\.send|^sendMail|\.sendMail|sgMail\.send|\.sendSms|whatsapp\w*\.send|\.sendMessage|\.messages\.create)$/;
/** Messaging SDKs, so an AI SDK's `messages.create` is never read as sending a message. */
const MESSAGE_SDK =
  /^(twilio|resend|nodemailer|@sendgrid\/mail|postmark|@slack\/web-api|discord\.js|telegraf|node-telegram-bot-api|whatsapp)/;
const UNTRUSTED_TABLE =
  /(review|comment|message|ticket|post|email|upload|submission|feedback|chat|note|description)/i;
/** Database writes through libraries the engine can't read yet (Prisma, Drizzle, Mongo, raw SQL). */
const OTHER_DB_WRITE =
  /\bprisma\.\w+\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(|\bdb\.(insert|update|delete)\(|\.(insertOne|insertMany|updateOne|updateMany|deleteOne|deleteMany|findOneAndUpdate|findOneAndDelete|replaceOne)\(|\bsql`\s*(insert|update|delete)|\.(query|execute)\(\s*["'`]\s*(insert|update|delete)/i;
const OTHER_DB_DELETE =
  /\.(delete|deleteMany|deleteOne|findOneAndDelete)\(|\bdb\.delete\(|`\s*delete\b|["']\s*delete\b/i;

const paramsOf = (fn: Node): ParameterDeclaration[] =>
  Node.isFunctionDeclaration(fn) ||
  Node.isArrowFunction(fn) ||
  Node.isFunctionExpression(fn) ||
  Node.isMethodDeclaration(fn)
    ? fn.getParameters()
    : [];
const bindingNames = (p: ParameterDeclaration): string[] => {
  const n = p.getNameNode();
  return Node.isIdentifier(n)
    ? [n.getText()]
    : n.getDescendantsOfKind(SyntaxKind.BindingElement).map((b) => b.getName());
};
const paramNames = (fn: Node): string[] => paramsOf(fn).flatMap(bindingNames);

/** Where a function-calling loop keeps the model's tool calls and their arguments. */
const MODEL_ARGS =
  /\b(arguments|input|tool_calls?|toolCalls?|tool_use|toolUse|function_call|functionCall)\b/;

/** Variables inside `fn` that hold the model's tool calls or their arguments. */
function modelArgVars(fn: Node): string[] {
  const out: string[] = [];
  for (const d of fn.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const init = d.getInitializer();
    const loop = d.getFirstAncestorByKind(SyntaxKind.ForOfStatement);
    const from =
      init ?? (loop && within(loop.getInitializer(), d) ? loop.getExpression() : undefined);
    if (!from || !MODEL_ARGS.test(from.getText())) continue;
    const n = d.getNameNode();
    out.push(
      ...(Node.isIdentifier(n)
        ? [n.getText()]
        : n.getDescendantsOfKind(SyntaxKind.BindingElement).map((b) => b.getName())),
    );
  }
  return out;
}

/** Tool names declared for an AI SDK: `{ name: "x", parameters | input_schema }`, possibly inside `function: {}`. */
function declaredToolNames(code: CodeModel): Set<string> {
  const out = new Set<string>();
  for (const sf of code.files.values())
    for (const obj of sf.getDescendantsOfKind(SyntaxKind.ObjectLiteralExpression)) {
      const props = obj.getProperties().filter(Node.isPropertyAssignment);
      const name = props.find((p) => p.getName() === "name")?.getInitializer();
      if (!name || !Node.isStringLiteral(name)) continue;
      if (props.some((p) => /^(parameters|input_schema|inputSchema|schema)$/.test(p.getName())))
        out.add(name.getLiteralValue());
    }
  return out;
}

const fnOf = (n: Node | undefined): Node | null =>
  n && (Node.isArrowFunction(n) || Node.isFunctionExpression(n) || Node.isMethodDeclaration(n))
    ? n
    : null;
const stringProp = (obj: Node | undefined, key: string): string | undefined => {
  if (!obj || !Node.isObjectLiteralExpression(obj)) return undefined;
  const p = obj.getProperty(key);
  const v = p && Node.isPropertyAssignment(p) ? p.getInitializer() : undefined;
  return v && (Node.isStringLiteral(v) || Node.isNoSubstitutionTemplateLiteral(v))
    ? v.getLiteralValue()
    : undefined;
};

/** Every AI tool in the app and the code that runs it. */
export function aiTools(code: CodeModel): AiTool[] {
  const out: AiTool[] = [];
  const declared = declaredToolNames(code);
  for (const [path, sf] of code.files) {
    // Vercel AI SDK `tool({ execute })`, LangChain `tool(fn, { name })` and `new DynamicStructuredTool({ name, func })`.
    const builders: (CallExpression | NewExpression)[] = [
      ...sf.getDescendantsOfKind(SyntaxKind.CallExpression),
      ...sf.getDescendantsOfKind(SyntaxKind.NewExpression),
    ];
    for (const call of builders) {
      if (
        !/^(tool|createTool|DynamicStructuredTool|DynamicTool|StructuredTool)$/.test(
          call.getExpression().getText(),
        )
      )
        continue;
      const [first, second] = call.getArguments();
      let fn: Node | null;
      let name: string | undefined;
      if (first && Node.isObjectLiteralExpression(first)) {
        const exec = first.getProperty("execute") ?? first.getProperty("func");
        fn =
          exec && Node.isPropertyAssignment(exec)
            ? fnOf(exec.getInitializer())
            : exec && Node.isMethodDeclaration(exec)
              ? exec
              : null;
        name = stringProp(first, "name");
      } else {
        fn = fnOf(first);
        name = stringProp(second, "name");
      }
      if (!fn) continue;
      const holder = call.getParent();
      name ??=
        (holder && Node.isPropertyAssignment(holder) ? holder.getName() : undefined) ??
        (holder && Node.isVariableDeclaration(holder) ? holder.getName() : undefined) ??
        AI_TEXT.toolAt(call.getStartLineNumber());
      // The model's arguments arrive in the first parameter, often destructured: every field counts.
      const firstParam = paramsOf(fn)[0];
      out.push({
        name,
        file: path,
        handler: fn,
        argNames: firstParam ? bindingNames(firstParam) : [],
      });
    }
    // OpenAI / Anthropic function calling: a dispatcher that switches on the tool name.
    for (const sw of sf.getDescendantsOfKind(SyntaxKind.SwitchStatement)) {
      const clauses = sw.getCaseBlock().getClauses().filter(Node.isCaseClause);
      const names = clauses
        .map((cl) => cl.getExpression())
        .filter(Node.isStringLiteral)
        .map((l) => l.getLiteralValue());
      if (!names.some((n) => declared.has(n))) continue;
      const fn = sw.getFirstAncestor((a) => Node.isFunctionLikeDeclaration(a));
      if (!fn) continue;
      const switched = sw.getExpression().getText();
      const params = paramNames(fn).filter((p) => p !== switched);
      // In a route that runs the loop itself, the arguments are variables read from the tool calls.
      const args = [
        ...new Set([...params.filter((p) => /arg|input|param/i.test(p)), ...modelArgVars(fn)]),
      ];
      const argNames = args.length ? args : params.slice(-1);
      // Fall-through cases share the next clause's statements.
      clauses.forEach((cl, i) => {
        const e = cl.getExpression();
        if (!Node.isStringLiteral(e)) return;
        const body = clauses.slice(i).find((x) => x.getStatements().length > 0) ?? cl;
        out.push({ name: e.getLiteralValue(), file: path, handler: body, argNames });
      });
    }
  }
  return out;
}

export type ToolPowers = {
  tool: AiTool;
  writes: SupabaseChain[];
  money: boolean;
  message: boolean;
  /** A message whose recipient the model chooses. */
  messageToModel: boolean;
  remove: boolean;
  admin: boolean;
  /** Uses the admin client for anything, reads included (AI-05's private-data power). */
  adminAny: boolean;
  modelId: boolean;
  confirmed: boolean;
  proposalOnly: boolean;
  /** Writes through a database library the engine can't read (Prisma, Drizzle, Mongo, raw SQL). */
  otherWrites: boolean;
  /** Calls a database function (`rpc`), which may change any table. */
  rpcWrites: boolean;
  otherDelete: boolean;
  /** Tables read without an owner filter from the session, and every table read. */
  unscopedReads: string[];
  reads: string[];
  untrusted: string[];
  /** Tables of content others write, read beyond the signed-in user's own rows. */
  untrustedOthers: string[];
  fetchesModelUrl: boolean;
  /** Actions in promise terms: refund, pay, transfer, send-email, send-message, update:t, delete:t, insert:t. */
  actions: string[];
};

/** Whether a call's receiver comes from a messaging SDK (not an AI SDK's `messages.create`). */
function messagingCall(code: CodeModel, call: CallExpression): boolean {
  const t = call.getExpression().getText();
  if (!MESSAGE_CALL.test(t)) return false;
  if (!/\.messages\.create$/.test(t)) return true;
  const root = /^[\w$]+/.exec(t)?.[0] ?? "";
  if (fromAiSdk(code, call, root, false)) return false;
  // A messaging client imported from a project wrapper (`import { twilio } from "@/lib/twilio"`).
  return (
    fromPackage(code, call, root, (p) => MESSAGE_SDK.test(p)) ||
    [...(code.packageImports.get(fileOf(call)) ?? [])].some((p) => MESSAGE_SDK.test(p))
  );
}

/** A piece of code a tool runs: its handler, or a project helper it calls, with model-derived names. */
type Body = {
  node: Node;
  fromModel: (n: Node | undefined) => boolean;
  /** Where in the handler this code runs (a helper runs at its call). */
  at: (n: Node) => number;
  chains: SupabaseChain[];
};

/** The tool's handler and the project helpers it calls (one level deep), arguments traced into them. */
function bodiesOf(code: CodeModel, tool: AiTool): Body[] {
  const h = tool.handler;
  const chainsIn = (n: Node) =>
    supabaseChains(fileOf(n), n.getSourceFile()).filter((ch) => within(n, ch.node));
  const fromModel = taintIn(h, () => false, tool.argNames, false);
  const out: Body[] = [{ node: h, fromModel, at: (n) => n.getPos(), chains: chainsIn(h) }];
  const seen = new Set<Node>();
  for (const call of h.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = calleeOf(code, call);
    if (!callee || seen.has(callee) || within(callee, h) || within(h, callee)) continue;
    seen.add(callee);
    // Parameters that receive the model's arguments are model input inside the helper too.
    const params = paramsOf(callee);
    const seed = call.getArguments().flatMap((a, i) => {
      const p = params[i];
      return p && fromModel(a) ? bindingNames(p) : [];
    });
    const pos = call.getPos();
    out.push({
      node: callee,
      fromModel: taintIn(callee, () => false, seed, false),
      at: () => pos,
      chains: chainsIn(callee),
    });
  }
  return out;
}

/** What a tool can do, read from its handler and the project helpers it calls. */
export function powersOf(code: CodeModel, tool: AiTool): ToolPowers {
  const h = tool.handler;
  const bodies = bodiesOf(code, tool);
  const [own] = bodies;
  const bodyOf = new Map<Node, Body>();
  for (const b of bodies) for (const ch of b.chains) bodyOf.set(ch.node, b);
  const modelOf = (ch: SupabaseChain) => bodyOf.get(ch.node)?.fromModel ?? (() => false);
  const posOf = (n: Node) => {
    const b = bodies.find((x) => within(x.node, n));
    return b ? b.at(n) : n.getPos();
  };
  const chains = bodies.flatMap((b) => b.chains);
  const text = bodies.map((b) => stripComments(b.node.getText())).join("\n");
  const calls = bodies.flatMap((b) => b.node.getDescendantsOfKind(SyntaxKind.CallExpression));
  const callModel = (x: Node) => bodies.find((b) => within(b.node, x))?.fromModel ?? (() => false);
  const moneyCalls = calls.filter((x) => MONEY_CALL.test(x.getExpression().getText()));
  const messageCalls = calls.filter((x) => messagingCall(code, x));
  const writes = chains.filter(
    (ch) =>
      ch.kind === "rpc" ||
      ch.ops.some((o) => ["insert", "update", "upsert", "delete"].includes(o.name)),
  );
  const ownerValue = (obj: Node | undefined, model: (n: Node | undefined) => boolean) =>
    !!obj &&
    Node.isObjectLiteralExpression(obj) &&
    obj.getProperties().some((p) => {
      const key =
        Node.isPropertyAssignment(p) || Node.isShorthandPropertyAssignment(p) ? p.getName() : "";
      const value = Node.isPropertyAssignment(p)
        ? p.getInitializer()
        : Node.isShorthandPropertyAssignment(p)
          ? p.getNameNode()
          : undefined;
      return OWNER_COLUMN.test(key) && !model(value);
    });
  const scoped = (ch: SupabaseChain) =>
    ch.ops.some((o) => {
      const col = o.args[0];
      if (o.name === "match") return ownerValue(col, modelOf(ch));
      return (
        o.name === "eq" &&
        !!col &&
        Node.isStringLiteral(col) &&
        OWNER_COLUMN.test(col.getLiteralValue()) &&
        !modelOf(ch)(o.args[1])
      );
    });
  const usesAdmin = (ch: SupabaseChain) =>
    adminClient(code, ch.node.getFirstDescendantByKind(SyntaxKind.Identifier), ch.client);
  // A proposal: only inserts into a proposals table, through the user's own client, owned by the session's user.
  const ownedInsert = (ch: SupabaseChain) =>
    ch.ops.some((o) => o.name === "insert" && ownerValue(o.args[0], modelOf(ch)));
  const otherWrites = OTHER_DB_WRITE.test(text);
  const proposalOnly =
    writes.length > 0 &&
    writes.every(
      (w) =>
        PROPOSAL_TABLE.test(w.target ?? "") &&
        w.kind !== "rpc" &&
        w.ops.every((o) => o.name !== "update" && o.name !== "delete" && o.name !== "upsert") &&
        !usesAdmin(w) &&
        ownedInsert(w),
    ) &&
    !moneyCalls.length &&
    !messageCalls.length &&
    !otherWrites;
  // A confirmation counts only when the user's confirmed record is read from the database and the
  // tool refuses without it, before acting: a read whose result nothing checks confirms nothing.
  const firstAction = Math.min(
    ...[...writes.map((w) => posOf(w.node)), ...moneyCalls.map(posOf), ...messageCalls.map(posOf)],
  );
  const STATUS_OK = /status\s*[!=]==?\s*["'`](confirmed|approved)["'`]/;
  const confirmed = (own?.chains ?? []).some((ch) => {
    if (
      !PROPOSAL_TABLE.test(ch.target ?? "") ||
      !ch.ops.some((o) => o.name === "select") ||
      !scoped(ch) ||
      ch.node.getPos() >= firstAction
    )
      return false;
    const filtersStatus = ch.ops.some(
      (o) =>
        o.name === "eq" &&
        /["'`]status["'`]/.test(o.args[0]?.getText() ?? "") &&
        /["'`](confirmed|approved)["'`]/.test(o.args[1]?.getText() ?? ""),
    );
    const decl = ch.node.getFirstAncestorByKind(SyntaxKind.VariableDeclaration);
    if (!decl) return false;
    const n = decl.getNameNode();
    const held = new Set(
      Node.isIdentifier(n)
        ? [n.getText()]
        : n.getDescendantsOfKind(SyntaxKind.BindingElement).map((b) => b.getName()),
    );
    return h.getDescendantsOfKind(SyntaxKind.IfStatement).some((st) => {
      const cond = st.getExpression();
      return (
        st.getPos() > ch.node.getPos() &&
        st.getPos() < firstAction &&
        REFUSES.test(stripComments(st.getThenStatement().getText())) &&
        cond.getDescendantsOfKind(SyntaxKind.Identifier).some((i) => held.has(i.getText())) &&
        (filtersStatus || STATUS_OK.test(cond.getText()))
      );
    });
  });
  const fetchesModelUrl = calls.some(
    (x) =>
      /^(fetch|axios(\.\w+)?|got)$/.test(x.getExpression().getText()) &&
      callModel(x)(x.getArguments()[0]),
  );
  const messageToModel = messageCalls.some((x) =>
    x.getArguments().some((a) => {
      const model = callModel(x);
      if (!Node.isObjectLiteralExpression(a)) return model(a);
      const to = a.getProperty("to");
      return (
        !!to &&
        (Node.isShorthandPropertyAssignment(to)
          ? model(to.getNameNode())
          : Node.isPropertyAssignment(to) && model(to.getInitializer()))
      );
    }),
  );
  const actions = new Set<string>();
  if (moneyCalls.some((x) => /refund/i.test(x.getExpression().getText()))) actions.add("refund");
  if (moneyCalls.some((x) => /paymentIntents|charges|capture/.test(x.getExpression().getText())))
    actions.add("pay");
  if (moneyCalls.some((x) => /transfers?|payouts?/.test(x.getExpression().getText())))
    actions.add("transfer");
  if (messageCalls.some((x) => /emails\.send|sendMail|sgMail/.test(x.getExpression().getText())))
    actions.add("send-email");
  if (
    messageCalls.some((x) =>
      /sendSms|messages\.create|whatsapp|sendMessage/.test(x.getExpression().getText()),
    )
  )
    actions.add("send-message");
  for (const w of writes)
    for (const o of w.ops)
      if (["insert", "update", "upsert", "delete"].includes(o.name) && w.target)
        actions.add(`${o.name === "upsert" ? "update" : o.name}:${w.target}`);
  const reads = chains.filter((ch) => ch.ops.some((o) => o.name === "select") && !!ch.target);
  const untrusted = reads.filter((r) => UNTRUSTED_TABLE.test(r.target ?? ""));
  return {
    tool,
    writes,
    money: moneyCalls.length > 0,
    message: messageCalls.length > 0,
    messageToModel,
    remove:
      writes.some((w) => w.ops.some((o) => o.name === "delete")) ||
      (otherWrites && OTHER_DB_DELETE.test(text)),
    admin:
      writes.some(usesAdmin) ||
      (chains.some(usesAdmin) && (moneyCalls.length > 0 || messageCalls.length > 0)),
    adminAny: chains.some(usesAdmin),
    modelId: writes.some(
      (w) =>
        !PROPOSAL_TABLE.test(w.target ?? "") &&
        !scoped(w) &&
        w.ops.some((o) =>
          // `.match({ id })` carries the ID in its first argument, `.eq("id", id)` in its second.
          o.name === "match"
            ? modelOf(w)(o.args[0])
            : ["eq", "in"].includes(o.name) && o.args.slice(1).some((a) => modelOf(w)(a)),
        ),
    ),
    confirmed,
    proposalOnly,
    otherWrites,
    rpcWrites: writes.some((w) => w.kind === "rpc"),
    otherDelete: otherWrites && OTHER_DB_DELETE.test(text),
    unscopedReads: reads.filter((r) => !scoped(r) || usesAdmin(r)).map((r) => r.target ?? ""),
    reads: reads.map((r) => r.target ?? ""),
    untrusted: untrusted.map((r) => r.target ?? ""),
    untrustedOthers: untrusted.filter((r) => !scoped(r) || usesAdmin(r)).map((r) => r.target ?? ""),
    fetchesModelUrl,
    actions: [...actions],
  };
}

/** Whether a tool can change things or communicate outside without a human confirming. */
const actsAlone = (p: ToolPowers) =>
  !p.confirmed &&
  !p.proposalOnly &&
  (p.writes.length > 0 || p.money || p.message || p.fetchesModelUrl || p.otherWrites);

// ---------- AI-03 ----------

/** The exposure of whatever route reaches a tool: signed-in when every server function using it checks the login. */
function toolExposure(code: CodeModel, tool: AiTool): "public" | "authenticated" {
  const helpers = authHelpers(code);
  const users = serverFunctions(code).filter(
    (h) =>
      h.file === tool.file ||
      [...code.imports].some((e) => e.from === h.file && e.to === tool.file),
  );
  return users.length > 0 && users.every((h) => checksLogin(code, helpers, h.fn))
    ? "authenticated"
    : "public";
}

export const ai03: Check = {
  id: "AI-03",
  run(ctx) {
    if (!usesAi(ctx)) return [];
    const code = ctx.code();
    const c = copyFor("AI-03");
    const out: Finding[] = [];
    for (const tool of aiTools(code)) {
      const p = powersOf(code, tool);
      const changes = p.writes.length > 0 || p.money || p.message || p.otherWrites;
      if (!changes || p.proposalOnly) continue;
      const reason = p.admin
        ? "admin"
        : p.modelId
          ? "modelId"
          : (p.money || p.message || p.remove) && !p.confirmed
            ? "noConfirm"
            : null;
      if (!reason) continue;
      const table =
        p.writes.find((w) => !PROPOSAL_TABLE.test(w.target ?? ""))?.target ??
        p.writes[0]?.target ??
        null;
      const what = p.money
        ? AI_TEXT.toolWhat.money
        : p.message
          ? AI_TEXT.toolWhat.message
          : p.remove && table
            ? AI_TEXT.toolWhat.remove(words(table))
            : p.remove
              ? AI_TEXT.toolWhat.removeAny
              : table
                ? AI_TEXT.toolWhat.change(singular(table))
                : AI_TEXT.toolWhat.act;
      out.push(
        makeFinding(ctx, {
          checkId: "AI-03",
          pack: "core",
          tracks: ["TT-05"],
          file: tool.file,
          line: tool.handler.getStartLineNumber(),
          anchor: `tool:${tool.name}`,
          title: c.says(what),
          explanation: c.explain(AI_TEXT.tool[reason](tool.name, tool.file)),
          evidence: tool.handler.getText().split("\n")[0]?.slice(0, 160) ?? tool.name,
          exposure: toolExposure(code, tool),
          touches: p.money ? ["payments"] : ["personal-data"],
          subject: `tool:${tool.name}`,
        }),
      );
    }
    return out;
  },
};

// ---------- AI-05 ----------

/** Where an expression's value is written: a local or imported variable, or the object a project function returns. */
function sourcesOf(code: CodeModel, at: Node, value: Node, depth = 0): Node[] {
  if (depth > 3) return [value];
  if (Node.isIdentifier(value)) {
    const name = value.getText();
    const sf = at.getSourceFile();
    // Declared in the enclosing function (`const reviews = new DynamicStructuredTool(...)`), then the file.
    const scope = value.getFirstAncestor((a) => Node.isFunctionLikeDeclaration(a));
    const local =
      scope
        ?.getDescendantsOfKind(SyntaxKind.VariableDeclaration)
        .find((d) => d.getName() === name) ?? sf.getVariableDeclaration(name);
    if (local) return [local];
    for (const imp of sf.getImportDeclarations())
      if (
        imp.getNamedImports().some((n) => (n.getAliasNode()?.getText() ?? n.getName()) === name)
      ) {
        const target = code.resolve(fileOf(at), imp.getModuleSpecifierValue());
        const decl = target ? code.files.get(target)?.getVariableDeclaration(name) : undefined;
        if (decl) return [decl];
      }
    return [value];
  }
  if (Node.isCallExpression(value)) {
    const callee = calleeOf(code, value);
    return callee ? [callee] : [value];
  }
  if (Node.isObjectLiteralExpression(value) || Node.isArrayLiteralExpression(value)) {
    // Follow spreads (`{ ...readTools, ...writeTools(id) }`) and named elements (`[reviews, mail]`).
    const parts = [
      ...value.getDescendantsOfKind(SyntaxKind.SpreadAssignment).map((x) => x.getExpression()),
      ...value.getDescendantsOfKind(SyntaxKind.SpreadElement).map((x) => x.getExpression()),
      ...(Node.isArrayLiteralExpression(value)
        ? value.getElements().filter(Node.isIdentifier)
        : []),
      ...(Node.isObjectLiteralExpression(value)
        ? value
            .getProperties()
            .filter(Node.isShorthandPropertyAssignment)
            .map((x) => x.getNameNode())
        : []),
    ];
    return [value, ...parts.flatMap((x) => sourcesOf(code, at, x, depth + 1))];
  }
  return [value];
}

/** The tools a model call or agent builder is given, matched by where their handlers are, or by name in the same files. */
function toolsOfCall(code: CodeModel, call: CallExpression, all: readonly AiTool[]): AiTool[] {
  const t = call.getExpression().getText();
  let value: Node | undefined;
  if (/\.bindTools$/.test(t)) value = call.getArguments()[0];
  else {
    const opts = call.getArguments().find(Node.isObjectLiteralExpression);
    const prop = opts?.getProperty("tools");
    value =
      prop && Node.isPropertyAssignment(prop)
        ? prop.getInitializer()
        : prop && Node.isShorthandPropertyAssignment(prop)
          ? prop.getNameNode()
          : undefined;
    if (!value && /^AgentExecutor/.test(t)) value = call.getArguments()[1];
  }
  if (!value) return [];
  const sources = sourcesOf(code, call, value);
  const names = new Set<string>();
  for (const s of sources) {
    for (const l of s.getDescendantsOfKind(SyntaxKind.StringLiteral))
      names.add(l.getLiteralValue());
    for (const p of s.getDescendantsOfKind(SyntaxKind.PropertyAssignment)) names.add(p.getName());
  }
  const files = new Set([fileOf(call), ...sources.map(fileOf)]);
  const byPlace = all.filter((tool) => sources.some((s) => within(s, tool.handler)));
  // Dispatcher tools (OpenAI/Anthropic): named in the tools list and run from a file this call can reach.
  const byName = all.filter(
    (tool) =>
      names.has(tool.name) &&
      (files.has(tool.file) ||
        [...code.imports].some((e) => files.has(e.from) && e.to === tool.file)),
  );
  return [...new Set([...byPlace, ...byName])];
}

export const ai05: Check = {
  id: "AI-05",
  async run(ctx) {
    if (!usesAi(ctx)) return [];
    const code = ctx.code();
    const helpers = authHelpers(code);
    const schema = await ctx.schema();
    const sensitive = new Set([
      ...ctx.profile.sensitiveTables,
      ...(schema?.tables
        .filter((t) => t.columns.some((col) => OWNER_COLUMN.test(col.name)))
        .map((t) => t.name) ?? []),
    ]);
    const isPrivate = (t: string) => sensitive.has(t) && !ctx.profile.publicTables.includes(t);
    const all = aiTools(code);
    const handlers: RouteHandler[] = serverFunctions(code);
    const c = copyFor("AI-05");
    const out: Finding[] = [];
    for (const [path, sf] of code.files)
      for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
        if (!isAiCall(code, call) && !TOOL_BINDING.test(call.getExpression().getText())) continue;
        const tools = toolsOfCall(code, call, all);
        if (!tools.length) continue;
        const powers = tools.map((t) => powersOf(code, t));
        // Who can reach the agent: the server function it sits in, or those importing an agent built in a lib file.
        const h = handlers.find((x) => x.file === path && within(x.fn, call));
        const callers = h
          ? [h]
          : handlers.filter((x) =>
              [...code.imports].some((e) => e.from === x.file && e.to === path),
            );
        // [A] untrusted input: users other than the owner can reach it, or a tool returns what others
        // write: public content, or content tables read beyond the user's own rows (support tickets,
        // messages), even when those tables have an owner column.
        const untrusted = [
          ...new Set(
            powers.flatMap((p) => [
              ...p.untrusted.filter((t) => !isPrivate(t)),
              ...p.untrustedOthers,
            ]),
          ),
        ];
        const openToOthers =
          callers.length === 0 || callers.some((x) => !checksAdmin(code, helpers, x.fn));
        const a = openToOthers || untrusted.length > 0;
        // [B] private data: the admin client, or a private table read without the user's own filter. When
        // strangers' content flows in, even the user's own private data counts (a planted review can make
        // the assistant read your address and send it out).
        const privateTables = [
          ...new Set(
            powers.flatMap((p) => (untrusted.length ? p.reads : p.unscopedReads).filter(isPrivate)),
          ),
        ];
        const b = powers.some((p) => p.adminAny) || privateTables.length > 0;
        // [C] acting on its own: writes, money, messages or model-chosen URLs, with nobody confirming.
        const acting = powers.filter(actsAlone);
        if (!a || !b || !acting.length) continue;
        const money = acting.some((p) => p.money);
        const message = acting.some((p) => p.message);
        const raise = money || acting.some((p) => p.messageToModel);
        out.push(
          makeFinding(ctx, {
            checkId: "AI-05",
            pack: "core",
            tracks: ["TT-05"],
            file: path,
            line: call.getStartLineNumber(),
            anchor: `agent:${call.getStartLineNumber()}`,
            title: c.says(
              money
                ? AI_TEXT.trifectaWhat.money
                : message
                  ? AI_TEXT.trifectaWhat.message
                  : AI_TEXT.trifectaWhat.other,
            ),
            explanation: c.explain(
              AI_TEXT.trifecta(
                path,
                untrusted.length
                  ? AI_TEXT.powers.untrustedContent(untrusted.map(words).join(", "))
                  : AI_TEXT.powers.untrustedUsers,
                privateTables.length
                  ? AI_TEXT.powers.sensitive(privateTables.map(words).join(", "))
                  : AI_TEXT.powers.adminClient,
                AI_TEXT.powers.act(acting.map((p) => p.tool.name).join(", ")),
              ),
            ),
            evidence: call.getText().split("\n")[0]?.slice(0, 160) ?? "",
            exposure:
              callers.length > 0 && callers.every((x) => checksLogin(code, helpers, x.fn))
                ? "authenticated"
                : "public",
            touches: money ? ["payments", "personal-data"] : ["personal-data"],
            subject: acting.map((p) => `tool:${p.tool.name}`).join(","),
            ...(raise
              ? { severity: "critical" as const, severityReason: AI_TEXT.moneyOrMessages }
              : {}),
          }),
        );
      }
    return out;
  },
};

export const AI_CHECKS: Check[] = [ai01, ai02, ai03, ai05];
