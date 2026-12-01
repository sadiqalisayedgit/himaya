/**
 * `himaya watch add | list | status | test | remove` (docs/ARCHITECTURE.md: Pattern alerts). `add`
 * writes the migration, the helper and one-line calls at the points Himaya's checks already know,
 * on a himaya/ branch after the owner's yes; `test` runs the engine's suite against Himaya's own
 * helper and migration in an in-memory database with mocked requests; `remove` takes it all out and
 * adds a migration that drops the table and function. Alerts only, and nothing leaves the owner's app.
 */
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Node, SyntaxKind, ts } from "ts-morph";
import { sha256 } from "../engine/hash.js";
import { isRecord, parseJson } from "../engine/configs.js";
import { createContext } from "../engine/scan.js";
import {
  edgeFunctionName,
  requestTaint,
  supabaseChains,
  type RouteHandler,
} from "../engine/code.js";
import { SafeDb } from "../engine/safe-db.js";
import { SUPABASE_SHIM_SQL } from "../engine/supabase-shim.js";
import { assertClean, commitFiles, startBranch } from "../engine/git-branch.js";
import { routeUrl, serverFunctions } from "../packs/nextjs/checks/access.js";
import { securityRefusals } from "../packs/nextjs/checks/hard.js";
import { isAiCall } from "../packs/core/checks/ai.js";
import { assertInside } from "../tripwires/manager.js";
import { readText } from "../shields/record.js";
import { WATCH_CLI, WATCH_TEXT } from "../copy/watch.js";
import {
  DEFAULT_THRESHOLDS,
  EDGE_WATCH_FILE,
  migrationSql,
  removalSql,
  WATCH_FILE,
  WATCH_MARK,
  watchSource,
  type Thresholds,
  type WatchConfig,
} from "./templates/app.js";

export class WatchRefused extends Error {}

export const WATCH_RECORD = ".himaya/watch-record.json";
export const WATCH_BRANCH = "himaya/watch";
export const WATCH_REMOVAL_BRANCH = "himaya/remove-watch";

export type WatchPoint = {
  file: string;
  line: number;
  kind: "recordRead" | "aiCall" | "loginFailed" | "denied";
  /** Only when the point couldn't be instrumented, the plain reason. */
  skipped?: string;
};

export type WatchRecord = {
  format: 1;
  config: WatchConfig;
  runtime: "node" | "deno";
  serverOnly: boolean;
  helper: string;
  migration: string;
  /** Files Himaya wrote whole (helper, migration), with hashes. */
  files: Record<string, string>;
  points: WatchPoint[];
};

const num = (v: unknown, fallback: number, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v)
    ? Math.min(Math.max(Math.round(v), min), max)
    : fallback;
const str = (x: unknown) => (typeof x === "string" ? x : "");
const KINDS = ["recordRead", "aiCall", "loginFailed", "denied"] as const;

/** Thresholds from himaya.md `watch:` (owner overrides), each kept within sensible bounds. */
export function thresholdsFrom(watch: Record<string, unknown>): Thresholds {
  const part = (k: string) => (isRecord(watch[k]) ? watch[k] : {});
  const h = part("record_harvesting");
  const a = part("ai_abuse");
  const l = part("login_guessing");
  const p = part("probing");
  const d = DEFAULT_THRESHOLDS;
  return {
    harvest: {
      distinct: num(h.distinct_records, d.harvest.distinct, 2, 100_000),
      minutes: num(h.minutes, d.harvest.minutes, 1, 1440),
    },
    ai: {
      factor: num(a.factor, d.ai.factor, 1, 1000),
      perHour: num(a.per_hour, d.ai.perHour, 1, 1_000_000),
    },
    login: {
      accounts: num(l.accounts, d.login.accounts, 2, 10_000),
      minutes: num(l.minutes, d.login.minutes, 1, 1440),
      failures: num(l.failures, d.login.failures, 2, 10_000),
      accountMinutes: num(l.account_minutes, d.login.accountMinutes, 1, 1440),
    },
    probe: {
      denials: num(p.denials, d.probe.denials, 2, 100_000),
      minutes: num(p.minutes, d.probe.minutes, 1, 1440),
    },
  };
}

function configFrom(c: Record<string, unknown>): WatchConfig {
  const t = isRecord(c.thresholds) ? c.thresholds : {};
  const g = (k: string) => (isRecord(t[k]) ? t[k] : {});
  const d = DEFAULT_THRESHOLDS;
  return {
    learningDays: num(c.learningDays, 7, 0, 90),
    retentionDays: num(c.retentionDays, 7, 1, 90),
    thresholds: {
      harvest: {
        distinct: num(g("harvest").distinct, d.harvest.distinct, 2, 100_000),
        minutes: num(g("harvest").minutes, d.harvest.minutes, 1, 1440),
      },
      ai: {
        factor: num(g("ai").factor, d.ai.factor, 1, 1000),
        perHour: num(g("ai").perHour, d.ai.perHour, 1, 1_000_000),
      },
      login: {
        accounts: num(g("login").accounts, d.login.accounts, 2, 10_000),
        minutes: num(g("login").minutes, d.login.minutes, 1, 1440),
        failures: num(g("login").failures, d.login.failures, 2, 10_000),
        accountMinutes: num(g("login").accountMinutes, d.login.accountMinutes, 1, 1440),
      },
      probe: {
        denials: num(g("probe").denials, d.probe.denials, 2, 100_000),
        minutes: num(g("probe").minutes, d.probe.minutes, 1, 1440),
      },
    },
  };
}

