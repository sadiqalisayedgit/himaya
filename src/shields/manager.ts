/**
 * `himaya shield list | add | test | remove` and `verify SHIELD:<advisory>` (docs/ARCHITECTURE.md:
 * Stopgap shields). `add` writes the matcher, the active definitions and the wiring on a himaya/
 * branch after the owner's yes; `test` runs the engine-owned suite against Himaya's own matcher
 * template (never the project's file, which must be exactly what Himaya wrote); `remove` takes a
 * shield out cleanly. A definition whose layer is the host never becomes a shield.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Project, ts, Node, SyntaxKind, type SourceFile } from "ts-morph";
import { sha256 } from "../engine/hash.js";
import { assertClean, commitFiles, startBranch } from "../engine/git-branch.js";
import { isRecord, parseJson } from "../engine/configs.js";
import { walkProject } from "../engine/files.js";
import { createContext } from "../engine/scan.js";
import { installedPackages } from "../engine/lockfile.js";
import { satisfies } from "../engine/versions.js";
import { matcherRegexes } from "../packs/nextjs/auth.js";
import { appRoutes } from "../tripwires/routes.js";
import {
  assertInside,
  readRecord as readTripwireRecord,
  TRIPWIRES_JSON,
} from "../tripwires/manager.js";
import { middlewareSource as tripwireMiddlewareSource } from "../tripwires/templates/app.js";
import type { ShieldDefinition } from "./schema.js";
import {
  activeShield,
  guardLines,
  SHIELD_MARK,
  SHIELDS_FILE,
  SHIELDS_JSON,
  shieldMiddlewareSource,
  shieldsJson,
  shieldsSource,
  type ActiveShield,
} from "./templates/app.js";
import { SHIELD_TEXT } from "../copy/shields.js";
import {
  readShieldRecord,
  readText,
  SHIELDS_RECORD,
  SUITE_DIR,
  type ShieldRecord,
  type Wiring,
} from "./record.js";

export { readShieldRecord, SHIELDS_RECORD, SUITE_DIR, type ShieldRecord, type Wiring };

export class ShieldRefused extends Error {}

const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

function baseDir(root: string): string {
  return existsSync(join(root, "src", "app")) || existsSync(join(root, "src", "pages"))
    ? "src/"
    : "";
}

/**
 * The active shields as the engine defines them, for the advisories listed. The app's own copy in
 * himaya/shields.json is only ever compared with this, never trusted or run.
 */
function engineActive(
  advisories: readonly string[],
  defs: readonly ShieldDefinition[],
): ActiveShield[] {
  return advisories.map((a) => {
    const d = defs.find((x) => x.advisory === a);
    if (!d || d.layer.type === "host") throw new ShieldRefused(SHIELD_TEXT.unknown(a));
    return activeShield(d);
  });
}

/** What himaya/shields.json lists, as raw data (compared with the engine's list, never used). */
function writtenActive(root: string, base: string): unknown {
  const text = readText(root, `${base}${SHIELDS_JSON}`);
  const parsed = text === null ? null : parseJson(text);
  return parsed?.ok && isRecord(parsed.value) ? parsed.value.active : null;
}

/** The advisory whose Next.js versions let a request skip middleware entirely. */
export const MIDDLEWARE_BYPASS = "GHSA-f82v-jwr5-mffw";

/** Installed next versions where middleware itself can be skipped, so a middleware shield can't hold. */
async function skippableMiddleware(
  root: string,
  defs: readonly ShieldDefinition[],
): Promise<string[]> {
  const bypass = defs.find((d) => d.advisory === MIDDLEWARE_BYPASS);
  return bypass
    ? (await installedVersions(root, "next")).filter((v) => satisfies(v, bypass.affected))
    : [];
}

/** Installed versions of a package (from the lockfile, or exact versions in package.json). */
async function installedVersions(root: string, pkg: string): Promise<string[]> {
  const { ctx, dispose } = createContext(root, { online: false });
  try {
    return installedPackages(ctx)
      .filter((p) => p.name === pkg)
      .map((p) => p.version);
  } finally {
    await dispose();
  }
}

// ---------- wiring ----------

const memory = () =>
  new Project({ useInMemoryFileSystem: true, compilerOptions: { allowJs: true } });

/** The functions a guard goes into: the exported middleware, or a route's exported HTTP methods. */
function targets(sf: SourceFile, kind: "middleware" | "route"): Node[] {
  const out: Node[] = [];
  const wanted = (name: string) =>
    kind === "middleware" ? name === "middleware" : METHODS.includes(name);
  for (const f of sf.getFunctions())
    if (
      f.isExported() &&
      (wanted(f.getName() ?? "") || (kind === "middleware" && f.isDefaultExport()))
    )
      out.push(f);
  for (const v of sf.getVariableDeclarations()) {
    const init = v.getInitializer();
    if (
      v.isExported() &&
      wanted(v.getName()) &&
      init &&
      (Node.isArrowFunction(init) || Node.isFunctionExpression(init))
    )
      out.push(init);
  }
  return out;
}

