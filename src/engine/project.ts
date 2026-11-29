/**
 * Code analysis over the app's TypeScript and JavaScript (ARCHITECTURE: Reading code). Files are
 * loaded into an in-memory ts-morph project from Himaya's own safe reader, so parsing never touches
 * anything outside the project and never runs project code.
 */
import { packageSpecifier } from "./specifiers.js";
import { Node, Project, SyntaxKind, type SourceFile } from "ts-morph";
import { posix } from "node:path";
import type { ProjectFile, TextReader } from "./files.js";
import { isRecord, parseJsonc } from "./configs.js";

export const CODE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;

export type EnvRead = {
  name: string;
  file: string;
  line: number;
  via: "process.env" | "import.meta.env" | "Deno.env";
  /** Inside getServerSideProps / getStaticProps in a Pages Router page: server only. */
  serverOnly: boolean;
};
export type ImportEdge = { from: string; to: string; typeOnly: boolean; specifier: string };

export type CodeModel = {
  project: Project;
  files: Map<string, SourceFile>;
  directives: Map<string, Set<"use client" | "use server">>;
  imports: ImportEdge[];
  /** Bare package imports per file (e.g. "server-only", "@supabase/supabase-js"). */
  packageImports: Map<string, Set<string>>;
  /** Files that run in the browser: "use client" files and everything they import. */
  clientReachable: Set<string>;
  envReads: EnvRead[];
  sourceFile(path: string): SourceFile | undefined;
  importersOf(path: string): string[];
  resolve(fromFile: string, specifier: string): string | null;
};

type PathAlias = { prefix: string; suffix: string; wildcard: boolean; targets: string[] };

function readAliases(
  files: readonly ProjectFile[],
  read: TextReader,
): { baseUrl: string; hasBaseUrl: boolean; aliases: PathAlias[] } {
  const tsconfig =
    files.find((f) => f.path === "tsconfig.json") ?? files.find((f) => f.path === "jsconfig.json");
  const parsed = tsconfig ? parseJsonc(read(tsconfig) ?? "") : null;
  const opts =
    parsed?.ok && isRecord(parsed.value) && isRecord(parsed.value.compilerOptions)
      ? parsed.value.compilerOptions
      : {};
  const baseUrl = typeof opts.baseUrl === "string" ? posix.normalize(opts.baseUrl) : ".";
  const aliases: PathAlias[] = [];
  if (isRecord(opts.paths)) {
    for (const [pattern, targets] of Object.entries(opts.paths)) {
      if (!Array.isArray(targets)) continue;
      const star = pattern.indexOf("*");
      aliases.push({
        prefix: star === -1 ? pattern : pattern.slice(0, star),
        suffix: star === -1 ? "" : pattern.slice(star + 1),
        wildcard: star !== -1,
        targets: targets.filter((t): t is string => typeof t === "string"),
      });
    }
  }
  return { baseUrl, hasBaseUrl: typeof opts.baseUrl === "string", aliases };
}

const PAGES_ENTRY = /^(src\/)?pages\/(?!api\/).+\.(tsx|jsx|ts|js)$/;
/** Pages Router data functions run only on the server; Next.js strips them from the browser bundle. */
const SERVER_DATA_FUNCTIONS = new Set(["getServerSideProps", "getStaticProps", "getStaticPaths"]);

/** True when a node sits inside getServerSideProps / getStaticProps / getStaticPaths. */
export function inServerDataFunction(node: Node): boolean {
  for (let a = node.getParent(); a; a = a.getParent()) {
    if (Node.isFunctionDeclaration(a) && SERVER_DATA_FUNCTIONS.has(a.getName() ?? "")) return true;
    if (
      (Node.isArrowFunction(a) || Node.isFunctionExpression(a)) &&
      Node.isVariableDeclaration(a.getParent())
    ) {
      const decl = a.getParent();
      if (decl && Node.isVariableDeclaration(decl) && SERVER_DATA_FUNCTIONS.has(decl.getName()))
        return true;
    }
  }
  return false;
}

/** True when this node in this file runs only on the server even though the file is browser code. */
export function serverOnlyNode(path: string, node: Node): boolean {
  return PAGES_ENTRY.test(path) && inServerDataFunction(node);
}

const EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"];

export { packageSpecifier };

