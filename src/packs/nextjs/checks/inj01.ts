/**
 * INJ-01 · User input reaches SQL, raw HTML, shell or a request the server sends. See docs/CHECKS.md.
 * Follows request values (body, params, search params, form data, headers, cookies) within each
 * server entry point into dangerous places: PostgREST filter strings and raw SQL, raw HTML, shell
 * and code evaluation, fetches to a URL the user chooses (link previews, "import from URL",
 * webhooks), and file paths. Static, one function deep (v0.1).
 */
import { Node, SyntaxKind } from "ts-morph";
import type { Check } from "../../../engine/packs.js";
import type { Finding } from "../../../engine/finding.js";
import { makeFinding } from "../../../engine/make-finding.js";
import { supabaseChains, taintIn } from "../../../engine/code.js";
import { copyFor } from "../../../copy/checks.js";
import { authHelpers, checksLogin } from "../auth.js";
import { serverFunctions } from "./access.js";

type Sink = { kind: "query" | "html" | "shell" | "fetch" | "file"; node: Node; arg: Node };

const SQL_CALL = /(^|\.)(unsafe|\$queryRawUnsafe|\$executeRawUnsafe|query|execute|raw)$/;
const SHELL_CALL =
  /(^|\.)(exec|execSync|spawn|spawnSync|execFile|execFileSync|fork)$|^eval$|^Function$/;
const VM_CALL = /(^|\.)(runInNewContext|runInThisContext|runInContext|compileFunction)$/;
const FETCH_CALL =
  /^(fetch|axios|axios\.(get|post|put|request)|got|ky|request|undici\.request|http\.get|https\.get)$/;
const FILE_CALL =
  /(^|\.)(readFile|readFileSync|createReadStream|writeFile|writeFileSync|appendFile|unlink|unlinkSync|rm|rmSync|readdir|stat|open|sendFile)$/;

/** A value that a strict schema already narrowed: numbers, enums, UUIDs. */
const STRICT =
  /\bNumber\(|\bparseInt\(|\bparseFloat\(|z\.enum\(|\.uuid\(\)|z\.number\(|z\.coerce\.number|\.int\(\)|z\.boolean\(/;

const SINK_SAYS: Record<Sink["kind"], string> = {
  query: "your database query",
  html: "your web page",
  shell: "a command on your server",
  fetch: "a request your server makes",
  file: "a file path on your server",
};

function sinksIn(fn: Node, file: string, chains: ReturnType<typeof supabaseChains>): Sink[] {
  const out: Sink[] = [];
  // Shell and vm calls only count in files that import them (a RegExp's .exec isn't a shell).
  const source = fn.getSourceFile().getFullText();
  const shellImported = /["'](node:)?(child_process|vm)["']/.test(source);
  // PostgREST filter strings: .or() / .filter() / .textSearch() built from text.
  for (const ch of chains) {
    if (ch.node.getPos() < fn.getPos() || ch.node.getEnd() > fn.getEnd()) continue;
    for (const op of ch.ops)
      if (["or", "filter", "textSearch", "not"].includes(op.name)) {
        const arg = op.name === "or" ? op.args[0] : op.args[op.args.length - 1];
        if (arg) out.push({ kind: "query", node: op.call, arg });
      }
  }
  for (const call of fn.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const name = call.getExpression().getText();
    const args = call.getArguments();
    const first = args[0];
    if (!first) continue;
    if (SQL_CALL.test(name) && (Node.isTemplateExpression(first) || Node.isBinaryExpression(first)))
      out.push({ kind: "query", node: call, arg: first });
    else if (
      /^(eval|Function)$/.test(name) ||
      (shellImported && (SHELL_CALL.test(name) || VM_CALL.test(name)))
    )
      out.push({ kind: "shell", node: call, arg: first });
    else if (FETCH_CALL.test(name)) out.push({ kind: "fetch", node: call, arg: first });
    else if (FILE_CALL.test(name) && !/^(JSON|path|url)\./.test(name))
      out.push({ kind: "file", node: call, arg: first });
    else if (/^document\.write(ln)?$/.test(name))
      out.push({ kind: "html", node: call, arg: first });
  }
  for (const n of fn.getDescendantsOfKind(SyntaxKind.NewExpression))
    if (n.getExpression().getText() === "Function") {
      const a = n.getArguments()[0];
      if (a) out.push({ kind: "shell", node: n, arg: a });
    }
  for (const attr of fn.getDescendantsOfKind(SyntaxKind.JsxAttribute))
    if (attr.getNameNode().getText() === "dangerouslySetInnerHTML") {
      const init = attr.getInitializer();
      if (init) out.push({ kind: "html", node: attr, arg: init });
    }
  for (const b of fn.getDescendantsOfKind(SyntaxKind.BinaryExpression))
    if (
      b.getOperatorToken().getKind() === SyntaxKind.EqualsToken &&
      /\.(innerHTML|outerHTML)$/.test(b.getLeft().getText())
    )
      out.push({ kind: "html", node: b, arg: b.getRight() });
  void file;
  return out;
}

/** The guard that makes a sink safe, read from the function around it. */
function guarded(kind: Sink["kind"], fnText: string, arg: Node): boolean {
  const argText = arg.getText();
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

export const inj01: Check = {
  id: "INJ-01",
  run(ctx) {
    const code = ctx.code();
    const helpers = authHelpers(code);
    const c = copyFor("INJ-01");
    const out: Finding[] = [];
    for (const h of serverFunctions(code)) {
      const sf = code.files.get(h.file);
      if (!sf) continue;
      const tainted = taintIn(h.fn);
      const fnText = h.fn.getText();
      for (const s of sinksIn(h.fn, h.file, supabaseChains(h.file, sf))) {
        if (!tainted(s.arg) || guarded(s.kind, fnText, s.arg)) continue;
        // Values a strict schema already narrowed (numbers, enums, UUIDs) can't carry an attack.
        const ids = [s.arg, ...s.arg.getDescendants()]
          .filter(Node.isIdentifier)
          .map((i) => i.getText());
        const decls = h.fn.getDescendantsOfKind(SyntaxKind.VariableDeclaration).filter(
          (d) =>
            ids.includes(d.getName()) ||
            d
              .getNameNode()
              .getText()
              .split(/\W+/)
              .some((n) => ids.includes(n)),
        );
        if (decls.length && decls.every((d) => STRICT.test(d.getInitializer()?.getText() ?? "")))
          continue;
        const loggedIn = checksLogin(h.fn, helpers);
        const dangerous = s.kind === "query" || s.kind === "shell";
        out.push(
          makeFinding(ctx, {
            checkId: "INJ-01",
            pack: "nextjs",
            tracks: ["TT-02"],
            file: h.file,
            line: s.node.getStartLineNumber(),
            anchor: `${h.method}:${s.kind}:${s.node.getStartLineNumber()}`,
            title: c.says(SINK_SAYS[s.kind]),
            explanation: c.explain(`${h.file} passes request text into ${SINK_SAYS[s.kind]}`),
            evidence: s.node.getText().split("\n").join(" ").slice(0, 160),
            exposure: loggedIn ? "authenticated" : "public",
            touches: s.kind === "query" ? ["personal-data"] : [],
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