export function readWatchRecord(root: string): WatchRecord | null {
  const text = readText(root, WATCH_RECORD);
  const parsed = text === null ? null : parseJson(text);
  if (!parsed?.ok || !isRecord(parsed.value)) return null;
  const v = parsed.value;
  return {
    format: 1,
    config: configFrom(isRecord(v.config) ? v.config : {}),
    runtime: v.runtime === "deno" ? "deno" : "node",
    serverOnly: v.serverOnly === true,
    helper: str(v.helper),
    migration: str(v.migration),
    files: isRecord(v.files)
      ? Object.fromEntries(
          Object.entries(v.files).filter((e): e is [string, string] => typeof e[1] === "string"),
        )
      : {},
    points: (Array.isArray(v.points) ? (v.points as unknown[]) : []).filter(isRecord).map((p) => ({
      file: str(p.file),
      line: typeof p.line === "number" ? p.line : 0,
      kind: KINDS.find((k) => k === p.kind) ?? "denied",
      ...(typeof p.skipped === "string" ? { skipped: p.skipped } : {}),
    })),
  };
}

// ---------- add ----------

export type WatchPlan = { record: WatchRecord; contents: Record<string, string> };

const fileBase = (root: string) =>
  existsSync(join(root, "src", "app")) || existsSync(join(root, "src", "pages")) ? "src/" : "";

/** A timestamp later than every existing migration, for a new migration's file name. */
function migrationStamp(existing: readonly string[], now: Date): string {
  const latest =
    existing
      .map((p) => /(?:^|\/)(\d{14})_/.exec(p)?.[1] ?? "")
      .sort()
      .pop() ?? "";
  let stamp = now.toISOString().replace(/\D/g, "").slice(0, 14);
  if (stamp <= latest) stamp = String(BigInt(latest) + 1n);
  return stamp;
}

/** The import path from a file to the helper. */
function importPath(file: string, helper: string): string {
  const fromParts = file.split("/").slice(0, -1);
  const toParts = helper.split("/");
  let i = 0;
  while (i < fromParts.length && fromParts[i] === toParts[i]) i++;
  const rel = [...fromParts.slice(i).map(() => ".."), ...toParts.slice(i)].join("/");
  const path = rel.startsWith(".") ? rel : `./${rel}`;
  return helper.startsWith("supabase/functions/") ? path : path.replace(/\.ts$/, "");
}

const PURE = (n: Node) =>
  n.getDescendantsOfKind(SyntaxKind.CallExpression).length === 0 &&
  n.getDescendantsOfKind(SyntaxKind.AwaitExpression).length === 0 &&
  !Node.isCallExpression(n) &&
  !Node.isAwaitExpression(n);

/** The statement directly inside a block that contains `node` (where a line can go before or after). */
function blockStatement(node: Node, fn: Node): Node | null {
  let n: Node | undefined = node;
  while (n && n !== fn) {
    const parent: Node | undefined = n.getParent();
    if (parent && Node.isBlock(parent)) return n;
    n = parent;
  }
  return null;
}

function requestParam(h: RouteHandler): string | null {
  // A server action's arguments are form values; a Pages API route's request isn't a web Request.
  if (h.method.startsWith("action:") || /^(src\/)?pages\/api\//.test(h.file)) return null;
  const fn = h.fn;
  if (!(
    Node.isFunctionDeclaration(fn) ||
    Node.isArrowFunction(fn) ||
    Node.isFunctionExpression(fn)
  ))
    return null;
  const n = fn.getParameters()[0]?.getNameNode();
  return n && Node.isIdentifier(n) ? n.getText() : null;
}

/** The route's own pattern ("/api/orders/[id]"), never the address as sent. */
function routePattern(h: RouteHandler): string {
  const edge = edgeFunctionName(h.file);
  return edge ? `/functions/v1/${edge}` : (routeUrl(h.file) ?? h.file);
}

type Edit = { at: number; text: string };

/**
 * Lines go on their own line only: after the line a statement ends on, or before the line it starts
 * on, and only when nothing else shares that line (a trailing comment or a second statement would
 * otherwise be taken away by `watch remove`). Line endings follow the file's own.
 */
function lineEdits(text: string) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lineStart = (at: number) => text.lastIndexOf("\n", at - 1) + 1;
  const lineEnd = (at: number) => {
    const n = text.indexOf("\n", at);
    return n < 0 ? text.length : n + 1;
  };
  return {
    eol,
    indentAt: (at: number) => /^[ \t]*/.exec(text.slice(lineStart(at)))?.[0] ?? "  ",
    /** Insert after the line `end` is on, if the rest of that line is blank. */
    after: (end: number, line: string): Edit | null => {
      // Only a comment may follow on that line (it stays where it is: the new line comes after it).
      const rest = text.slice(end, lineEnd(end)).replace(/\r?\n$/, "");
      if (rest.trim() && !/^\s*(\/\/.*|\/\*.*\*\/\s*)$/.test(rest)) return null;
      const at = lineEnd(end);
      return { at, text: `${at === text.length && !text.endsWith("\n") ? eol : ""}${line}${eol}` };
    },
    /** Insert before the line `start` is on, if only indentation comes before it there. */
    before: (start: number, line: string): Edit | null => {
      if (text.slice(lineStart(start), start).trim()) return null;
      return { at: lineStart(start), text: `${line}${eol}` };
    },
  };
}