export function buildCodeModel(
  allFiles: readonly ProjectFile[],
  read: TextReader,
  include: (f: ProjectFile) => boolean = () => true,
  /** Files that run in the browser without a "use client" marker (a Vite app's src/). */
  browserEntry: (path: string) => boolean = () => false,
): CodeModel {
  const project = new Project({
    useInMemoryFileSystem: true,
    skipLoadingLibFiles: true,
    compilerOptions: { allowJs: true, jsx: 1 /* preserve */, noResolve: true },
  });
  const files = new Map<string, SourceFile>();
  const known = new Set<string>();
  for (const f of allFiles) {
    if (!CODE_FILE.test(f.path) || f.path.endsWith(".d.ts") || !include(f)) continue;
    const text = read(f);
    if (text === null) continue;
    files.set(f.path, project.createSourceFile(`/${f.path}`, text, { overwrite: true }));
    known.add(f.path);
  }

  const { baseUrl, hasBaseUrl, aliases } = readAliases(allFiles, read);
  const tryFile = (candidate: string): string | null => {
    const c = posix.normalize(candidate).replace(/^\.\//, "");
    if (known.has(c)) return c;
    const noJs = c.replace(/\.(js|jsx|mjs|cjs)$/, "");
    for (const ext of EXTENSIONS) if (known.has(noJs + ext)) return noJs + ext;
    for (const ext of EXTENSIONS) if (known.has(`${c}/index${ext}`)) return `${c}/index${ext}`;
    return null;
  };
  const byLength = [...aliases].sort((a, b) => b.prefix.length - a.prefix.length);
  const resolve = (fromFile: string, specifier: string): string | null => {
    if (specifier.startsWith(".")) return tryFile(posix.join(posix.dirname(fromFile), specifier));
    for (const a of byLength) {
      const exact = !a.wildcard;
      if (
        exact
          ? specifier === a.prefix
          : specifier.startsWith(a.prefix) && specifier.endsWith(a.suffix)
      ) {
        const middle = specifier.slice(a.prefix.length, specifier.length - a.suffix.length);
        for (const t of a.targets) {
          const hit = tryFile(posix.join(baseUrl, t.replace("*", middle)));
          if (hit) return hit;
        }
      }
    }
    // "@/x" with no alias for it: Next.js's default mapping (project root, or src/). No npm
    // package name can start with "@/", so this never shadows a dependency.
    if (specifier.startsWith("@/") && !byLength.some((a) => specifier.startsWith(a.prefix))) {
      const rest = specifier.slice(2);
      return tryFile(rest) ?? tryFile(`src/${rest}`);
    }
    // Imports relative to an explicit baseUrl ("lib/db" with baseUrl ".").
    return hasBaseUrl ? tryFile(posix.join(baseUrl, specifier)) : null;
  };

  const directives = new Map<string, Set<"use client" | "use server">>();
  const imports: ImportEdge[] = [];
  const packageImports = new Map<string, Set<string>>();
  const envReads: EnvRead[] = [];

  for (const [path, sf] of files) {
    const dirs = new Set<"use client" | "use server">();
    for (const st of sf.getStatements()) {
      if (!Node.isExpressionStatement(st)) break;
      const expr = st.getExpression();
      if (!Node.isStringLiteral(expr)) break;
      const v = expr.getLiteralValue();
      if (v === "use client" || v === "use server") dirs.add(v);
    }
    directives.set(path, dirs);

    const addSpecifier = (specifier: string, typeOnly: boolean) => {
      const to = resolve(path, specifier);
      if (to) imports.push({ from: path, to, typeOnly, specifier });
      else if (!specifier.startsWith(".")) {
        const set = packageImports.get(path) ?? new Set<string>();
        set.add(packageSpecifier(specifier));
        packageImports.set(path, set);
      }
    };
    const isPagesEntry = PAGES_ENTRY.test(path) && !/\/_document\.[jt]sx?$/.test(path);
    for (const decl of sf.getImportDeclarations()) {
      const named = decl.getNamedImports();
      // In a Pages Router page, an import used only inside getServerSideProps / getStaticProps is
      // removed from the browser bundle by Next.js, so it doesn't make that module browser code.
      const bindings = [
        decl.getDefaultImport(),
        decl.getNamespaceImport(),
        ...named.map((n) => n.getAliasNode() ?? n.getNameNode()),
      ]
        .filter((b): b is NonNullable<typeof b> => b !== undefined)
        .map((b) => b.getText());
      const serverDataOnly =
        isPagesEntry &&
        bindings.length > 0 &&
        bindings.every((name) => {
          const refs = sf
            .getDescendantsOfKind(SyntaxKind.Identifier)
            .filter(
              (id) =>
                id.getText() === name && !id.getFirstAncestorByKind(SyntaxKind.ImportDeclaration),
            );
          return refs.length > 0 && refs.every((id) => inServerDataFunction(id));
        });
      const allTypes =
        serverDataOnly ||
        decl.isTypeOnly() ||
        (named.length > 0 &&
          !decl.getDefaultImport() &&
          !decl.getNamespaceImport() &&
          named.every((n) => n.isTypeOnly()));
      addSpecifier(decl.getModuleSpecifierValue(), allTypes);
    }
    for (const decl of sf.getExportDeclarations()) {
      const spec = decl.getModuleSpecifierValue();
      if (spec) addSpecifier(spec, decl.isTypeOnly());
    }
    for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const callee = call.getExpression();
      const arg = call.getArguments()[0];
      if (
        (callee.getKind() === SyntaxKind.ImportKeyword || callee.getText() === "require") &&
        arg &&
        Node.isStringLiteral(arg)
      ) {
        addSpecifier(arg.getLiteralValue(), false);
      }
    }

    for (const pa of sf.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
      const target = pa.getExpression().getText();
      const via =
        target === "process.env"
          ? "process.env"
          : target === "import.meta.env"
            ? "import.meta.env"
            : null;
      if (via)
        envReads.push({
          name: pa.getName(),
          file: path,
          line: pa.getStartLineNumber(),
          via,
          serverOnly: serverOnlyNode(path, pa),
        });
    }
    for (const ea of sf.getDescendantsOfKind(SyntaxKind.ElementAccessExpression)) {
      const target = ea.getExpression().getText();
      const arg = ea.getArgumentExpression();
      if (
        (target === "process.env" || target === "import.meta.env") &&
        arg &&
        Node.isStringLiteral(arg)
      ) {
        envReads.push({
          name: arg.getLiteralValue(),
          file: path,
          line: ea.getStartLineNumber(),
          via: target,
          serverOnly: serverOnlyNode(path, ea),
        });
      }
    }
    for (const decl of sf.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
      const init = decl.getInitializer()?.getText();
      const name = decl.getNameNode();
      if (
        (init === "process.env" || init === "import.meta.env") &&
        Node.isObjectBindingPattern(name)
      ) {
        for (const el of name.getElements()) {
          envReads.push({
            name: el.getPropertyNameNode()?.getText() ?? el.getName(),
            file: path,
            line: el.getStartLineNumber(),
            via: init,
            serverOnly: serverOnlyNode(path, el),
          });
        }
      }
    }
    for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      if (call.getExpression().getText() === "Deno.env.get") {
        const arg = call.getArguments()[0];
        if (arg && Node.isStringLiteral(arg))
          envReads.push({
            name: arg.getLiteralValue(),
            file: path,
            line: call.getStartLineNumber(),
            via: "Deno.env",
            serverOnly: false,
          });
      }
    }
  }

  // Browser reachability: "use client" entries and everything they import (except type-only imports).
  const clientReachable = new Set<string>();
  // Pages Router pages (not API routes) are rendered in the browser as well as on the server.
  const pagesEntry = (p: string) => PAGES_ENTRY.test(p) && !/\/_document\.[jt]sx?$/.test(p);
  const queue = [...directives]
    .filter(([p, d]) => d.has("use client") || pagesEntry(p) || browserEntry(p))
    .map(([p]) => p);
  while (queue.length) {
    const next = queue.pop();
    if (next === undefined || clientReachable.has(next)) continue;
    // A "use server" module imported by client code becomes a call to the server, not browser code.
    if (directives.get(next)?.has("use server") && !directives.get(next)?.has("use client"))
      continue;
    clientReachable.add(next);
    for (const edge of imports) if (edge.from === next && !edge.typeOnly) queue.push(edge.to);
  }

  return {
    project,
    files,
    directives,
    imports,
    packageImports,
    clientReachable,
    envReads,
    sourceFile: (p) => files.get(p),
    importersOf: (p) => [
      ...new Set(imports.filter((e) => e.to === p && !e.typeOnly).map((e) => e.from)),
    ],
    resolve,
  };
}

/** Whether a file imports `server-only` (Next.js's guard against bundling into the browser). */
export function importsServerOnly(model: CodeModel, path: string): boolean {
  return model.packageImports.get(path)?.has("server-only") ?? false;
}