function firstParam(fn: Node): string | null {
  if (!(
    Node.isFunctionDeclaration(fn) ||
    Node.isArrowFunction(fn) ||
    Node.isFunctionExpression(fn)
  ))
    return null;
  const n = fn.getParameters()[0]?.getNameNode();
  return n && Node.isIdentifier(n) ? n.getText() : null;
}

const bodyOf = (fn: Node) =>
  Node.isFunctionDeclaration(fn) || Node.isArrowFunction(fn) || Node.isFunctionExpression(fn)
    ? fn.getBody()
    : undefined;

/** Puts the guard lines first in each target function and adds the import, or refuses. */
export function insertGuard(
  text: string,
  path: string,
  kind: "middleware" | "route",
  scope: string | null,
  importPath: string,
): string {
  const sf = memory().createSourceFile(`/x/${path.split("/").pop() ?? "f.ts"}`, text);
  const fns = targets(sf, kind);
  if (!fns.length) throw new ShieldRefused(SHIELD_TEXT.noTarget(path, kind));
  const edits: { at: number; text: string }[] = [];
  for (const fn of fns) {
    const body = bodyOf(fn);
    if (!body || !Node.isBlock(body)) throw new ShieldRefused(SHIELD_TEXT.noTarget(path, kind));
    if (body.getText().includes(SHIELD_MARK)) continue;
    let param = firstParam(fn);
    if (!param) {
      // A handler that takes no request gets one, marked so removal takes it out again.
      if (hasParams(fn)) throw new ShieldRefused(SHIELD_TEXT.noTarget(path, kind));
      const open = fn.getFirstChildByKind(SyntaxKind.OpenParenToken);
      if (!open) throw new ShieldRefused(SHIELD_TEXT.noTarget(path, kind));
      param = "himayaRequest";
      edits.push({
        at: open.getEnd(),
        text: `${PARAM_MARK} himayaRequest${/\.tsx?$/.test(path) ? ": Request" : ""}`,
      });
    }
    const first = body.getStatements()[0];
    const indent = first
      ? (/^[ \t]*/.exec(text.slice(text.lastIndexOf("\n", first.getStart()) + 1))?.[0] ?? "  ")
      : "  ";
    edits.push({
      at: body.getStart() + 1,
      text: `\n${guardLines(param, scope, indent, importPath).statements.replace(/\n$/, "")}`,
    });
  }
  if (!text.includes(`from "${importPath}"`)) {
    const imports = sf.getImportDeclarations();
    const last = imports[imports.length - 1];
    const at = last ? last.getEnd() + 1 : 0;
    edits.push({ at, text: guardLines("r", null, "", importPath).importLine });
  }
  let out = text;
  for (const e of edits.sort((a, b) => b.at - a.at))
    out = out.slice(0, e.at) + e.text + out.slice(e.at);
  return out;
}

/** Takes out exactly what Himaya marked: the guard lines, the import, and any parameter it added. */
export function removeGuard(text: string): string {
  return text
    .replace(/\/\* himaya-shield \*\/ himayaRequest(: Request)?/g, "")
    .split("\n")
    .filter((l) => !l.includes(SHIELD_MARK))
    .join("\n");
}

const PARAM_MARK = "/* himaya-shield */";
const hasParams = (fn: Node) =>
  (Node.isFunctionDeclaration(fn) || Node.isArrowFunction(fn) || Node.isFunctionExpression(fn)) &&
  fn.getParameters().length > 0;

const MIDDLEWARE_NAMES = ["middleware", "proxy"].flatMap((n) =>
  ["ts", "js", "mjs", "tsx", "jsx"].map((e) => `${n}.${e}`),
);

function routeFile(root: string, base: string, route: string): string | null {
  const dir = route.replace(/^\/+|\/+$/g, "");
  for (const ext of ["ts", "js", "tsx", "jsx", "mjs"]) {
    const p = `${base}app/${dir ? `${dir}/` : ""}route.${ext}`;
    if (readText(root, p) !== null) return p;
  }
  return null;
}

/** The import path from a file to himaya/shields. */
function importFrom(file: string, base: string): string {
  const depth = file.split("/").length - 1 - (base ? 1 : 0);
  return depth === 0 ? "./himaya/shields" : `${"../".repeat(depth)}himaya/shields`;
}

// ---------- add ----------

export type ShieldPlan = {
  def: ShieldDefinition;
  base: string;
  wiring: Wiring;
  /** What will be written, path → content. */
  contents: Record<string, string>;
  installed: string[];
};