/** Whether `decl` (a declaration or binding) is in scope at `at` inside `fn` (same function, enclosing block). */
function inScope(decl: Node, at: number, fn: Node): boolean {
  if (decl.getEnd() >= at) return false;
  const owner = decl.getFirstAncestor(
    (a) => Node.isFunctionLikeDeclaration(a) || Node.isArrowFunction(a),
  );
  if (owner !== fn) return false;
  const block = decl.getFirstAncestor((a) => Node.isBlock(a) || a === fn);
  return !!block && block.getPos() <= at && block.getEnd() >= at;
}

/**
 * Where the calls go, from the checks' own analysis: reads of a sensitive table's record by an ID
 * from the request (ACCESS-03), AI calls (AI-01), and login and permission refusals (HARD-07).
 */
function instrument(
  code: ReturnType<ReturnType<typeof createContext>["ctx"]["code"]>,
  sensitive: Set<string>,
  include: (path: string) => boolean,
): { edits: Map<string, Edit[]>; points: WatchPoint[] } {
  const edits = new Map<string, Edit[]>();
  const points: WatchPoint[] = [];
  for (const h of serverFunctions(code)) {
    if (!include(h.file) || h.method === "PAGE") continue;
    const sf = code.files.get(h.file);
    if (!sf) continue;
    const L = lineEdits(sf.getFullText());
    const req = requestParam(h);
    const route = JSON.stringify(routePattern(h));
    const place = (
      kind: WatchPoint["kind"],
      line: number,
      e: Edit | null,
      why = WATCH_TEXT.cantPlace,
    ) => {
      if (!req) return points.push({ file: h.file, line, kind, skipped: WATCH_TEXT.noRequest });
      if (!e) return points.push({ file: h.file, line, kind, skipped: why });
      edits.set(h.file, [...(edits.get(h.file) ?? []), e]);
      return points.push({ file: h.file, line, kind });
    };
    const call = (kind: WatchPoint["kind"], args: string) =>
      `void himayaWatch.${kind}(${req ?? ""}, ${route}${args}); ${WATCH_MARK}`;
    const tainted = requestTaint(h);
    const seen = new Set<Node>();
    // Record reads by ID on sensitive tables: the line goes after the statement that reads (before
    // it when that statement returns or throws, so the line always runs).
    for (const ch of supabaseChains(h.file, sf)) {
      if (ch.kind !== "table" || !ch.target || !sensitive.has(ch.target)) continue;
      if (!(ch.node.getPos() >= h.fn.getPos() && ch.node.getEnd() <= h.fn.getEnd())) continue;
      if (!ch.ops.some((o) => o.name === "select")) continue;
      const byId = ch.ops.find(
        (o) =>
          o.name === "eq" &&
          /^["'`]id["'`]$/.test(o.args[0]?.getText() ?? "") &&
          tainted(o.args[1]),
      );
      const idArg = byId?.args[1];
      if (!idArg) continue;
      const st = blockStatement(ch.node, h.fn);
      if (st && seen.has(st)) continue;
      if (st) seen.add(st);
      const line = (indentOf: number) =>
        `${L.indentAt(indentOf)}${call("recordRead", `, ${JSON.stringify(ch.target)}, ${idArg.getText()}`)}`;
      const exits = !!st && (Node.isReturnStatement(st) || Node.isThrowStatement(st));
      place(
        "recordRead",
        ch.line,
        st && PURE(idArg)
          ? exits
            ? L.before(st.getStart(), line(st.getStart()))
            : L.after(st.getEnd(), line(st.getStart()))
          : null,
      );
    }
    // AI calls: the line goes before the statement that calls the model.
    const ai = h.fn.getDescendantsOfKind(SyntaxKind.CallExpression).find((c) => isAiCall(code, c));
    if (ai) {
      const st = blockStatement(ai, h.fn);
      place(
        "aiCall",
        ai.getStartLineNumber(),
        st ? L.before(st.getStart(), `${L.indentAt(st.getStart())}${call("aiCall", "")}`) : null,
      );
    }
    // Login failures and permission refusals: the line goes first in the refusing branch.
    const attemptedAt = (at: number): string | undefined => {
      const names = [
        ...h.fn
          .getDescendantsOfKind(SyntaxKind.BindingElement)
          .filter((b) => /^(email|phone|username)$/.test(b.getName()))
          .map((b) => ({ node: b, text: b.getName() })),
        ...h.fn
          .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
          .filter((d) => /^(email|phone|username)$/.test(d.getName()))
          .map((d) => ({ node: d, text: d.getName() })),
      ];
      const own = names.find((n) => inScope(n.node, at, h.fn));
      if (own) return own.text;
      // A field read earlier from a variable in scope (`parsed.data.email`).
      for (const p of h.fn.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
        if (
          p.getEnd() >= at ||
          !/^(email|phone|username)$/.test(p.getName()) ||
          !PURE(p) ||
          /\?\./.test(p.getText())
        )
          continue;
        const root = /^[A-Za-z_$][\w$]*/.exec(p.getText())?.[0] ?? "";
        const decl = [
          ...h.fn
            .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
            .filter((d) => d.getName() === root),
          ...h.fn
            .getDescendantsOfKind(SyntaxKind.BindingElement)
            .filter((b) => b.getName() === root),
        ][0];
        if (decl && inScope(decl, at, h.fn) && inScope(p, at, h.fn)) return p.getText();
      }
      return undefined;
    };
    for (const r of securityRefusals(code, h)) {
      if (!Node.isIfStatement(r.node)) continue;
      const kind = r.kind;
      const attempted = kind === "loginFailed" ? attemptedAt(r.node.getStart()) : undefined;
      const args = attempted ? `, String(${attempted})` : "";
      const then = r.node.getThenStatement();
      const parent = r.node.getParent();
      let e: Edit | null = null;
      if (Node.isBlock(then)) {
        const first = then.getStatements()[0];
        const indent = first ? L.indentAt(first.getStart()) : `${L.indentAt(r.node.getStart())}  `;
        e = L.after(then.getStart() + 1, `${indent}${call(kind, args)}`);
      } else if (parent && Node.isBlock(parent) && PURE(r.node.getExpression())) {
        // `if (!user) return …;` as a statement of its own (never an `else if`): the same
        // condition, on its own marked line just before.
        e = L.before(
          r.node.getStart(),
          `${L.indentAt(r.node.getStart())}if (${r.node.getExpression().getText()}) ${call(kind, args)}`,
        );
      }
      place(kind, r.node.getStartLineNumber(), e);
    }
  }
  return { edits, points };
}

export async function planWatch(root: string, now = new Date()): Promise<WatchPlan> {
  if (readWatchRecord(root)) throw new WatchRefused(WATCH_TEXT.already);
  const { ctx, dispose } = createContext(root, { online: false });
  try {
    const d = ctx.discovered;
    const vite = d.vite.present;
    if (!d.nextjs.present && !vite) throw new WatchRefused(WATCH_TEXT.notSupported);
    if (!d.supabase.present || !existsSync(join(root, "supabase", "migrations")))
      throw new WatchRefused(WATCH_TEXT.noSupabase);
    const runtime = vite ? ("deno" as const) : ("node" as const);
    const helper = vite ? EDGE_WATCH_FILE : `${fileBase(root)}${WATCH_FILE}`;
    if (readText(root, helper) !== null) throw new WatchRefused(WATCH_TEXT.exists(helper));
    const serverOnly = !vite && "server-only" in d.dependencies;
    const w = ctx.profile.watch;
    const config: WatchConfig = {
      learningDays: num(w.learning_days ?? w.watch_learning_days, 7, 0, 90),
      retentionDays: num(w.retention_days ?? w.watch_retention_days, 7, 1, 90),
      thresholds: thresholdsFrom(w),
    };
    const schema = await ctx.schema();
    const sensitive = new Set([
      ...ctx.profile.sensitiveTables,
      ...(schema?.tables
        .filter((t) =>
          t.columns.some((c) =>
            /^(user_id|owner_id|customer_id|buyer_id|patient_id|member_id|author_id)$/.test(c.name),
          ),
        )
        .map((t) => t.name) ?? []),
    ]);
    for (const t of ctx.profile.publicTables) sensitive.delete(t);
    const code = ctx.code();
    const { edits, points } = instrument(code, sensitive, (p) =>
      vite ? p.startsWith("supabase/functions/") : !p.startsWith("supabase/functions/"),
    );
    const migration = `supabase/migrations/${migrationStamp(d.supabase.migrations, now)}_himaya_watch.sql`;
    const contents: Record<string, string> = {
      [helper]: watchSource(config, runtime, serverOnly),
      [migration]: migrationSql(),
    };
    for (const [file, list] of edits) {
      const sf = code.files.get(file);
      let text = sf?.getFullText() ?? "";
      const L = lineEdits(text);
      const imports = sf?.getImportDeclarations() ?? [];
      const last = imports[imports.length - 1];
      const line = `import { himayaWatch } from "${importPath(file, helper)}"; ${WATCH_MARK}`;
      // After the last import's line (or at the top); never sharing a line with the app's own code.
      const imp: Edit = (last && L.after(last.getEnd(), line)) ?? {
        at: 0,
        text: `${line}${L.eol}`,
      };
      for (const e of [...list, imp].sort((a, b) => b.at - a.at))
        text = text.slice(0, e.at) + e.text + text.slice(e.at);
      contents[file] = text;
    }
    const record: WatchRecord = {
      format: 1,
      config,
      runtime,
      serverOnly,
      helper,
      migration,
      files: {
        [helper]: sha256(contents[helper] ?? ""),
        [migration]: sha256(contents[migration] ?? ""),
      },
      points,
    };
    return { record, contents };
  } finally {
    await dispose();
  }
}

export function commitWatch(root: string, plan: WatchPlan): { branch: string; files: string[] } {
  assertClean(root);
  startBranch(root, WATCH_BRANCH);
  const contents = {
    ...plan.contents,
    [WATCH_RECORD]: JSON.stringify(plan.record, null, 2) + "\n",
  };
  for (const p of Object.keys(contents)) assertInside(root, p);
  for (const [p, t] of Object.entries(contents)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), t);
  }
  const files = Object.keys(contents);
  commitFiles(root, files, WATCH_CLI.commitAdd);
  return { branch: WATCH_BRANCH, files };
}

