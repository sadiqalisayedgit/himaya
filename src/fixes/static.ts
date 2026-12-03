/**
 * Fixes whose proof is a static re-check (ARCHITECTURE: Proving fixes, SEC, HARD, AGENT and DEPS
 * checks): secrets, config hardening, coding-agent configs and dependencies. Each finding becomes
 * one probe, "this is still reported", matched by its stable ID; a few checks add their own
 * legitimate-use probe. Patches edit the files the finding names, nothing else, and anything only
 * the owner can do (rotate a key, run the package manager) is a human step, never done here.
 */
import { Node, Project, SyntaxKind, type ObjectLiteralExpression } from "ts-morph";
import type { Finding } from "../engine/finding.js";
import { findingId } from "../engine/finding.js";
import { isRecord, parseJsonc } from "../engine/configs.js";
import { createHash } from "node:crypto";
import { mayBePlanted, reportedInvisible } from "../packs/core/checks/agent.js";
import { shippedShields } from "../data/shields.js";
import { installedPackages } from "../engine/lockfile.js";
import { satisfies } from "../engine/versions.js";
import type { FileEdit } from "./diff.js";
import type { Tree } from "../proofs/tree.js";
import type { FixPatch, FixSpec, Json, ProbeResult } from "../proofs/types.js";
import { STATIC_FIX } from "../copy/fix-steps.js";
import { RATE_LIMIT_HELPER, SECURITY_HELPER } from "./code-edit.js";

// ---------- shared ----------

const obj = (v: Json | undefined): Record<string, Json> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? v : {};
const arr = (v: Json | undefined): Json[] => (Array.isArray(v) ? v : []);
const str = (v: Json | undefined): string => (typeof v === "string" ? v : "");

/** One probe per finding: its title and file, numbered when two would read the same. */
function findingParams(findings: readonly Finding[]): Json {
  const seen = new Map<string, number>();
  return {
    findings: findings.map((f) => {
      const base = `${f.title.replace(/\.$/, "")} (${f.location.file})`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return { id: f.id, name: n > 1 ? `${base} #${n}` : base };
    }),
  };
}

async function stillReported(tree: Tree, check: string, params: Json): Promise<ProbeResult[]> {
  const now = new Set((await tree.findings(check)).map((f) => f.id));
  return arr(obj(params).findings)
    .map(obj)
    .map((f) => ({ name: str(f.name), legit: false, held: !now.has(str(f.id)) }));
}

const edit = (
  tree: Overlay,
  path: string,
  change: (text: string) => string | null,
): FileEdit | null => {
  const before = tree.text(path);
  if (before === null) return null;
  const after = change(before);
  return after === null || after === before ? null : tree.record({ path, before, after });
};

/** Adds lines to .gitignore (creating it), skipping ones already there. */
function gitignoreEdit(tree: Overlay, lines: readonly string[], why: string): FileEdit | null {
  const before = tree.text(".gitignore");
  const have = new Set((before ?? "").split("\n").map((l) => l.trim()));
  const add = lines.filter((l) => !have.has(l));
  if (!add.length) return null;
  const base =
    before === null ? "" : before.endsWith("\n") || before === "" ? before : `${before}\n`;
  return tree.record({ path: ".gitignore", before, after: `${base}# ${why}\n${add.join("\n")}\n` });
}

/**
 * The project as this patch has changed it so far: each edit is recorded, and later reads see it,
 * so two edits to one file (two dependencies in package.json) build on each other.
 */
class Overlay {
  private now = new Map<string, string | null>();
  constructor(private readonly tree: Tree) {}
  get ctx() {
    return this.tree.ctx;
  }
  text(path: string): string | null {
    return this.now.has(path) ? (this.now.get(path) ?? null) : this.tree.text(path);
  }
  record(e: FileEdit | null): FileEdit | null {
    if (e) this.now.set(e.path, e.after);
    return e;
  }
}

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

function readJson(tree: Overlay, path: string): Record<string, unknown> | null {
  const text = tree.text(path);
  const parsed = text === null ? null : parseJsonc(text);
  return parsed?.ok && isRecord(parsed.value) ? parsed.value : null;
}

const done = (p: FixPatch | null) => Promise.resolve(p);
const merge = (edits: (FileEdit | null)[]): FileEdit[] => {
  const out: FileEdit[] = [];
  for (const e of edits) {
    if (!e) continue;
    const prior = out.find((x) => x.path === e.path);
    if (prior) prior.after = e.after;
    else out.push({ ...e });
  }
  return out;
};

function staticSpec(
  checkId: string,
  steps: readonly string[],
  patch: (findings: readonly Finding[], tree: Overlay) => Promise<FixPatch | null>,
  legit?: (tree: Tree, params: Json) => Promise<ProbeResult[]>,
  extraParams?: (findings: readonly Finding[], tree: Tree) => Json,
): FixSpec {
  return {
    checkId,
    kind: "static",
    steps,
    params: (findings, tree) =>
      Promise.resolve({
        ...obj(findingParams(findings)),
        ...(extraParams ? obj(extraParams(findings, tree)) : {}),
      }),
    probes: async (tree, params) => [
      ...(await stillReported(tree, checkId, params)),
      ...(legit ? await legit(tree, params) : []),
    ],
    patch: (findings, tree) => patch(findings, new Overlay(tree)),
  };
}

// ---------- SEC-01 ----------

/**
 * Takes a server secret out of browser code: the declaration that reads it goes, and browser files
 * that imported it lose the import, each use becoming `undefined` with a comment saying why. A
 * browser can never hold a server secret, so nothing there can rely on it. If server code imports
 * it, the code must move and Himaya leaves the fix to a person.
 */
const SEC01_NOTE = "/* Himaya SEC-01: a server secret can't be read in the browser */";

function dropImportAndUses(path: string, text: string, name: string): string | null {
  const sf = new Project({ useInMemoryFileSystem: true }).createSourceFile(`/${path}`, text);
  let found = false;
  for (const d of sf.getImportDeclarations())
    for (const n of d.getNamedImports())
      if (n.getName() === name) {
        found = true;
        if (d.getNamedImports().length === 1 && !d.getDefaultImport() && !d.getNamespaceImport())
          d.remove();
        else n.remove();
      }
  if (!found) return null;
  for (const id of sf.getDescendantsOfKind(SyntaxKind.Identifier).reverse())
    if (id.getText() === name && !id.wasForgotten()) id.replaceWithText(`undefined ${SEC01_NOTE}`);
  return sf.getFullText();
}