export async function planShield(
  root: string,
  advisory: string,
  defs: readonly ShieldDefinition[],
): Promise<ShieldPlan> {
  const def = defs.find((d) => d.advisory.toUpperCase() === advisory.toUpperCase());
  if (!def) throw new ShieldRefused(SHIELD_TEXT.unknown(advisory));
  // Layer honesty: a flaw that can't be blocked inside the app gets steps, never a shield.
  if (def.layer.type === "host")
    throw new ShieldRefused(SHIELD_TEXT.hostOnly(def.advisory, def.layer.steps));
  const pkg = readText(root, "package.json");
  const parsed = pkg === null ? null : parseJson(pkg);
  const deps =
    parsed?.ok && isRecord(parsed.value) && isRecord(parsed.value.dependencies)
      ? parsed.value.dependencies
      : {};
  if (!("next" in deps)) throw new ShieldRefused(SHIELD_TEXT.notNext);
  if (readText(root, "tsconfig.json") === null) throw new ShieldRefused(SHIELD_TEXT.notTypescript);
  const installed = (await installedVersions(root, def.package)).filter((v) =>
    satisfies(v, def.affected),
  );
  if (!installed.length)
    throw new ShieldRefused(SHIELD_TEXT.notAffected(def.package, def.advisory));
  const record = readShieldRecord(root);
  if (record?.shields.some((s) => s.advisory === def.advisory))
    throw new ShieldRefused(SHIELD_TEXT.already(def.advisory));
  const base = baseDir(root);
  const active = [
    ...engineActive(record?.shields.map((s) => s.advisory) ?? [], defs),
    activeShield(def),
  ];
  const contents: Record<string, string> = {
    [`${base}${SHIELDS_FILE}`]: shieldsSource(active),
    [`${base}${SHIELDS_JSON}`]: shieldsJson(active),
  };
  let wiring: Wiring;
  if (def.layer.type === "route") {
    const file = routeFile(root, base, def.layer.route);
    if (!file) throw new ShieldRefused(SHIELD_TEXT.noRoute(def.layer.route));
    const text = readText(root, file) ?? "";
    contents[file] = insertGuard(text, file, "route", def.layer.route, importFrom(file, base));
    wiring = { kind: "route", file, route: def.layer.route };
  } else {
    // Layer honesty: on a Next.js version whose middleware can be skipped, a middleware shield can't hold.
    const skippable = await skippableMiddleware(root, defs);
    if (skippable.length) throw new ShieldRefused(SHIELD_TEXT.middlewareSkippable(skippable));
    const existing = MIDDLEWARE_NAMES.map((n) => `${base}${n}`).find(
      (p) => readText(root, p) !== null,
    );
    if (!existing) {
      const file = `${base}middleware.ts`;
      contents[file] = shieldMiddlewareSource(false);
      wiring = { kind: "middleware", file, created: true, replacedTripwire: false };
    } else {
      const text = readText(root, existing) ?? "";
      const trip = readTripwireRecord(root);
      if (text.includes(SHIELD_MARK))
        wiring = record?.shields.find((s) => s.wiring.kind === "middleware")?.wiring ?? {
          kind: "middleware",
          file: existing,
          created: false,
          replacedTripwire: false,
        };
      else if (trip && sha256(text) === sha256(tripwireMiddlewareSource())) {
        // Himaya's own tripwire middleware: replaced by the combined one, shields first.
        contents[existing] = shieldMiddlewareSource(true);
        wiring = { kind: "middleware", file: existing, created: false, replacedTripwire: true };
      } else {
        contents[existing] = insertGuard(
          text,
          existing,
          "middleware",
          null,
          importFrom(existing, base),
        );
        wiring = { kind: "middleware", file: existing, created: false, replacedTripwire: false };
      }
    }
  }
  return { def, base, wiring, contents, installed };
}