/** A file with Himaya's marked lines taken out. */
export function withoutWatch(text: string): string {
  return text
    .split("\n")
    .filter((l) => !l.includes(WATCH_MARK))
    .join("\n");
}

// ---------- remove ----------

export function commitWatchRemoval(
  root: string,
  now = new Date(),
): { branch: string; files: string[] } {
  const record = readWatchRecord(root);
  if (!record) throw new WatchRefused(WATCH_TEXT.none);
  assertClean(root);
  startBranch(root, WATCH_REMOVAL_BRANCH);
  const dir = join(root, "supabase", "migrations");
  const migrations = existsSync(dir) ? readdirSync(dir) : [];
  const changed: Record<string, string | null> = {
    [record.helper]: null,
    [WATCH_RECORD]: null,
    [`supabase/migrations/${migrationStamp(migrations, now)}_himaya_watch_remove.sql`]:
      removalSql(),
  };
  for (const file of new Set(record.points.filter((p) => !p.skipped).map((p) => p.file))) {
    const text = readText(root, file);
    if (text !== null) changed[file] = withoutWatch(text);
  }
  for (const p of Object.keys(changed)) assertInside(root, p);
  for (const [p, t] of Object.entries(changed)) {
    if (t === null) rmSync(join(root, p), { force: true });
    else {
      mkdirSync(dirname(join(root, p)), { recursive: true });
      writeFileSync(join(root, p), t);
    }
  }
  const files = Object.keys(changed);
  commitFiles(root, files, WATCH_CLI.commitRemove);
  return { branch: WATCH_REMOVAL_BRANCH, files };
}