const sec01 = staticSpec("SEC-01", STATIC_FIX.sec01, (findings, tree) => {
  const edits: (FileEdit | null)[] = [];
  const code = tree.ctx.code();
  for (const f of findings) {
    const file = f.location.file;
    const sf = code.files.get(file);
    const decl = sf
      ?.getVariableStatements()
      .find(
        (s) => s.getStartLineNumber() <= f.location.line && s.getEndLineNumber() >= f.location.line,
      );
    const names = decl?.getDeclarations().map((d) => d.getName()) ?? [];
    if (!sf || !decl || names.length !== 1) return done(null);
    const name = names[0] ?? "";
    if (
      sf.getDescendantsOfKind(SyntaxKind.Identifier).filter((i) => i.getText() === name).length > 1
    ) {
      // Browser code that uses the key itself: in a Vite app with Supabase edge functions, the
      // function using it moves to an edge function; otherwise it's a person's job.
      const moved = moveToEdge(tree, file, name, decl.getText());
      if (!moved) return done(null);
      edits.push(...moved);
      continue;
    }
    const importers = [...code.files.entries()]
      .filter(([p, other]) =>
        other
          .getImportDeclarations()
          .some(
            (d) =>
              code.resolve(p, d.getModuleSpecifierValue()) === file &&
              d.getNamedImports().some((n) => n.getName() === name),
          ),
      )
      .map(([p]) => p);
    if (importers.some((p) => !code.clientReachable.has(p))) return done(null);
    for (const p of importers)
      edits.push(edit(tree, p, (text) => dropImportAndUses(p, text, name)));
    const startLine = decl.getStartLineNumber() - 1;
    const endLine = decl.getEndLineNumber() - 1;
    edits.push(
      edit(tree, file, (text) => {
        const lines = text.split("\n");
        // Comment lines directly above that describe it go with it.
        let from = startLine;
        while (from > 0 && /^\s*\/\//.test(lines[from - 1] ?? "")) from--;
        lines.splice(from, endLine - from + 1);
        if (from > 0 && (lines[from - 1] ?? "").trim() === "" && (lines[from] ?? "").trim() === "")
          lines.splice(from, 1);
        return lines.join("\n");
      }),
    );
    // The browser-visible name goes from env files too: renamed, or dropped where the server-only
    // name is already there. (Edits to files with values are held back from the patch.)
    const variable = /(?:process\.env|import\.meta\.env)\.([A-Za-z0-9_]+)/.exec(
      decl.getText(),
    )?.[1];
    const bare = variable?.replace(/^(NEXT_PUBLIC_|VITE_|EXPO_PUBLIC_)/, "");
    if (variable && bare && bare !== variable)
      for (const envFile of tree.ctx.files.filter((x) => /(^|\/)\.env[^/]*$/.test(x.path)))
        edits.push(
          edit(tree, envFile.path, (text) => {
            const has = new RegExp(`^\\s*${bare}\\s*=`, "m").test(text);
            const re = new RegExp(`^(\\s*)${variable}(\\s*=)`, "m");
            if (!re.test(text)) return null;
            return has
              ? text
                  .split("\n")
                  .filter((l) => !re.test(l))
                  .join("\n")
              : text.replace(re, `$1${bare}$2`);
          }),
        );
  }
  return done({ edits: merge(edits), humanSteps: [STATIC_FIX.rotate] });
});

/**
 * SEC-01 in a Vite app with Supabase edge functions: the one exported function that uses the key
 * moves, body unchanged, into an edge function that reads the key from its own secrets, checks the
 * login and limits use. The browser function becomes a call to it.
 */
function moveToEdge(
  tree: Overlay,
  file: string,
  name: string,
  declText: string,
): FileEdit[] | null {
  const d = tree.ctx.discovered;
  if (!d.vite.present || !d.supabase.present || !file.startsWith("src/")) return null;
  const variable = /import\.meta\.env\.([A-Za-z0-9_]+)/.exec(declText)?.[1];
  const bare = variable?.replace(/^VITE_/, "");
  const text = tree.text(file);
  if (!variable || !bare || bare === variable || text === null) return null;
  const sf = new Project({ useInMemoryFileSystem: true }).createSourceFile(`/${file}`, text);
  const users = sf
    .getFunctions()
    .filter(
      (f) =>
        f.isExported() &&
        f.getDescendantsOfKind(SyntaxKind.Identifier).some((i) => i.getText() === name),
    );
  const fn = users[0];
  if (users.length !== 1 || !fn || !fn.getName() || !fn.getBody()) return null;
  const others = sf
    .getDescendantsOfKind(SyntaxKind.Identifier)
    .filter(
      (i) => i.getText() === name && !(i.getPos() >= fn.getPos() && i.getEnd() <= fn.getEnd()),
    );
  if (others.length !== 1) return null; // only the declaration itself
  const params = fn
    .getParameters()
    .map((p) => ({ name: p.getName(), type: p.getTypeNode()?.getText() ?? "unknown" }));
  if (params.some((p) => !/^[A-Za-z_$][\w$]*$/.test(p.name))) return null;
  const client = [...tree.ctx.code().files.entries()].find(
    ([p, x]) =>
      p.startsWith("src/") &&
      x
        .getVariableDeclarations()
        .some(
          (v) => v.isExported() && /createClient\s*\(/.test(v.getInitializer()?.getText() ?? ""),
        ),
  );
  const clientName = client?.[1]
    .getVariableDeclarations()
    .find((v) => v.isExported())
    ?.getName();
  if (!client || !clientName) return null;
  const fname = fn.getName() ?? "";
  const slug = fname.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
  const edge = `supabase/functions/${slug}/index.ts`;
  if (tree.text(edge) !== null) return null;
  const cors = tree.text("supabase/functions/_shared/cors.ts") !== null;
  const ret = /^Promise<(.+)>$/.exec(fn.getReturnTypeNode()?.getText() ?? "")?.[1] ?? "unknown";
  const names = params.map((p) => p.name).join(", ");
  const edgeText = `import { createClient } from "npm:@supabase/supabase-js@2";
${cors ? 'import { corsHeaders } from "../_shared/cors.ts";\n' : ""}import { rateLimit } from "../_shared/himaya-rate-limit.ts";
import { securityEvent } from "../_shared/himaya-security.ts";

/**
 * Added by Himaya (SEC-01): ${fname} runs here, on the server, so ${bare} never reaches the browser.
 * Signed-in users only, and a limit per user, so nobody can run up the bill.
 */
${cors ? "" : 'const corsHeaders = { "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };\n'}const ${name} = Deno.env.get("${bare}") ?? "";

async function ${fname}(${fn
    .getParameters()
    .map((p) => p.getText())
    .join(
      ", ",
    )})${fn.getReturnTypeNode() ? `: ${fn.getReturnTypeNode()?.getText() ?? ""}` : ""} ${fn.getBody()?.getText() ?? "{}"}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const himayaAuth = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_ANON_KEY") ?? "", {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: { user } } = await himayaAuth.auth.getUser();
  if (!user) {
    securityEvent("auth.denied", { where: "${slug}" });
    return new Response(JSON.stringify({ error: "Sign in first." }), { status: 401, headers: { ...corsHeaders, "content-type": "application/json" } });
  }
  if (!rateLimit(\`${slug}:\${user.id}\`, 20, 60 * 60_000)) {
    securityEvent("rate.limited", { where: "${slug}" });
    return new Response(JSON.stringify({ error: "Too many requests. Try again later." }), { status: 429, headers: { ...corsHeaders, "content-type": "application/json" } });
  }
  const { ${names} } = (await req.json()) as { ${params.map((p) => `${p.name}: ${p.type}`).join("; ")} };
  const result = await ${fname}(${names});
  return new Response(JSON.stringify({ result }), { headers: { ...corsHeaders, "content-type": "application/json" } });
});
`;
  // The browser side: the key goes, and the function asks the edge function instead.
  fn.setBodyText(`// Himaya SEC-01: ${bare} stays on the server; the ${slug} edge function does this now.
const { data, error } = await ${clientName}.functions.invoke("${slug}", { body: { ${names} } });
if (error) throw error;
return (data as { result: ${ret} }).result;`);
  for (const st of sf.getVariableStatements())
    if (st.getDeclarations().some((x) => x.getName() === name)) st.remove();
  const spec = client[0].replace(/^src\//, "@/").replace(/\.(t|j)sx?$/, "");
  const usesAlias = /["']@\//.test(text);
  if (
    !sf
      .getImportDeclarations()
      .some((x) => x.getNamedImports().some((n) => n.getName() === clientName))
  )
    sf.insertImportDeclaration(0, {
      namedImports: [clientName],
      moduleSpecifier: usesAlias
        ? spec
        : `./${
            client[0]
              .split("/")
              .pop()
              ?.replace(/\.(t|j)sx?$/, "") ?? ""
          }`,
    });
  const sharedHelpers = [
    { path: "supabase/functions/_shared/himaya-rate-limit.ts", body: RATE_LIMIT_HELPER },
    { path: "supabase/functions/_shared/himaya-security.ts", body: SECURITY_HELPER },
  ].filter((h) => tree.text(h.path) === null);
  const out: FileEdit[] = [
    { path: file, before: text, after: sf.getFullText() },
    { path: edge, before: null, after: edgeText },
    ...sharedHelpers.map((h) => ({ path: h.path, before: null, after: h.body })),
  ];
  // The env example names the server-only secret.
  const ex = tree.text(".env.example");
  if (ex !== null && new RegExp(`^${variable}=`, "m").test(ex))
    out.push({
      path: ".env.example",
      before: ex,
      after: ex.replace(new RegExp(`^${variable}=`, "m"), `${bare}=`),
    });
  return out;
}

// ---------- SEC-02 ----------

const MCP_FILE =
  /^(\.mcp\.json|\.cursor\/mcp\.json|\.vscode\/mcp\.json|\.amazonq\/(default\.json|mcp\.json)|\.gemini\/settings\.json|\.windsurf\/mcp\.json|\.roo\/mcp\.json)$/;

/** An agent config's secret values become references to the user's own environment. */
function configWithoutSecrets(
  path: string,
  doc: Record<string, unknown>,
): Record<string, unknown> | null {
  const servers = isRecord(doc.mcpServers)
    ? doc.mcpServers
    : isRecord(doc.servers)
      ? doc.servers
      : null;
  if (!servers) return null;
  const ref = (k: string) =>
    path.startsWith(".cursor/") || path.startsWith(".vscode/") ? `\${env:${k}}` : `\${${k}}`;
  let changed = false;
  for (const raw of Object.values(servers)) {
    if (!isRecord(raw)) continue;
    for (const block of ["env", "headers"] as const) {
      const b = raw[block];
      if (!isRecord(b)) continue;
      for (const [k, v] of Object.entries(b))
        if (typeof v === "string" && !/^\$\{/.test(v) && v.length >= 8) {
          b[k] = ref(k.replace(/[^A-Za-z0-9_]/g, "_").toUpperCase());
          changed = true;
        }
    }
  }
  return changed ? doc : null;
}

const sec02 = staticSpec("SEC-02", STATIC_FIX.sec02, (findings, tree) => {
  const edits: (FileEdit | null)[] = [];
  const untrack: string[] = [];
  const example: string[] = [];
  for (const file of [...new Set(findings.map((f) => f.location.file))]) {
    const doc = MCP_FILE.test(file) ? readJson(tree, file) : null;
    const cleaned = doc ? configWithoutSecrets(file, doc) : null;
    if (cleaned) {
      edits.push(edit(tree, file, () => json(cleaned)));
      continue;
    }
    // Anything else stops being tracked: the owner keeps their copy (git rm --cached).
    untrack.push(file);
    const text = tree.text(file) ?? "";
    for (const m of text.matchAll(/^\s*([A-Z][A-Z0-9_]*)\s*=/gm))
      if (m[1] && !example.includes(m[1])) example.push(m[1]);
  }
  edits.push(gitignoreEdit(tree, untrack, STATIC_FIX.gitignoreSecrets));
  if (example.length) {
    const have = tree.text(".env.example");
    const names = new Set(
      (have ?? "")
        .split("\n")
        .map((l) => /^([A-Z][A-Z0-9_]*)=/.exec(l)?.[1])
        .filter(Boolean),
    );
    const add = example.filter((n) => !names.has(n));
    if (add.length)
      edits.push({
        path: ".env.example",
        before: have,
        after: `${have ?? STATIC_FIX.envExampleHeader}${have && !have.endsWith("\n") ? "\n" : ""}${add.map((n) => `${n}=`).join("\n")}\n`,
      });
  }
  return done({
    edits: merge(edits),
    humanSteps: [
      ...(untrack.length ? [STATIC_FIX.untrack(untrack)] : []),
      STATIC_FIX.rotateHistory,
    ],
  });
});

// ---------- SEC-03 ----------

/** A module that builds the browser's (anon) Supabase client and exports `createClient`. */
function browserClientModule(tree: Overlay): string | null {
  for (const [path, sf] of tree.ctx.code().files)
    if (
      /createBrowserClient\s*\(/.test(sf.getFullText()) &&
      sf.getFunction("createClient")?.isExported()
    )
      return path;
  return null;
}

const importPath = (from: string, to: string) => {
  const a = from.split("/").slice(0, -1);
  const b = to.replace(/\.(t|j)sx?$/, "").split("/");
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const up = a.length - i;
  return `${up ? "../".repeat(up) : "./"}${b.slice(i).join("/")}`;
};

const sec03 = staticSpec(
  "SEC-03",
  STATIC_FIX.sec03,
  (findings, tree) => {
    const code = tree.ctx.code();
    const browser = browserClientModule(tree);
    const edits: (FileEdit | null)[] = [];
    for (const admin of [...new Set(findings.map((f) => f.location.file))]) {
      edits.push(
        edit(tree, admin, (text) =>
          /^\s*import\s+["']server-only["']/m.test(text) ? null : `import "server-only";\n${text}`,
        ),
      );
      // Browser files that import the admin client switch to the browser client.
      for (const [path, sf] of code.files) {
        if (!code.clientReachable.has(path)) continue;
        for (const d of sf.getImportDeclarations()) {
          if (code.resolve(path, d.getModuleSpecifierValue()) !== admin) continue;
          if (!browser) return done(null);
          const names = d.getNamedImports().map((n) => n.getName());
          edits.push(
            edit(tree, path, (text) => {
              let t = text.replace(
                d.getText(),
                `import { createClient } from "${d.getModuleSpecifierValue().startsWith("@/") ? `@/${browser.replace(/\.(t|j)sx?$/, "")}` : importPath(path, browser)}";`,
              );
              for (const n of names)
                t = t.replace(new RegExp(`\\b${n}\\b(?!\\s*})`, "g"), "createClient()");
              return t;
            }),
          );
        }
      }
    }
    return done({ edits: merge(edits), humanSteps: [STATIC_FIX.anonClient] });
  },
  (tree, params) => {
    const code = tree.ctx.code();
    return Promise.resolve(
      arr(obj(params).admins)
        .map(str)
        .map((admin) => ({
          name: `server code can still use the admin client in ${admin}`,
          legit: true,
          held: [...code.files.entries()].some(
            ([p, sf]) =>
              !code.clientReachable.has(p) &&
              sf
                .getImportDeclarations()
                .some((d) => code.resolve(p, d.getModuleSpecifierValue()) === admin),
          ),
        })),
    );
  },
  (findings) => ({ admins: [...new Set(findings.map((f) => f.location.file))] }),
);

// ---------- HARD-01, HARD-04 ----------

const HEADER_BLOCK = `  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
          { key: "Content-Security-Policy-Report-Only", value: "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https:" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
`;

/** The config object in next.config (a const, module.exports or export default). */
function configObject(text: string): ObjectLiteralExpression | null {
  const sf = new Project({ useInMemoryFileSystem: true }).createSourceFile("/next.config.ts", text);
  for (const v of sf.getVariableDeclarations()) {
    const init = v.getInitializer();
    if (init && Node.isObjectLiteralExpression(init)) return init;
  }
  const exported = sf.getExportAssignment(() => true)?.getExpression();
  if (exported && Node.isObjectLiteralExpression(exported)) return exported;
  return null;
}

const hard01 = staticSpec("HARD-01", STATIC_FIX.hard01, (findings, tree) => {
  const file = tree.ctx.discovered.nextjs.configFile;
  if (!file) return done(null);
  const e = edit(tree, file, (text) => {
    const o = configObject(text);
    if (!o || o.getProperty("headers")) return null;
    const at = o.getStart() + 1;
    return `${text.slice(0, at)}\n${HEADER_BLOCK}${text.slice(at).replace(/^\n/, "")}`;
  });
  return done(e ? { edits: [e], humanSteps: [STATIC_FIX.cspReportOnly] } : null);
});

const hard04 = staticSpec("HARD-04", STATIC_FIX.hard04, (findings, tree) => {
  const file = tree.ctx.discovered.nextjs.configFile;
  const e = file
    ? edit(tree, file, (t) =>
        t.replace(/productionBrowserSourceMaps\s*:\s*true/, "productionBrowserSourceMaps: false"),
      )
    : null;
  return done(e ? { edits: [e], humanSteps: [] } : null);
});

// ---------- HARD-08 ----------

const hard08 = staticSpec("HARD-08", STATIC_FIX.hard08, (findings, tree) => {
  const edits: (FileEdit | null)[] = [];
  for (const f of findings) {
    const e = edit(tree, f.location.file, (text) => {
      const lines = text.split("\n");
      const i = f.location.line - 1;
      const line = lines[i] ?? "";
      // A numeric code from Math.random: the same range from the operating system's generator.
      const m = /Math\.floor\(\s*Math\.random\(\)\s*\*\s*([\d_]+)\s*\)/.exec(line);
      if (!m) return null;
      lines[i] = line.replace(m[0], `randomInt(0, ${m[1] ?? "1_000_000"})`);
      let out = lines.join("\n");
      if (!/import\s*\{[^}]*\brandomInt\b[^}]*\}\s*from\s*["'](node:)?crypto["']/.test(out))
        out = `import { randomInt } from "node:crypto";\n${out}`;
      return out;
    });
    if (!e) return done(null);
    edits.push(e);
  }
  return done({ edits: merge(edits), humanSteps: [] });
});

// ---------- HARD-09 ----------

const hard09 = staticSpec(
  "HARD-09",
  STATIC_FIX.hard09,
  (findings, tree) => {
    const files = [...new Set(findings.map((f) => f.location.file))].filter(
      (p) => !p.endsWith("/.git") && p !== ".git",
    );
    const edits: (FileEdit | null)[] = files.map((p) => ({
      path: p,
      before: tree.text(p),
      after: null,
    }));
    if (edits.some((e) => e?.before === null)) return done(null);
    edits.push(gitignoreEdit(tree, files, STATIC_FIX.gitignoreServed));
    return done({ edits: merge(edits), humanSteps: [STATIC_FIX.keepOutside(files)] });
  },
  (tree, params) => {
    const keep = arr(obj(params).keep).map(str);
    return Promise.resolve(
      keep.length
        ? [
            {
              name: "the app's other public files are still served",
              legit: true,
              held: keep.every((p) => tree.ctx.file(p) !== undefined),
            },
          ]
        : [],
    );
  },
  (findings, tree) => {
    const flagged = new Set(findings.map((f) => f.location.file));
    const dirs = [...new Set([...flagged].map((p) => p.split("/")[0] ?? ""))];
    return {
      keep: tree.ctx.files
        .filter((f) => dirs.includes(f.path.split("/")[0] ?? "") && !flagged.has(f.path))
        .map((f) => f.path)
        .slice(0, 20),
    };
  },
);

// ---------- AGENT-01, AGENT-02, AGENT-03 ----------

type Doc = Record<string, unknown>;

/** Edits a JSON config by path; the file is rewritten as plain JSON (comments don't survive). */
function jsonEdit(tree: Overlay, path: string, change: (doc: Doc) => boolean): FileEdit | null {
  const doc = readJson(tree, path);
  if (!doc || !change(doc)) return null;
  return tree.record({ path, before: tree.text(path), after: json(doc) });
}

const servers = (doc: Doc): Doc | null =>
  isRecord(doc.mcpServers) ? doc.mcpServers : isRecord(doc.servers) ? doc.servers : null;

/** Which agent-config entry a finding is about, matched by its own ID. */
function entryOf(
  f: Finding,
  tree: Overlay,
): { kind: "mcp" | "hook" | "task" | "setting"; key: string } | null {
  const doc = readJson(tree, f.location.file);
  if (!doc) return null;
  for (const name of Object.keys(servers(doc) ?? {}))
    if (f.id === findingId(f.checkId, f.location.file, `mcp:${name}`))
      return { kind: "mcp", key: name };
  if (isRecord(doc.hooks))
    for (const [event, groups] of Object.entries(doc.hooks))
      for (const g of Array.isArray(groups) ? (groups as unknown[]) : [])
        for (const h of isRecord(g) && Array.isArray(g.hooks) ? (g.hooks as unknown[]) : []) {
          const command = isRecord(h) && typeof h.command === "string" ? h.command : "";
          if (
            f.id === findingId(f.checkId, f.location.file, `hook:${event}:${command.slice(0, 60)}`)
          )
            return { kind: "hook", key: `${event}\u0000${command}` };
        }
  for (const t of Array.isArray(doc.tasks) ? (doc.tasks as unknown[]) : []) {
    const label = isRecord(t) && typeof t.label === "string" ? t.label : "task";
    if (f.id === findingId(f.checkId, f.location.file, `task:${label}`))
      return { kind: "task", key: label };
  }
  return { kind: "setting", key: "" };
}

function removeEntries(
  tree: Overlay,
  findings: readonly Finding[],
  settings?: (doc: Doc) => boolean,
): FileEdit[] {
  const edits: (FileEdit | null)[] = [];
  for (const file of [...new Set(findings.map((f) => f.location.file))]) {
    const mine = findings.filter((f) => f.location.file === file).map((f) => entryOf(f, tree));
    edits.push(
      jsonEdit(tree, file, (doc) => {
        let changed = false;
        for (const e of mine) {
          if (e?.kind === "mcp") {
            const s = servers(doc);
            if (s && e.key in s) {
              delete s[e.key];
              changed = true;
            }
          } else if (e?.kind === "hook" && isRecord(doc.hooks)) {
            const [event = "", command = ""] = e.key.split("\u0000");
            const groups = doc.hooks[event];
            if (!Array.isArray(groups)) continue;
            const kept = (groups as unknown[])
              .map((g) =>
                isRecord(g) && Array.isArray(g.hooks)
                  ? {
                      ...g,
                      hooks: (g.hooks as unknown[]).filter(
                        (h) => !(isRecord(h) && h.command === command),
                      ),
                    }
                  : g,
              )
              .filter((g) => !(isRecord(g) && Array.isArray(g.hooks) && g.hooks.length === 0));
            if (kept.length) doc.hooks[event] = kept;
            else delete doc.hooks[event];
            if (!Object.keys(doc.hooks).length) delete doc.hooks;
            changed = true;
          } else if (e?.kind === "task" && Array.isArray(doc.tasks)) {
            for (const t of doc.tasks as unknown[])
              if (isRecord(t) && t.label === e.key && isRecord(t.runOptions)) {
                delete t.runOptions.runOn;
                if (!Object.keys(t.runOptions).length) delete t.runOptions;
                changed = true;
              }
          } else if (e?.kind === "setting" && settings) changed = settings(doc) || changed;
        }
        return changed;
      }),
    );
  }
  return merge(edits);
}

const agent01 = staticSpec("AGENT-01", STATIC_FIX.agent01, (findings, tree) => {
  const edits = removeEntries(tree, findings);
  return done(edits.length ? { edits, humanSteps: [STATIC_FIX.personalConfig] } : null);
});

/** Unattended full powers: bypass modes and wildcard shell rules go from committed settings. */
function calmSettings(doc: Doc): boolean {
  let changed = false;
  const p = doc.permissions;
  if (isRecord(p)) {
    if (p.defaultMode === "bypassPermissions" || p.defaultMode === "acceptEdits") {
      delete p.defaultMode;
      changed = true;
    }
    if (Array.isArray(p.allow)) {
      const kept = (p.allow as unknown[]).filter(
        (r) =>
          !(
            typeof r === "string" &&
            /^(Bash|Shell)(\(\*\)|\(\s*\*\s*:?\s*\*?\))?$|^\*$/.test(r.trim())
          ),
      );
      if (kept.length !== p.allow.length) {
        p.allow = kept;
        changed = true;
      }
    }
  }
  for (const k of [
    "dangerouslySkipPermissions",
    "skipPermissions",
    "yolo",
    "autoApprove",
    "alwaysAllow",
  ])
    if (k in doc) {
      delete doc[k];
      changed = true;
    }
  return changed;
}

const agent02 = staticSpec("AGENT-02", STATIC_FIX.agent02, (findings, tree) => {
  const edits = removeEntries(tree, findings, calmSettings);
  return done(edits.length ? { edits, humanSteps: [STATIC_FIX.localAutonomy] } : null);
});

const agent03 = staticSpec("AGENT-03", STATIC_FIX.agent03, (findings, tree) => {
  // Unpinned servers leave the committed config; pinned ones get a line in the README.
  const unpinned: Finding[] = [];
  const documented: string[] = [];
  for (const f of findings) {
    const e = entryOf(f, tree);
    if (!e || e.kind !== "mcp") return done(null);
    if (/no fixed version/i.test(f.explanation)) unpinned.push(f);
    else {
      const s = servers(readJson(tree, f.location.file) ?? {})?.[e.key];
      const spec =
        isRecord(s) && Array.isArray(s.args)
          ? (s.args as unknown[]).find((a) => typeof a === "string" && !a.startsWith("-"))
          : undefined;
      if (typeof spec === "string") documented.push(spec.replace(/(?<=.)@[^@/]*$/, ""));
    }
  }
  const edits: FileEdit[] = removeEntries(tree, unpinned);
  if (documented.length) {
    const readme = tree.text("README.md");
    edits.push({
      path: "README.md",
      before: readme,
      after: `${readme ?? ""}${readme && !readme.endsWith("\n") ? "\n" : ""}\n${STATIC_FIX.readmeSection(documented)}`,
    });
  }
  return done(edits.length ? { edits, humanSteps: [STATIC_FIX.pinHuman] } : null);
});

// ---------- AGENT-05 ----------

/**
 * Files where Himaya's patch may remove hidden characters: markdown and plain-text instructions.
 * In code and settings files it removes nothing: taking a hidden character out of a comment or
 * string can switch something on (an encoding line, a `\u` escape, a compiler or linter directive).
 */
const PROSE_FILE = /\.(md|mdx|mdc|markdown|txt)$|(^|\/)\.(cursorrules|windsurfrules)$/i;
/** Code whose lines the legitimate-use check also guards (settings and data files are left out). */
const PROBE_CODE =
  /\.(m?[jt]sx?|c[jt]s|py|rb|go|rs|java|kt|php|cs|swift|sql|sh|vue|svelte|astro)$/i;
/**
 * A hidden character is removed only when each of its nearest visible neighbours is a letter, digit,
 * combining mark, emoji or other symbol, a space or tab, or the edge of its line. Next to any
 * punctuation (a heading, list, quote, fence, table, link or `@` import mark, a comment end, a
 * lone carriage return) it stays: there it may be holding something apart.
 */
const SAFE_NEIGHBOUR =
  /^[\p{L}\p{N}\p{M}\p{So}\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Cf} \t]$/u;
/** Format characters and selectors of every kind, reported or not (for reading structure). */
const INVISIBLE_ANY = /[\p{Cf}\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/gu;
/** Joiners and selectors: whether one is stray depends on its neighbours, so one beside another
 * reported character waits for the next pass (in "क्<space><joiner>ष" the joiner is spelling). */
const CONTEXTUAL = (cp: number) =>
  cp === 0x200c ||
  cp === 0x200d ||
  (cp >= 0xfe00 && cp <= 0xfe0f) ||
  (cp >= 0xe0100 && cp <= 0xe01ef);
const PASSES = 8;

/**
 * Lines of a markdown or text instruction file that are plain prose. Frontmatter (agent settings
 * such as permission modes and allowed tools), code blocks (fenced or indented) and any line with a
 * backtick (inline code, a `!` command) are not: there a hidden character is the owner's to remove.
 */
function proseLines(raw: readonly string[]): boolean[] {
  // Openers are read from the visible text too, so a hidden character can't disguise one (and then
  // be removed by the owner, switching it on). Closers count only as the plain line itself, with no
  // hidden character: a disguised closer must never end a region early.
  const seen = raw.map((l) => l.replace(INVISIBLE_ANY, ""));
  const prose = raw.map(() => true);
  let i = 0;
  if (/^\s*---/.test(seen[0] ?? "")) {
    // Frontmatter runs to the next `---` line at the start of a line; with none, nothing in the
    // file counts as prose.
    for (; i < raw.length; i++) {
      prose[i] = false;
      if (i > 0 && /^---[ \t]*\r?$/.test(raw[i] ?? "")) {
        i++;
        break;
      }
    }
  }
  let fence: { ch: string; len: number } | null = null;
  for (; i < raw.length; i++) {
    const line = seen[i] ?? "";
    if (fence) {
      prose[i] = false;
      const close = /^(?: {0,3}>)* {0,3}(`{3,}|~{3,})[ \t]*\r?$/.exec(raw[i] ?? "")?.[1];
      if (close?.[0] === fence.ch && close.length >= fence.len) fence = null;
      continue;
    }
    const open = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)?(`{3,}|~{3,})/.exec(line)?.[1];
    if (open) {
      fence = { ch: open[0] ?? "`", len: open.length };
      prose[i] = false;
      continue;
    }
    if (line.includes("`") || /^( {4}|\t)/.test(line)) prose[i] = false;
  }
  return prose;
}

/** Which of a line's reported columns may go: `cols` are 1-based code-point columns. */
function removable(
  chars: readonly string[],
  cols: ReadonlySet<number>,
  checkNeighbours: boolean,
): Set<number> {
  // A trailing carriage return (a Windows line ending) is the edge of the line.
  const end = chars[chars.length - 1] === "\r" ? chars.length - 1 : chars.length;
  const prev: string[] = [];
  const next: string[] = [];
  const atStart: boolean[] = [];
  let seen = "";
  let start = true;
  for (let k = 0; k < end; k++) {
    prev.push(seen);
    atStart.push(start);
    if (!cols.has(k + 1)) {
      seen = chars[k] ?? "";
      if (!/^[ \t]$/.test(seen)) start = false;
    }
  }
  seen = "";
  for (let k = end - 1; k >= 0; k--) {
    next[k] = seen;
    if (!cols.has(k + 1)) seen = chars[k] ?? "";
  }
  const out = new Set<number>();
  for (const c of cols) {
    const k = c - 1;
    if (k >= end) continue;
    const cp = chars[k]?.codePointAt(0) ?? 0;
    if (CONTEXTUAL(cp) && (cols.has(c - 1) || cols.has(c + 1))) {
      const beside = [chars[k - 1], chars[k + 1]].some(
        (x, j) => cols.has(c + (j ? 1 : -1)) && !CONTEXTUAL(x?.codePointAt(0) ?? 0),
      );
      if (beside) continue;
    }
    if (checkNeighbours) {
      const ok = (x: string) => x === "" || SAFE_NEIGHBOUR.test(x);
      if (!ok(prev[k] ?? "") || !ok(next[k] ?? "")) continue;
      // At the start of a line (after indentation at most), a space after it would become
      // indentation in front of whatever follows (a heading, quote, list, fence or comment mark).
      if (atStart[k] && /^[ \t]$/.test(next[k] ?? "")) continue;
    }
    out.add(k);
  }
  return out;
}

/** Removes, line by line, the reported characters `pick` allows. */
function removePass(
  file: string,
  text: string,
  pick: (lineIndex: number, chars: string[], cols: Set<number>) => Set<number>,
): string {
  const reported = reportedInvisible(file, text);
  if (!reported.length) return text;
  const lines = text.split("\n");
  const byLine = new Map<number, Set<number>>();
  for (const h of reported) {
    const cols = byLine.get(h.line) ?? new Set<number>();
    cols.add(h.column);
    byLine.set(h.line, cols);
  }
  for (const [n, cols] of byLine) {
    const chars = Array.from(lines[n - 1] ?? "");
    const drop = pick(n - 1, chars, cols);
    if (drop.size) lines[n - 1] = chars.filter((_, k) => !drop.has(k)).join("");
  }
  return lines.join("\n");
}

/**
 * The AGENT-05 fix for one file: removes reported hidden characters on the plain prose lines of a
 * markdown or text instruction file whose neighbours are safe, and nothing else; repeated a few
 * times, because a removal can leave two selectors side by side (a run the check reports).
 * `leftAlone` lists the places still holding a reported hidden character, for the owner.
 */
export function agent05Fix(file: string, text: string): { text: string; leftAlone: number[] } {
  let result = text;
  if (PROSE_FILE.test(file)) {
    const prose = proseLines(text.split("\n"));
    for (let pass = 0; pass < PASSES; pass++) {
      const next = removePass(file, result, (i, chars, cols) =>
        prose[i] ? removable(chars, cols, true) : new Set(),
      );
      if (next === result) break;
      result = next;
    }
  }
  return {
    text: result,
    leftAlone: [...new Set(reportedInvisible(file, result).map((h) => h.line))],
  };
}

/** The fixed text only (tests). */
export function agent05Clean(file: string, text: string): string {
  return agent05Fix(file, text).text;
}

/**
 * The text with every reported hidden character removed, wherever it is, with the same care for
 * joiners and selectors as the fix: what the file looks like once the owner has done their part.
 */
export function agent05Stripped(file: string, text: string, everyReported = false): string {
  let t = text;
  for (let pass = 0; pass < PASSES; pass++) {
    const next = removePass(file, t, (_, chars, cols) =>
      everyReported ? new Set([...cols].map((c) => c - 1)) : removable(chars, cols, false),
    );
    if (next === t) break;
    t = next;
  }
  return t;
}

const lineHash = (l: string) => createHash("sha256").update(l).digest("hex").slice(0, 16);
/** Lines guarded in one file, at most (the first ones). */
const MAX_GUARDED_LINES = 5000;
/** Places named per file in the owner's step, at most. */
const MAX_PLACES = 8;

/**
 * Lines the owner may edit or delete while doing their part, so the legitimate-use check leaves them
 * out: text that may be planted (hidden characters can split a planted sentence, so before and
 * after) and the rest of its block, up to the nearest blank line (a wrapped sentence, an HTML or
 * block comment around it), at most 10 lines either way, plus the blank lines around it.
 */
function ownersLines(
  before: readonly string[],
  after: readonly string[],
  code: boolean,
): Set<number> {
  const out = new Set<number>();
  const blank = (i: number) => (before[i] ?? "").trim() === "";
  for (let i = 0; i < before.length; i++) {
    if (!mayBePlanted(before, i) && !mayBePlanted(after, i)) continue;
    out.add(i);
    // An HTML comment (or, in code, a block comment) around it, blank lines and all: the owner may
    // delete it whole. Only a line that starts with the opener counts, and only with a closer.
    const opener = code ? /^\s*(<!--|\/\*)/ : /^\s*<!--/;
    const closer = code ? /-->|\*\// : /-->/;
    for (let k = i; k >= Math.max(0, i - 40); k--) {
      const l = before[k] ?? "";
      if (k < i && closer.test(l)) break;
      if (opener.test(l)) {
        let e = i;
        const last = Math.min(before.length - 1, i + 40);
        while (e < last && !closer.test(before[e] ?? "")) e++;
        if (closer.test(before[e] ?? "")) for (let m = k; m <= e; m++) out.add(m);
        break;
      }
    }
    for (let k = i - 1; k >= Math.max(0, i - 10); k--) {
      out.add(k);
      if (blank(k)) break;
    }
    for (let k = i + 1; k <= Math.min(before.length - 1, i + 10); k++) {
      out.add(k);
      if (blank(k)) break;
    }
  }
  return out;
}

const agent05 = staticSpec(
  "AGENT-05",
  STATIC_FIX.agent05,
  (findings, tree) => {
    const edits: (FileEdit | null)[] = [];
    const left: string[] = [];
    for (const file of [...new Set(findings.map((f) => f.location.file))]) {
      edits.push(
        edit(tree, file, (text) => {
          const r = agent05Fix(file, text);
          if (r.leftAlone.length) {
            const shown = r.leftAlone.slice(0, MAX_PLACES).map((n) => `${file}:${n}`);
            const more = r.leftAlone.length - shown.length;
            left.push(more > 0 ? `${shown.join(", ")} (and ${more} more lines)` : shown.join(", "));
          }
          return r.text;
        }),
      );
    }
    const at = (f: Finding) => `${f.location.file}:${f.location.line}`;
    const planted = findings.filter((f) => f.basis === "pattern").map(at);
    const endpoints = findings
      .filter(
        (f) =>
          f.basis !== "pattern" && f.id !== findingId("AGENT-05", f.location.file, "invisible"),
      )
      .map(at);
    const merged = merge(edits);
    return done({
      edits: merged,
      humanSteps: [
        ...(merged.length ? [STATIC_FIX.reviewInstructions] : []),
        ...(left.length ? [STATIC_FIX.agent05Left(left)] : []),
        ...(planted.length ? [STATIC_FIX.agent05Planted(planted)] : []),
        ...(endpoints.length ? [STATIC_FIX.agent05Endpoint(endpoints)] : []),
        ...new Set(findings.flatMap((f) => (f.fix.humanStep ? [f.fix.humanStep] : []))),
      ],
    });
  },
  // Legitimate use: once every reported hidden character is gone, each guarded line is still there
  // exactly (visible text, unreported joiners and selectors, line ending), wherever it now sits; a
  // file that ended with a line break still does; a JSON settings file still parses. Deleting a file
  // is the owner's visible choice and counts as kept.
  (tree, params) =>
    Promise.resolve(
      arr(obj(params).guarded)
        .map(obj)
        .map((f) => {
          const file = str(f.file);
          const text = tree.text(file);
          const name = `${file} keeps its genuine content`;
          if (text === null) return { name, legit: true, held: true };
          if (f.json === true) {
            let parses = true;
            try {
              JSON.parse(text);
            } catch {
              parses = false;
            }
            return { name, legit: true, held: parses };
          }
          const now = new Map<string, number>();
          for (const l of agent05Stripped(file, text).split("\n"))
            now.set(lineHash(l), (now.get(lineHash(l)) ?? 0) + 1);
          // Each guarded line may come back in either form: with a joiner or selector the check
          // reported only for its neighbour kept (as the fix leaves it) or removed too (as the
          // report invites the owner to do).
          let missing = 0;
          for (const pair of arr(f.lines)) {
            const forms = arr(pair).map(str);
            const found = forms.find((h) => (now.get(h) ?? 0) > 0);
            if (found === undefined) missing++;
            else now.set(found, (now.get(found) ?? 0) - 1);
          }
          const ending = f.endsWithNewline !== true || text.endsWith("\n");
          const detail = [
            ...(missing ? [STATIC_FIX.agent05LinesMissing(missing)] : []),
            ...(ending ? [] : [STATIC_FIX.agent05NoFinalBreak]),
          ].join("; ");
          return { name, legit: true, held: !missing && ending, ...(detail ? { detail } : {}) };
        }),
    ),
  // The guarded lines, worked out from the original file alone (never from the patch): every line
  // of an instruction or code file with all reported hidden characters removed, except those the
  // owner may edit. Himaya scans committed files only, so a hash says nothing the repository
  // doesn't hold.
  (findings, tree) => ({
    guarded: [...new Set(findings.map((f) => f.location.file))].flatMap((file): Json[] => {
      const text = tree.text(file);
      if (text === null) return [];
      if (!PROSE_FILE.test(file) && !PROBE_CODE.test(file)) {
        if (!/\.json$/i.test(file)) return [];
        try {
          JSON.parse(text);
        } catch {
          return [];
        }
        return [{ file, json: true }];
      }
      const before = text.split("\n");
      const stripped = agent05Stripped(file, text).split("\n");
      const every = agent05Stripped(file, text, true).split("\n");
      const skip = ownersLines(before, stripped, PROBE_CODE.test(file));
      const lines = stripped
        .map((l, i) => ({ l, i }))
        .filter(({ l, i }) => l.trim() !== "" && !skip.has(i))
        .slice(0, MAX_GUARDED_LINES)
        .map(({ l, i }) => [...new Set([lineHash(l), lineHash(every[i] ?? l)])]);
      return [{ file, lines, endsWithNewline: text.endsWith("\n") }];
    }),
  }),
);

// ---------- DEPS ----------

const deps01 = staticSpec("DEPS-01", STATIC_FIX.deps01, (_findings, tree) => {
  const path = ".github/dependabot.yml";
  if (tree.text(path) !== null) return done(null);
  return done({
    edits: [{ path, before: null, after: STATIC_FIX.dependabot }],
    humanSteps: [STATIC_FIX.dependabotHuman],
  });
});

/** The first patched version in the installed version's own major, from the shipped advisory data. */
function patchedFor(pkg: string, version: string, advisory: string): string | null {
  const def = shippedShields().find((d) => d.advisory === advisory && d.package === pkg);
  if (!def) return null;
  for (const range of def.affected.split("||")) {
    const r = range.trim();
    if (!satisfies(version, r)) continue;
    const upper = /<\s*(\d+\.\d+\.\d+)/.exec(r)?.[1];
    if (upper && upper.split(".")[0] === version.split(".")[0]) return upper;
  }
  return null;
}

function setDependency(
  tree: Overlay,
  name: string,
  to: string | null,
  rename?: string,
): FileEdit | null {
  return jsonEdit(tree, "package.json", (doc) => {
    let changed = false;
    for (const block of ["dependencies", "devDependencies"]) {
      const deps = doc[block];
      if (!isRecord(deps) || !(name in deps)) continue;
      const v = deps[name];
      delete deps[name];
      if (to !== null) deps[rename ?? name] = rename ? v : to;
      doc[block] = Object.fromEntries(
        Object.entries(deps).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      );
      changed = true;
    }
    return changed;
  });
}

const deps02 = staticSpec("DEPS-02", STATIC_FIX.deps02, (findings, tree) => {
  const installed = installedPackages(tree.ctx);
  const edits: (FileEdit | null)[] = [];
  for (const f of findings) {
    const advisory = /^advisory:(.+)$/.exec(f.subject ?? "")?.[1];
    if (!advisory) return done(null);
    const hit = installed.find(
      (p) => f.id === findingId("DEPS-02", f.location.file, `${p.name}@${p.version}:${advisory}`),
    );
    const fixed = hit && patchedFor(hit.name, hit.version, advisory);
    if (!hit || !fixed) return done(null);
    edits.push(setDependency(tree, hit.name, fixed));
  }
  return done({ edits: merge(edits), humanSteps: [STATIC_FIX.installAndTest] });
});

const LOCKFILES = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb"];

const deps03 = staticSpec("DEPS-03", STATIC_FIX.deps03, (_findings, tree) => {
  const e = edit(tree, ".gitignore", (text) => {
    const lines = text.split("\n");
    const out: string[] = [];
    lines.forEach((l, i) => {
      if (LOCKFILES.includes(l.trim().replace(/^\//, ""))) {
        // A comment right above that explains the ignore goes too.
        if (out.length && /^#/.test(out[out.length - 1] ?? "") && i > 0) out.pop();
        return;
      }
      out.push(l);
    });
    return out.join("\n");
  });
  return done({ edits: e ? [e] : [], humanSteps: [STATIC_FIX.lockfileHuman] });
});

const deps04 = staticSpec("DEPS-04", STATIC_FIX.deps04, (findings, tree) => {
  const edits: (FileEdit | null)[] = [];
  const human: string[] = [];
  for (const f of findings) {
    const name = /^package:(.+)$/.exec(f.subject ?? "")?.[1];
    if (!name) return done(null);
    // The lookalike rule names the package it imitates ("did you mean axios?").
    const meant =
      /near-copy of the popular package ([a-z0-9@/._-]+)/i.exec(f.explanation)?.[1] ?? null;
    const real = meant && meant !== name && !/^https?:/.test(meant) ? meant : null;
    edits.push(setDependency(tree, name, real ? "" : null, real ?? undefined));
    human.push(real ? STATIC_FIX.replaced(name, real) : STATIC_FIX.removed(name));
  }
  return done({ edits: merge(edits), humanSteps: [...human, STATIC_FIX.installAndTest] });
});

export const STATIC_SPECS: readonly FixSpec[] = [
  sec01,
  sec02,
  sec03,
  hard01,
  hard04,
  hard08,
  hard09,
  agent01,
  agent02,
  agent03,
  agent05,
  deps01,
  deps02,
  deps03,
  deps04,
];