/** Writes the plan (the caller has made the himaya/ branch and has the owner's yes). Returns the files. */
export function writeShield(root: string, plan: ShieldPlan, now = new Date()): string[] {
  const record = readShieldRecord(root) ?? {
    format: 1 as const,
    shields: [],
    files: {},
    suites: {},
  };
  const contents = { ...plan.contents };
  const suitePath = `${SUITE_DIR}/${plan.def.advisory}.json`;
  const suite = JSON.stringify(buildSuite(plan.def, routePaths(root)), null, 2) + "\n";
  contents[suitePath] = suite;
  record.shields.push({
    advisory: plan.def.advisory,
    added: now.toISOString(),
    wiring: plan.wiring,
  });
  record.files[`${plan.base}${SHIELDS_FILE}`] = sha256(
    contents[`${plan.base}${SHIELDS_FILE}`] ?? "",
  );
  record.files[`${plan.base}${SHIELDS_JSON}`] = sha256(
    contents[`${plan.base}${SHIELDS_JSON}`] ?? "",
  );
  if (plan.wiring.kind === "middleware" && (plan.wiring.created || plan.wiring.replacedTripwire))
    record.files[plan.wiring.file] = sha256(contents[plan.wiring.file] ?? "");
  record.suites[plan.def.advisory] = sha256(suite);
  contents[SHIELDS_RECORD] = JSON.stringify(record, null, 2) + "\n";
  // The tripwire record keeps the hash of the middleware it checks.
  if (plan.wiring.kind === "middleware" && plan.wiring.replacedTripwire) {
    const tripText = readText(root, TRIPWIRES_JSON);
    const t = tripText === null ? null : parseJson(tripText);
    if (t?.ok && isRecord(t.value) && isRecord(t.value.files)) {
      t.value.files[plan.wiring.file] = sha256(contents[plan.wiring.file] ?? "");
      contents[TRIPWIRES_JSON] = JSON.stringify(t.value, null, 2) + "\n";
    }
  }
  for (const p of Object.keys(contents)) assertInside(root, p);
  for (const [p, t] of Object.entries(contents)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), t);
  }
  return Object.keys(contents);
}

// ---------- remove ----------

/** Takes one shield out (the caller has the branch and the yes). Returns every file changed or deleted. */
export function removeShield(
  root: string,
  advisory: string,
  defs: readonly ShieldDefinition[],
): string[] {
  const record = readShieldRecord(root);
  const entry = record?.shields.find((s) => s.advisory.toUpperCase() === advisory.toUpperCase());
  if (!record || !entry) throw new ShieldRefused(SHIELD_TEXT.notActive(advisory));
  const base = baseDir(root);
  const rest = record.shields.filter((s) => s !== entry);
  const active = engineActive(
    rest.map((s) => s.advisory),
    defs,
  );
  const changed: Record<string, string | null> = { [`${SUITE_DIR}/${entry.advisory}.json`]: null };
  delete record.suites[entry.advisory];
  const shieldsTs = `${base}${SHIELDS_FILE}`;
  const shieldsJ = `${base}${SHIELDS_JSON}`;
  if (active.length) {
    changed[shieldsTs] = shieldsSource(active);
    changed[shieldsJ] = shieldsJson(active);
  } else {
    changed[shieldsTs] = null;
    changed[shieldsJ] = null;
  }
  // Wiring: a route keeps its guard while another shield uses it; the middleware likewise.
  const w = entry.wiring;
  const stillUsed = rest.some((s) => s.wiring.file === w.file);
  const current = readText(root, w.file);
  if (!stillUsed && current !== null) {
    // A file Himaya wrote whole is replaced only if nobody changed it since: never lose their edits.
    const whole = w.kind === "middleware" && (w.created || w.replacedTripwire);
    if (whole && record.files[w.file] !== sha256(current))
      throw new ShieldRefused(SHIELD_TEXT.editedSince(w.file));
    if (w.kind === "middleware" && w.created) changed[w.file] = null;
    else if (w.kind === "middleware" && w.replacedTripwire)
      changed[w.file] = tripwireMiddlewareSource();
    else changed[w.file] = removeGuard(current);
  }
  record.shields = rest;
  for (const [p, t] of Object.entries(changed)) {
    if (p in record.files) {
      if (t === null) delete record.files[p];
      else record.files[p] = sha256(t);
    }
  }
  if (w.kind === "middleware" && w.replacedTripwire && !stillUsed) {
    const tripText = readText(root, TRIPWIRES_JSON);
    const t = tripText === null ? null : parseJson(tripText);
    if (t?.ok && isRecord(t.value) && isRecord(t.value.files)) {
      t.value.files[w.file] = sha256(tripwireMiddlewareSource());
      changed[TRIPWIRES_JSON] = JSON.stringify(t.value, null, 2) + "\n";
    }
  }
  changed[SHIELDS_RECORD] = rest.length ? JSON.stringify(record, null, 2) + "\n" : null;
  for (const p of Object.keys(changed)) assertInside(root, p);
  for (const [p, t] of Object.entries(changed)) {
    const abs = join(root, p);
    if (t === null) rmSync(abs, { force: true });
    else writeFileSync(abs, t);
  }
  return Object.keys(changed);
}

// ---------- engine-owned suites ----------

type TestRequest = {
  method: string;
  path: string;
  headers: Record<string, string>;
  query: Record<string, string>;
  body?: string;
};
export type ShieldSuite = {
  advisory: string;
  blocked: TestRequest[];
  legitimate: TestRequest[];
  lookalike: TestRequest[];
};