// ---------- test ----------

export type TestCase = { name: string; passed: boolean; detail?: string };
type Counts = {
  count: number;
  distinct?: number;
  daily?: number[];
  started: number;
  learning?: Record<string, number> | null;
};
type RecordArgs = {
  p_pattern: string;
  p_route: string;
  p_key: string;
  p_extra: string | null;
  p_window_seconds: number;
  p_retention_days: number;
  p_cleanup: boolean;
};
type Deps = {
  send: typeof fetch;
  now: () => number;
  cleanup: () => boolean;
  rpc: (args: RecordArgs) => Promise<Counts | null>;
};
type Watch = {
  recordRead: (
    r: Request,
    route: string,
    table: string,
    id: unknown,
    d: Partial<Deps>,
  ) => Promise<void>;
  aiCall: (r: Request, route: string, d: Partial<Deps>) => Promise<void>;
  loginFailed: (
    r: Request,
    route: string,
    a: string | undefined,
    d: Partial<Deps>,
  ) => Promise<void>;
  denied: (r: Request, route: string, d: Partial<Deps>) => Promise<void>;
};

async function loadWatch(source: string): Promise<Watch> {
  const js = ts.transpileModule(
    `${source.replace(/^import "server-only";\n/m, "")}\n// ${randomBytes(8).toString("hex")}\n`,
    {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    },
  ).outputText;
  const mod: unknown = await import(
    `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`
  );
  if (!isRecord(mod) || !isRecord(mod.himayaWatch)) throw new WatchRefused(WATCH_TEXT.didntLoad);
  return mod.himayaWatch as unknown as Watch;
}

/** Whether TypeScript can read a file without a syntax error. */
function parses(file: string, text: string): boolean {
  const out = ts.transpileModule(text, {
    fileName: file,
    reportDiagnostics: true,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.Preserve,
    },
  });
  return (out.diagnostics ?? []).length === 0;
}

const b64url = (s: string) => Buffer.from(s).toString("base64url");
/** A token-shaped string whose payload names an account (the helper reads `sub` from the token the app checked). */
const tokenFor = (sub: string) =>
  `${b64url('{"alg":"none"}')}.${b64url(JSON.stringify({ sub }))}.x`;

/**
 * The engine's suite, run against Himaya's own helper and migration (the project's files must be
 * exactly what Himaya wrote) in an in-memory database, with mocked requests and a recorded webhook.
 */
export async function testWatch(root: string): Promise<TestCase[]> {
  const record = readWatchRecord(root);
  if (!record) throw new WatchRefused(WATCH_TEXT.none);
  const cases: TestCase[] = [];
  const check = (name: string, passed: boolean, detail?: string) =>
    cases.push({ name, passed, ...(detail ? { detail } : {}) });
  for (const [p, hash] of Object.entries(record.files)) {
    const text = readText(root, p);
    check(WATCH_TEXT.caseUnchanged(p), text !== null && sha256(text) === hash);
  }
  check(
    WATCH_TEXT.caseTemplate,
    readText(root, record.helper) === watchSource(record.config, record.runtime, record.serverOnly),
  );
  check(WATCH_TEXT.caseMigration, readText(root, record.migration) === migrationSql());
  // Every file with watch lines still reads as code, with them and without them (what remove leaves).
  for (const file of new Set(record.points.filter((p) => !p.skipped).map((p) => p.file))) {
    const text = readText(root, file) ?? "";
    check(
      WATCH_TEXT.caseCalls(file),
      text.includes(WATCH_MARK) && parses(file, text) && parses(file, withoutWatch(text)),
    );
  }
  if (cases.some((c) => !c.passed)) return cases;

  const db = new SafeDb();
  const salt = randomBytes(24).toString("hex");
  const saved = { salt: process.env.HIMAYA_WATCH_SALT, hook: process.env.HIMAYA_ALERT_WEBHOOK };
  process.env.HIMAYA_WATCH_SALT = salt;
  process.env.HIMAYA_ALERT_WEBHOOK = "https://hooks.example.invalid/himaya-watch-test";
  const keyOf = (v: string) => createHmac("sha256", salt).update(v).digest("hex");
  try {
    await db.useBase(SUPABASE_SHIM_SQL);
    await db.exec(migrationSql(), { remember: true });
    let posted: string[] = [];
    const day = 86_400_000;
    const learningDays = Math.max(1, record.config.learningDays);
    let clock = Date.now();
    let cleanup = false;
    const rpc = async (a: RecordArgs): Promise<Counts | null> => {
      await db.exec("set role service_role");
      try {
        const rows = await db.query<{ r: Counts }>(
          "select public.himaya_watch_record($1, $2, $3, $4, $5, $6, $7) as r",
          [
            a.p_pattern,
            a.p_route,
            a.p_key,
            a.p_extra,
            a.p_window_seconds,
            a.p_retention_days,
            a.p_cleanup,
          ],
        );
        return rows[0]?.r ?? null;
      } finally {
        await db.exec("reset role");
      }
    };
    const send: typeof fetch = (_url, init) => {
      const body: unknown = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
      posted.push(isRecord(body) && typeof body.text === "string" ? body.text : "");
      return Promise.resolve(new Response("ok"));
    };
    const deps = { send, now: () => clock, cleanup: () => cleanup, rpc };
    const ip = (n: number, h = 7) => `198.51.${n}.${h}`;
    // A cookie session for the Next.js helper, a bearer token for the edge helper (as each app does).
    const req = (path: string, opts: { sub?: string; ip?: string } = {}) =>
      new Request(`https://app.example.invalid${path}?q=private-search`, {
        headers: {
          ...(opts.sub
            ? record.runtime === "deno"
              ? { authorization: `Bearer ${tokenFor(opts.sub)}` }
              : {
                  cookie: `sb-ref-auth-token=${encodeURIComponent(JSON.stringify({ access_token: tokenFor(opts.sub) }))}`,
                }
            : {}),
          "x-real-ip": opts.ip ?? ip(1),
        },
      });
    const uuid = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
    const t = record.config.thresholds;
    const orders = "/api/orders/[id]";

    // During the learning week (from the first event the database records) nothing is sent; after
    // it, one summary lists what would have fired.
    const learner = await loadWatch(watchSource({ ...record.config, learningDays }, "node", false));
    for (let i = 0; i < t.harvest.distinct + 10; i++)
      await learner.recordRead(
        req(`/api/orders/${uuid(i)}`, { sub: "learner" }),
        orders,
        "orders",
        uuid(i),
        deps,
      );
    check(WATCH_TEXT.caseLearningQuiet, posted.length === 0, `${posted.length} sent`);
    clock = Date.now() + (learningDays + 1) * day;
    await learner.denied(req("/api/x", { ip: ip(200) }), "/api/x", deps);
    check(
      WATCH_TEXT.caseSummary,
      posted.length === 1 && /would have fired: record harvesting \(1\)/.test(posted[0] ?? ""),
      posted[0],
    );
    const again = await loadWatch(watchSource({ ...record.config, learningDays }, "node", false));
    posted = [];
    await again.denied(req("/api/x", { ip: ip(201) }), "/api/x", deps);
    check(WATCH_TEXT.caseSummaryOnce, posted.length === 0);

    const w = await loadWatch(watchSource(record.config, "node", false));
    const once = async (name: string, at: () => Promise<void>, below: () => Promise<void>) => {
      posted = [];
      await below();
      const quiet = posted.length;
      posted = [];
      await at();
      check(name, quiet === 0 && posted.length === 1, `${quiet} below, ${posted.length} at`);
      return posted[0] ?? "";
    };
    const below = Math.max(1, t.harvest.distinct - 10);
    const harvest = await once(
      WATCH_TEXT.caseHarvest(t.harvest.distinct + 10, below),
      async () => {
        for (let i = 0; i < t.harvest.distinct + 10; i++)
          await w.recordRead(
            req(`/api/orders/${uuid(i)}`, { sub: "acct-a" }),
            orders,
            "orders",
            uuid(i),
            deps,
          );
      },
      async () => {
        for (let i = 0; i < below; i++)
          await w.recordRead(
            req(`/api/orders/${uuid(i)}`, { sub: "acct-b" }),
            orders,
            "orders",
            uuid(i),
            deps,
          );
      },
    );
    check(
      WATCH_TEXT.caseFooter,
      harvest.endsWith("Sent by your app to your webhook. Himaya never sees this."),
    );
    await once(
      WATCH_TEXT.caseAi(t.ai.perHour),
      async () => {
        for (let i = 0; i < t.ai.perHour; i++)
          await w.aiCall(req("/api/assistant", { sub: "acct-c" }), "/api/assistant", deps);
      },
      async () => {
        for (let i = 0; i < t.ai.perHour - 1; i++)
          await w.aiCall(req("/api/assistant", { sub: "acct-d" }), "/api/assistant", deps);
      },
    );
    await once(
      WATCH_TEXT.caseLoginNetwork(t.login.accounts),
      async () => {
        for (let i = 0; i < t.login.accounts; i++)
          await w.loginFailed(
            req("/api/auth/verify-code", { ip: ip(10, i) }),
            "/api/auth/verify-code",
            `user${i}@example.invalid`,
            deps,
          );
      },
      async () => {
        for (let i = 0; i < t.login.accounts - 1; i++)
          await w.loginFailed(
            req("/api/auth/verify-code", { ip: ip(11, i) }),
            "/api/auth/verify-code",
            `other${i}@example.invalid`,
            deps,
          );
      },
    );
    await once(
      WATCH_TEXT.caseLoginAccount(t.login.failures),
      async () => {
        for (let i = 0; i < t.login.failures; i++)
          await w.loginFailed(
            req("/api/auth/verify-code", { ip: ip(20 + (i % 60)) }),
            "/api/auth/verify-code",
            "target@example.invalid",
            deps,
          );
      },
      async () => {
        for (let i = 0; i < t.login.failures - 1; i++)
          await w.loginFailed(
            req("/api/auth/verify-code", { ip: ip(120 + (i % 60)) }),
            "/api/auth/verify-code",
            "second@example.invalid",
            deps,
          );
      },
    );
    await once(
      WATCH_TEXT.caseProbe(t.probe.denials + 1),
      async () => {
        for (let i = 0; i <= t.probe.denials; i++)
          await w.denied(req("/api/admin/products", { ip: ip(100) }), "/api/admin/products", deps);
      },
      async () => {
        for (let i = 0; i < t.probe.denials; i++)
          await w.denied(req("/api/admin/products", { ip: ip(101) }), "/api/admin/products", deps);
      },
    );
    // A made-up Authorization header doesn't change the account a cookie-signed-in app counts.
    if (record.runtime === "node") {
      clock += 120_000; // a new minute for the alert limit
      posted = [];
      const forged = (i: number) => {
        const r = req(`/api/orders/${uuid(300 + i)}`, { sub: "acct-e" });
        const h = new Headers(r.headers);
        h.set("authorization", `Bearer ${tokenFor(`made-up-${i}`)}`);
        return new Request(r.url, { headers: h });
      };
      for (let i = 0; i < t.harvest.distinct + 1; i++)
        await w.recordRead(forged(i), orders, "orders", uuid(300 + i), deps);
      check(WATCH_TEXT.caseForged, posted.length === 1, `${posted.length} sent`);
    }
    // Once per key per hour: the same account going on (and a fresh instance of the app) sends nothing more.
    posted = [];
    const later = await loadWatch(watchSource(record.config, "node", false));
    for (let i = 0; i < 10; i++)
      await later.recordRead(
        req(`/api/orders/${uuid(500 + i)}`, { sub: "acct-a" }),
        orders,
        "orders",
        uuid(500 + i),
        deps,
      );
    check(WATCH_TEXT.caseOncePerHour, posted.length === 0, `${posted.length} sent`);

    // An account that always calls the AI this much isn't abuse (its own daily median counts).
    const busy = keyOf("acct-busy");
    await db.exec(
      `insert into public.himaya_watch_events (pattern, route, key, at) select 'ai', '/api/assistant', '${busy}', date_trunc('day', now()) - (d || ' days')::interval + interval '1 hour' from generate_series(1, 3) d, generate_series(1, ${t.ai.perHour * 2}) n`,
    );
    posted = [];
    for (let i = 0; i < t.ai.perHour; i++)
      await w.aiCall(req("/api/assistant", { sub: "acct-busy" }), "/api/assistant", deps);
    check(WATCH_TEXT.caseAiMedian, posted.length === 0, `${posted.length} sent`);
    // Events outside the window don't count.
    const slow = keyOf("acct-slow");
    await db.exec(
      `insert into public.himaya_watch_events (pattern, route, key, extra, at) select 'harvest', '${orders}', '${slow}', md5(n::text) || md5((n + 1000)::text), now() - interval '${t.harvest.minutes + 1} minutes' from generate_series(1, ${t.harvest.distinct}) n`,
    );
    posted = [];
    for (let i = 0; i < 5; i++)
      await w.recordRead(
        req(`/api/orders/${uuid(900 + i)}`, { sub: "acct-slow" }),
        orders,
        "orders",
        uuid(900 + i),
        deps,
      );
    check(WATCH_TEXT.caseWindow, posted.length === 0, `${posted.length} sent`);

    // Nobody but the service role reaches the table or the function.
    const refused = async (role: string, sql: string) => {
      await db.exec(`set role ${role}`);
      try {
        await db.query(sql);
        return false;
      } catch {
        return true;
      } finally {
        await db.exec("reset role");
      }
    };
    const key = "a".repeat(64);
    for (const role of ["anon", "authenticated"]) {
      check(
        WATCH_TEXT.caseRead(role),
        await refused(role, "select * from public.himaya_watch_events"),
      );
      check(
        WATCH_TEXT.caseWrite(role),
        await refused(
          role,
          `insert into public.himaya_watch_events (pattern, route, key) values ('probe', '/', '${key}')`,
        ),
      );
      check(
        WATCH_TEXT.caseFunction(role),
        await refused(
          role,
          `select public.himaya_watch_record('probe', '/', '${key}', null, 60, 7, false)`,
        ),
      );
    }

    // Retention: events older than the retention period are deleted when cleanup runs.
    await db.exec(
      `insert into public.himaya_watch_events (pattern, route, key, at) values ('probe', '/old', '${key}', now() - interval '${record.config.retentionDays + 1} days')`,
    );
    cleanup = true;
    await w.denied(req("/api/y", { ip: ip(250) }), "/api/y", deps);
    cleanup = false;
    const old = await db.query<{ n: number }>(
      "select count(*)::int as n from public.himaya_watch_events where route = '/old'",
    );
    check(WATCH_TEXT.caseRetention, old[0]?.n === 0);

    // What is stored: HMAC keys, route patterns and times only.
    const rows = await db.query<{
      pattern: string;
      route: string;
      key: string;
      extra: string | null;
    }>("select pattern, route, key, extra from public.himaya_watch_events");
    const all = JSON.stringify(rows);
    check(
      WATCH_TEXT.caseStored,
      rows.length > 0 &&
        rows.every(
          (r) =>
            /^[0-9a-f]{64}$/.test(r.key) && (r.extra === null || /^[0-9a-f]{64}$/.test(r.extra)),
        ) &&
        !/acct-a|acct-c|@example\.invalid|198\.51\.|private-search|00000000-0000-4000/.test(all),
    );
  } finally {
    if (saved.salt === undefined) delete process.env.HIMAYA_WATCH_SALT;
    else process.env.HIMAYA_WATCH_SALT = saved.salt;
    if (saved.hook === undefined) delete process.env.HIMAYA_ALERT_WEBHOOK;
    else process.env.HIMAYA_ALERT_WEBHOOK = saved.hook;
    await db.close();
  }
  return cases;
}