/** Concrete paths for the app's routes (dynamic segments filled with a plain value). */
function routePaths(root: string): string[] {
  const paths = appRoutes(walkProject(root).files).map(
    (r) =>
      "/" +
      r.map((s) => (s === "*" ? "himaya-test" : s === "**" ? "himaya-test/deep" : s)).join("/"),
  );
  return [...new Set(["/", ...paths])].sort();
}

function pathFits(pattern: string | undefined, path: string): boolean {
  if (!pattern) return true;
  const want = pattern.split("/").filter(Boolean);
  const got = path.split("/").filter(Boolean);
  for (let i = 0; i < want.length; i++) {
    if (want[i] === "**") return true;
    if (i >= got.length || (want[i] !== "*" && want[i] !== got[i])) return false;
  }
  return want.length === got.length;
}

const NORMAL_HEADERS: Record<string, string> = {
  accept: "text/html,application/json;q=0.9,*/*;q=0.8",
  "accept-language": "en-GB,en;q=0.9",
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
  cookie: "theme=light",
};

/**
 * The suite for one definition: requests that carry only the matching shape (never a payload) on
 * every path the shield covers; every route's ordinary requests; and look-alikes that differ only
 * in a safe way (another header name, another value). Built by the engine from the definition.
 */
export function buildSuite(def: ShieldDefinition, routes: readonly string[]): ShieldSuite {
  const m = def.match;
  const covered =
    def.layer.type === "route"
      ? [def.layer.route]
      : [
          ...new Set([
            ...routes.filter((p) => pathFits(m.path, p)),
            ...(m.path
              ? [m.path.replace(/\*\*/g, "himaya-test/deep").replace(/\*/g, "himaya-test")]
              : []),
          ]),
        ];
  const methods = m.methods ?? ["GET", "POST"];
  const shape = (): Pick<TestRequest, "headers" | "query"> & { body?: string } => {
    const headers: Record<string, string> = { ...NORMAL_HEADERS };
    const query: Record<string, string> = {};
    if (m.header) headers[m.header.name] = m.header.equals ?? m.header.contains ?? "1";
    if (m.query) query[m.query.name] = m.query.equals ?? m.query.contains ?? "1";
    if (m.contentType) headers["content-type"] = m.contentType;
    return { headers, query };
  };
  // The shape on every covered path, also sent the ways Next.js still routes to the same handler:
  // percent-encoded, under a locale prefix, and with the header sent twice.
  const encode = (path: string) => path.replace(/[a-z]/, (c) => `%${c.charCodeAt(0).toString(16)}`);
  const blocked = covered.flatMap((path) =>
    methods.flatMap((method) => {
      const base = { method, path, ...shape() };
      const variants: TestRequest[] = [base, { ...base, path: `/en${path === "/" ? "" : path}` }];
      if (path !== "/") variants.push({ ...base, path: encode(path) });
      if (m.header) {
        const v = base.headers[m.header.name] ?? "1";
        variants.push({ ...base, headers: { ...base.headers, [m.header.name]: `${v}, ${v}` } });
      }
      return variants;
    }),
  );
  // Ordinary requests on every route, including what Next.js itself sends: page navigations
  // (rsc, router state, prefetch), server actions, form uploads and signed-in API calls.
  const legitimate = routes.flatMap((path): TestRequest[] => [
    { method: "GET", path, headers: { ...NORMAL_HEADERS }, query: {} },
    {
      method: "GET",
      path,
      headers: {
        ...NORMAL_HEADERS,
        rsc: "1",
        "next-router-state-tree": "%5B%22%22%5D",
        "next-url": path,
      },
      query: {},
    },
    {
      method: "GET",
      path,
      headers: { ...NORMAL_HEADERS, "next-router-prefetch": "1", rsc: "1" },
      query: {},
    },
    {
      method: "POST",
      path,
      headers: {
        ...NORMAL_HEADERS,
        "content-type": "application/json",
        authorization: "Bearer himaya-test-token",
      },
      query: {},
      body: '{"name":"Friend"}',
    },
    {
      method: "POST",
      path,
      headers: {
        ...NORMAL_HEADERS,
        "next-action": "7f3a9c0d1e2b",
        "content-type": "text/plain;charset=UTF-8",
      },
      query: {},
      body: "[]",
    },
    {
      method: "POST",
      path,
      headers: { ...NORMAL_HEADERS, "content-type": "multipart/form-data; boundary=himaya" },
      query: {},
      body: '--himaya\r\nContent-Disposition: form-data; name="name"\r\n\r\nFriend\r\n--himaya--\r\n',
    },
    ...["PUT", "PATCH", "DELETE"].map((method) => ({
      method,
      path,
      headers: { ...NORMAL_HEADERS, "content-type": "application/json" },
      query: {},
      body: "{}",
    })),
  ]);
  const lookalike: TestRequest[] = [];
  for (const path of covered.slice(0, 20))
    for (const method of methods) {
      if (m.header) {
        const value = m.header.equals ?? m.header.contains ?? "1";
        lookalike.push({
          method,
          path,
          headers: { ...NORMAL_HEADERS, [`x-${m.header.name}`]: value },
          query: {},
        });
        lookalike.push({
          method,
          path,
          headers: { ...NORMAL_HEADERS, [`${m.header.name}-safe`]: value },
          query: {},
        });
        if (m.header.equals !== undefined || m.header.contains !== undefined)
          lookalike.push({
            method,
            path,
            headers: { ...NORMAL_HEADERS, [m.header.name]: "safe-value" },
            query: {},
          });
      }
      if (m.query) {
        const value = m.query.equals ?? m.query.contains ?? "1";
        lookalike.push({
          method,
          path,
          headers: { ...NORMAL_HEADERS },
          query: { [`${m.query.name}_safe`]: value },
        });
        if (m.query.equals !== undefined || m.query.contains !== undefined)
          lookalike.push({
            method,
            path,
            headers: { ...NORMAL_HEADERS },
            query: { [m.query.name]: "safe-value" },
          });
      }
      if (m.contentType)
        lookalike.push({
          method,
          path,
          headers: { ...NORMAL_HEADERS, "content-type": "text/plain" },
          query: {},
        });
    }
  return { advisory: def.advisory, blocked, legitimate, lookalike };
}