// ---------- simulate ----------

export type Simulation = {
  /** What the learning week would have sent, in the one summary at its end. */
  summary: string | null;
  /** Messages sent during the learning week itself (should be none). */
  duringLearning: string[];
  /** Alerts sent after it: one account opening `reads` different records in `minutes`. */
  alerts: string[];
  reads: number;
  minutes: number;
};

/**
 * Plays a short script through Himaya's own helper and migration in an in-memory database (the
 * same sandbox as `testWatch`, with a recorded webhook): during the learning week one account
 * harvests records and another calls the AI heavily; then, with alerts on, one account opens
 * `reads` different orders in `minutes`, each request allowed on its own. Nothing leaves the process.
 */
export async function simulateWatch(root: string, reads = 340, minutes = 4): Promise<Simulation> {
  const record = readWatchRecord(root);
  if (!record) throw new WatchRefused(WATCH_TEXT.none);
  const db = new SafeDb();
  const saved = { salt: process.env.HIMAYA_WATCH_SALT, hook: process.env.HIMAYA_ALERT_WEBHOOK };
  process.env.HIMAYA_WATCH_SALT = randomBytes(24).toString("hex");
  process.env.HIMAYA_ALERT_WEBHOOK = "https://hooks.example.invalid/himaya-watch-demo";
  try {
    await db.useBase(SUPABASE_SHIM_SQL);
    await db.exec(migrationSql(), { remember: true });
    let posted: string[] = [];
    let clock = Date.now();
    const rpc = async (a: RecordArgs): Promise<Counts | null> => {
      await db.exec("set role service_role");
      try {
        const rows = await db.query<{ r: Counts }>(
          "select public.himaya_watch_record($1, $2, $3, $4, $5, $6, $7) as r",
          [
            a.p_pattern,
            a.p_route,
            a.p_key,
            a.p_extra,
            a.p_window_seconds,
            a.p_retention_days,
            a.p_cleanup,
          ],
        );
        return rows[0]?.r ?? null;
      } finally {
        await db.exec("reset role");
      }
    };
    const send: typeof fetch = (_url, init) => {
      const body: unknown = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
      posted.push(isRecord(body) && typeof body.text === "string" ? body.text : "");
      return Promise.resolve(new Response("ok"));
    };
    const deps = { send, now: () => clock, cleanup: () => false, rpc };
    const req = (path: string, sub: string) =>
      new Request(`https://app.example.invalid${path}`, {
        headers:
          record.runtime === "deno"
            ? { authorization: `Bearer ${tokenFor(sub)}`, "x-real-ip": "198.51.100.7" }
            : {
                cookie: `sb-ref-auth-token=${encodeURIComponent(JSON.stringify({ access_token: tokenFor(sub) }))}`,
                "x-real-ip": "198.51.100.7",
              },
      });
    const uuid = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
    const t = record.config.thresholds;
    const orders = "/api/orders/[id]";
    const day = 86_400_000;
    const learningDays = Math.max(1, record.config.learningDays);
    const w = await loadWatch(watchSource({ ...record.config, learningDays }, "node", false));
    // The learning week: two patterns that would have alerted, and nothing sent.
    for (let i = 0; i < t.harvest.distinct + 10; i++)
      await w.recordRead(req(`/api/orders/${uuid(i)}`, "early-1"), orders, "orders", uuid(i), deps);
    for (let i = 0; i < t.ai.perHour; i++)
      await w.aiCall(req("/api/assistant", "early-2"), "/api/assistant", deps);
    const duringLearning = [...posted];
    posted = [];
    clock += (learningDays + 1) * day;
    await w.denied(req("/api/x", "anyone"), "/api/x", deps);
    const summary = posted[0] ?? null;
    // Alerts on: one account, `reads` different orders in `minutes`.
    posted = [];
    const step = Math.floor((minutes * 60_000) / reads);
    for (let i = 0; i < reads; i++) {
      clock += step;
      await w.recordRead(
        req(`/api/orders/${uuid(10_000 + i)}`, "script-1"),
        orders,
        "orders",
        uuid(10_000 + i),
        deps,
      );
    }
    return { summary, duringLearning, alerts: posted, reads, minutes };
  } finally {
    if (saved.salt === undefined) delete process.env.HIMAYA_WATCH_SALT;
    else process.env.HIMAYA_WATCH_SALT = saved.salt;
    if (saved.hook === undefined) delete process.env.HIMAYA_ALERT_WEBHOOK;
    else process.env.HIMAYA_ALERT_WEBHOOK = saved.hook;
    await db.close();
  }
}

// ---------- status ----------

export function watchStatus(root: string): string[] {
  const r = readWatchRecord(root);
  if (!r) return [WATCH_TEXT.none];
  return [
    WATCH_TEXT.statusLearning(r.config.learningDays),
    WATCH_TEXT.statusPoints(
      r.points.filter((p) => !p.skipped).length,
      r.points.filter((p) => p.skipped).length,
    ),
    WATCH_TEXT.statusThresholds(r.config.thresholds),
    WATCH_TEXT.statusRetention(r.config.retentionDays),
    WATCH_TEXT.statusSize,
  ];
}

export function watchList(root: string): string[] {
  const r = readWatchRecord(root);
  if (!r) return [WATCH_TEXT.none];
  return r.points.map((p) => WATCH_TEXT.point(p.kind, p.file, p.line, p.skipped));
}