export type TestCase = { name: string; passed: boolean; detail?: string };
type Matcher = (
  r: Request,
  scope: string,
  deps: { send: typeof fetch; now: () => number; log: (l: string) => void },
) => Response | null;

/** Imports generated TypeScript as a fresh module (each import gets a unique address). */
async function loadMatcher(source: string): Promise<Matcher> {
  const js = ts.transpileModule(`${source}\n// ${randomBytes(8).toString("hex")}\n`, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod: unknown = await import(
    `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`
  );
  if (!isRecord(mod) || typeof mod.shieldResponse !== "function")
    throw new ShieldRefused(SHIELD_TEXT.didntLoad);
  return mod.shieldResponse as Matcher;
}

const toRequest = (t: TestRequest) => {
  const url = new URL(`https://app.example.invalid${t.path}`);
  for (const [k, v] of Object.entries(t.query)) url.searchParams.set(k, v);
  return new Request(url, {
    method: t.method,
    headers: t.headers,
    ...(t.body !== undefined && t.method !== "GET" && t.method !== "HEAD" ? { body: t.body } : {}),
  });
};

/**
 * Whether every target function starts with exactly Himaya's two guard lines (the right scope, a
 * return of the block) and the file imports the real matcher. A guard that doesn't return, or calls
 * something else, would pass a looser check while blocking nothing.
 */
function guardExact(
  text: string,
  path: string,
  kind: "middleware" | "route",
  scope: string | null,
  importPath: string,
): boolean {
  const sf = memory().createSourceFile(`/x/${path.split("/").pop() ?? "f.ts"}`, text);
  const fns = targets(sf, kind);
  const imported = sf
    .getImportDeclarations()
    .some(
      (d) =>
        d.getModuleSpecifierValue() === importPath &&
        d.getNamedImports().some((n) => n.getName() === "shieldResponse" && !n.getAliasNode()),
    );
  return (
    imported &&
    fns.length > 0 &&
    fns.every((fn) => {
      const body = bodyOf(fn);
      const param = firstParam(fn);
      const [first, second] = body && Node.isBlock(body) ? body.getStatements() : [];
      const call =
        scope === null
          ? `shieldResponse(${param ?? ""})`
          : `shieldResponse(${param ?? ""}, ${JSON.stringify(scope)})`;
      return (
        !!param &&
        first?.getText() === `const himayaShield = ${call};` &&
        second?.getText() === "if (himayaShield) return himayaShield;"
      );
    })
  );
}

/**
 * Runs the engine-owned suite for every active shield (or only `only`). `matcherSource` lets the
 * engine's own tests run the suite against a deliberately weak matcher.
 */
/** The suite file the engine wrote when the shield was added (its hash is checked first). */
function storedSuite(root: string, advisory: string): ShieldSuite | null {
  const text = readText(root, `${SUITE_DIR}/${advisory}.json`);
  const parsed = text === null ? null : parseJson(text);
  if (!parsed?.ok || !isRecord(parsed.value)) return null;
  const list = (x: unknown): TestRequest[] =>
    (Array.isArray(x) ? (x as unknown[]) : []).filter(isRecord).map((t) => ({
      method: typeof t.method === "string" ? t.method : "GET",
      path: typeof t.path === "string" && t.path.startsWith("/") ? t.path : "/",
      headers: isRecord(t.headers)
        ? Object.fromEntries(
            Object.entries(t.headers).filter(
              (e): e is [string, string] => typeof e[1] === "string",
            ),
          )
        : {},
      query: isRecord(t.query)
        ? Object.fromEntries(
            Object.entries(t.query).filter((e): e is [string, string] => typeof e[1] === "string"),
          )
        : {},
      ...(typeof t.body === "string" ? { body: t.body } : {}),
    }));
  const v = parsed.value;
  return {
    advisory,
    blocked: list(v.blocked),
    legitimate: list(v.legitimate),
    lookalike: list(v.lookalike),
  };
}

export async function testShields(
  root: string,
  defs: readonly ShieldDefinition[],
  opts: { only?: string; matcherSource?: string } = {},
): Promise<TestCase[]> {
  const record = readShieldRecord(root);
  if (!record || !record.shields.length) throw new ShieldRefused(SHIELD_TEXT.none);
  const base = baseDir(root);
  const cases: TestCase[] = [];
  const check = (name: string, passed: boolean, detail?: string) =>
    cases.push({ name, passed, ...(detail ? { detail } : {}) });

  // Only Himaya's own code is ever run, and only when the files are exactly what Himaya wrote.
  for (const [p, hash] of Object.entries(record.files)) {
    const text = readText(root, p);
    check(SHIELD_TEXT.caseUnchanged(p), text !== null && sha256(text) === hash);
  }
  if (
    opts.only &&
    !record.shields.some((s) => s.advisory.toUpperCase() === opts.only?.toUpperCase())
  )
    throw new ShieldRefused(SHIELD_TEXT.notActive(opts.only));
  // The engine's own definitions decide what runs; the app's copy is only compared with them.
  let active: ActiveShield[];
  try {
    active = engineActive(
      record.shields.map((s) => s.advisory),
      defs,
    );
  } catch (e) {
    if (!(e instanceof ShieldRefused)) throw e;
    check(e.message, false);
    return cases;
  }
  check(
    SHIELD_TEXT.caseCopyAll,
    JSON.stringify(writtenActive(root, base)) === JSON.stringify(active),
  );
  check(
    SHIELD_TEXT.caseTemplate,
    readText(root, `${base}${SHIELDS_FILE}`) === shieldsSource(active),
  );
  for (const [advisory, hash] of Object.entries(record.suites)) {
    const text = readText(root, `${SUITE_DIR}/${advisory}.json`);
    check(SHIELD_TEXT.caseSuite(advisory), text !== null && sha256(text) === hash);
  }
  if (cases.some((c) => !c.passed)) return cases;

  const matcher = await loadMatcher(opts.matcherSource ?? shieldsSource(active));
  const routes = routePaths(root);
  for (const entry of record.shields) {
    if (opts.only && entry.advisory.toUpperCase() !== opts.only.toUpperCase()) continue;
    const def = defs.find((d) => d.advisory === entry.advisory);
    if (!def || def.layer.type === "host") {
      check(SHIELD_TEXT.caseDefinition(entry.advisory), false);
      continue;
    }
    // Runs first: exactly the guard lines first, and the middleware runs for every covered path.
    const w = entry.wiring;
    const wired = readText(root, w.file) ?? "";
    check(
      SHIELD_TEXT.caseFirst(def.advisory, w.file),
      guardExact(
        wired,
        w.file,
        w.kind,
        w.kind === "route" ? w.route : null,
        importFrom(w.file, base),
      ),
    );
    // The suite the engine recorded when the shield was added, plus today's routes.
    const fresh = buildSuite(def, routes);
    const stored = storedSuite(root, def.advisory);
    const suite: ShieldSuite = {
      advisory: def.advisory,
      blocked: [...(stored?.blocked ?? []), ...fresh.blocked],
      legitimate: [...(stored?.legitimate ?? []), ...fresh.legitimate],
      lookalike: [...(stored?.lookalike ?? []), ...fresh.lookalike],
    };
    if (w.kind === "middleware") {
      check(
        SHIELD_TEXT.caseNotSkippable(def.advisory),
        (await skippableMiddleware(root, defs)).length === 0,
      );
      const sf = memory().createSourceFile("/x/m.ts", wired);
      const config = sf.getVariableDeclaration("config")?.getText() ?? "";
      const matchers = matcherRegexes(config);
      // A matcher Himaya can't read, or one with conditions, never counts as covering anything.
      const unreadable =
        /\bmatcher\b/.test(config) && (matchers.length === 0 || /\b(has|missing)\s*:/.test(config));
      const uncovered = suite.blocked
        .map((b) => b.path)
        .filter((p) => unreadable || (matchers.length > 0 && !matchers.some((re) => re.test(p))));
      check(
        SHIELD_TEXT.caseCovered(def.advisory),
        uncovered.length === 0,
        unreadable ? SHIELD_TEXT.matcherUnreadable : [...new Set(uncovered)].slice(0, 3).join(", "),
      );
    }
    const scope = w.kind === "route" ? w.route : "middleware";
    const logged: string[] = [];
    const deps = {
      send: () => Promise.resolve(new Response("ok")),
      now: () => 1_000_000,
      log: (l: string) => void logged.push(l),
    };
    const run = (t: TestRequest) => matcher(toRequest(t), scope, deps);
    const missed = suite.blocked.filter((t) => run(t)?.status !== def.response.status);
    check(
      SHIELD_TEXT.caseBlocked(def.advisory, suite.blocked.length, def.response.status),
      missed.length === 0,
      missed
        .slice(0, 3)
        .map((t) => `${t.method} ${t.path}`)
        .join(", "),
    );
    check(
      SHIELD_TEXT.caseEvent(def.advisory),
      logged.some(
        (l) => l.startsWith("security:shield.block ") && l.includes(`"advisory":"${def.advisory}"`),
      ),
    );
    const hurt = suite.legitimate.filter((t) => run(t) !== null);
    check(
      SHIELD_TEXT.caseLegitimate(suite.legitimate.length),
      hurt.length === 0,
      hurt
        .slice(0, 3)
        .map((t) => `${t.method} ${t.path}`)
        .join(", "),
    );
    const wrong = suite.lookalike.filter((t) => run(t) !== null);
    check(
      SHIELD_TEXT.caseLookalike(suite.lookalike.length),
      wrong.length === 0,
      wrong
        .slice(0, 3)
        .map((t) => `${t.method} ${t.path} ${Object.keys(t.headers).join(",")}`)
        .join("; "),
    );
  }
  return cases;
}

// ---------- list ----------

export type ShieldStatus = {
  advisory: string;
  package: string;
  state: "active" | "no-longer-needed" | "available" | "host-only";
  days?: number;
  fixed: string;
};

/** Active shields (and whether they are still needed), and shields available for installed packages. */
export async function shieldStatus(
  root: string,
  defs: readonly ShieldDefinition[],
  now = Date.now(),
): Promise<ShieldStatus[]> {
  const record = readShieldRecord(root);
  const { ctx, dispose } = createContext(root, { online: false });
  let installed: { name: string; version: string }[];
  try {
    installed = installedPackages(ctx);
  } finally {
    await dispose();
  }
  const affected = (d: ShieldDefinition) =>
    installed.some((p) => p.name === d.package && satisfies(p.version, d.affected));
  const out: ShieldStatus[] = [];
  for (const s of record?.shields ?? []) {
    const d = defs.find((x) => x.advisory === s.advisory);
    out.push({
      advisory: s.advisory,
      package: d?.package ?? "",
      fixed: d?.fixed ?? "",
      state: d && affected(d) ? "active" : "no-longer-needed",
      days: Math.floor((now - Date.parse(s.added)) / 86_400_000),
    });
  }
  for (const d of defs)
    if (!out.some((o) => o.advisory === d.advisory) && affected(d))
      out.push({
        advisory: d.advisory,
        package: d.package,
        fixed: d.fixed,
        state: d.layer.type === "host" ? "host-only" : "available",
      });
  return out;
}

// ---------- on a branch ----------

export const shieldBranch = (id: string) => `himaya/shield-${id.toLowerCase()}`;
export const removalBranch = (id: string) => `himaya/remove-shield-${id.toLowerCase()}`;

/** Adds a planned shield on its own himaya/ branch and commits it (after the owner's yes). */
export function commitShield(
  root: string,
  plan: ShieldPlan,
  now = new Date(),
): { branch: string; files: string[] } {
  assertClean(root);
  const branch = shieldBranch(plan.def.advisory);
  startBranch(root, branch);
  const files = writeShield(root, plan, now);
  commitFiles(
    root,
    files,
    `Add a stopgap shield for ${plan.def.advisory} until ${plan.def.package} ${plan.def.fixed}`,
  );
  return { branch, files };
}

/** Removes a shield on its own himaya/ branch and commits the removal (after the owner's yes). */
export function commitRemoval(
  root: string,
  advisory: string,
  defs: readonly ShieldDefinition[],
): { branch: string; files: string[] } {
  if (
    !readShieldRecord(root)?.shields.some(
      (s) => s.advisory.toUpperCase() === advisory.toUpperCase(),
    )
  )
    throw new ShieldRefused(SHIELD_TEXT.notActive(advisory));
  assertClean(root);
  const branch = removalBranch(advisory);
  startBranch(root, branch);
  const files = removeShield(root, advisory, defs);
  commitFiles(root, files, `Remove the stopgap shield for ${advisory.toUpperCase()}`);
  return { branch, files };
}
