/**
 * The code harness (ARCHITECTURE: Proving fixes, ACCESS, INJ, PAY and AI checks): the project's own
 * handlers, run with Himaya's stand-ins instead of real clients, in a separate Node process.
 *
 * 1. Every code file is transpiled into a temporary folder outside the project, its imports pointed
 *    at the project's other files or at the stand-ins (`mocks.ts`). Network modules refuse.
 * 2. A child process runs the cases: each case gets fresh copies of every module (a loader hook
 *    adds the case number to every address), so a rate limiter or cache can't leak between cases.
 * 3. Each call's response (or thrown error, or returned value) and the case's log of database,
 *    payment, AI, fetch and shell calls come back as JSON. The engine judges them; nothing the
 *    project prints is trusted as a result.
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { ts } from "ts-morph";
import type { Tree } from "../tree.js";
import type { Json } from "../types.js";
import { isRecord } from "../../engine/configs.js";
import { BLOCKED_BUILTINS, MOCKS, NETWORK_SOURCE, STATE_SOURCE } from "./mocks.js";
import { egressEnv } from "../../universal/egress.js";

export type HarnessRequest = {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
};

export type HarnessCall =
  | ({ kind: "route"; file: string; params?: Record<string, string> } & HarnessRequest)
  | ({ kind: "edge"; file: string } & HarnessRequest)
  | ({ kind: "middleware"; file: string } & HarnessRequest)
  | { kind: "function"; file: string; export: string; args: Json[]; request?: HarnessRequest }
  | { kind: "component"; file: string; export: string; props: Json; request?: HarnessRequest };

export type HarnessCase = {
  id: string;
  /** Rows per table for the Supabase stand-in. */
  db: Record<string, Record<string, Json>[]>;
  /** Session token → the user it signs in (anything else is no session). */
  sessions: Record<
    string,
    { id: string; email: string; app_metadata?: Json; user_metadata?: Json }
  >;
  env: Record<string, string>;
  /** Scripted AI replies, in order. */
  ai: { content?: string | null; tool_calls?: { name: string; arguments: Json }[] }[];
  /** Unique columns per table, so a repeated insert fails like it would in Postgres. */
  unique?: Record<string, string[][]>;
  /** Payment-provider records the stand-ins answer fetches with. */
  payments?: Json;
  /** Every database call fails with this message (for error-detail tests). */
  failDb?: string;
  /** What a stand-in fetch returns as the body. */
  fetchReply?: string;
  calls: HarnessCall[];
};

export type CallResult = {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  value?: Json;
  thrown?: string;
  redirect?: string;
  notFound?: boolean;
};

export type LogEntry = Record<string, Json>;

export type HarnessResult = { id: string; calls: CallResult[]; log: LogEntry[]; error?: string };

/**
 * The child's entry point, written into the harness folder's own `__himaya/` (so the hook can tell
 * Himaya's code from the app's). It runs with Node's permission model (read only the harness
 * folder, write nothing, no processes or workers), takes network modules and globals away from the
 * app's code, and talks to the engine only over a private IPC channel the app can't reach.
 */
const RUNNER = String.raw`
import { registerHooks } from "node:module";
const HIMAYA = new URL("./", import.meta.url).href;
const ROOT = new URL("../", import.meta.url).href;
const BLOCKED = new Set(["net", "tls", "http", "https", "http2", "dgram", "dns", "child_process", "worker_threads", "cluster", "inspector", "vm", "module", "repl", "wasi"]);
const talk = typeof process.send === "function" ? process.send.bind(process) : null;
const blockedName = (s) => BLOCKED.has(String(s).replace(/^node:/, "").split("/")[0]);
if (!talk) process.exit(3);
if (typeof registerHooks !== "function") { talk({ fatal: "Handler proofs need Node 22.15 or newer." }, undefined, undefined, () => process.exit(0)); }
registerHooks({
  resolve(specifier, context, next) {
    const parent = context.parentURL || "";
    const fromApp = parent.startsWith(ROOT) && !parent.startsWith(HIMAYA);
    if (fromApp && blockedName(specifier)) throw new Error("Himaya proofs refuse " + specifier);
    const r = next(specifier, context);
    if (fromApp && r.url.startsWith(HIMAYA) && !r.url.startsWith(HIMAYA + "mocks/") && !r.url.startsWith(HIMAYA + "network.mjs")) throw new Error("Himaya proofs refuse " + specifier);
    const m = /[?&]c=(\d+)/.exec(parent);
    if (m && r.url.startsWith(ROOT) && !r.url.includes("?")) return { ...r, url: r.url + "?c=" + m[1], shortCircuit: true };
    return r;
  },
});
// Ways to the network or the process that don't go through an import.
const builtin = process.getBuiltinModule;
process.getBuiltinModule = (name) => { if (blockedName(name)) throw new Error("Himaya proofs refuse " + name); return builtin ? builtin.call(process, name) : undefined; };
process.binding = () => { throw new Error("Himaya proofs refuse process.binding"); };
process._linkedBinding = process.binding;
for (const g of ["WebSocket", "EventSource", "WebSocketStream"]) try { Object.defineProperty(globalThis, g, { value: undefined, configurable: false, writable: false }); } catch {}
// The engine keeps the last result it hears for each case, and the runner sends the real one only
// after the case has finished, so a message the app's code forged earlier is overwritten.
for (const k of ["send", "disconnect"]) try { Object.defineProperty(process, k, { value: undefined, configurable: false, writable: false }); } catch {}
process.argv = [process.argv[0] || "node", "himaya-proof"];
const plain = (v, depth = 0) => {
  if (depth > 8) return null;
  if (v === null || v === undefined) return null;
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "function") return null;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.slice(0, 200).map((x) => plain(x, depth + 1));
  if (typeof v === "object") { const o = {}; for (const [k, x] of Object.entries(v).slice(0, 200)) o[k] = plain(x, depth + 1); return o; }
  return String(v);
};
async function response(res) {
  if (!res || typeof res.status !== "number") return { value: plain(res) };
  const headers = {}; res.headers.forEach((v, k) => { headers[k] = v; });
  let body = ""; try { body = (await res.text()).slice(0, 20000); } catch {}
  return { status: res.status, headers, body };
}
const request = (call) => new Request(call.url, { method: call.method, headers: call.headers || {}, ...(call.body !== undefined && call.method !== "GET" && call.method !== "HEAD" ? { body: call.body } : {}) });
const env = { ...process.env };
async function run(cases) {
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    const st = { db: c.db, sessions: c.sessions, env: c.env, ai: (c.ai || []).slice(), unique: c.unique || {}, rpc: {}, payments: c.payments || {}, log: [], request: null, failDb: c.failDb || null, edge: null };
    // The case's state lives in a module only Himaya's stand-ins may import (fresh per case).
    (await import(HIMAYA + "state.mjs?c=" + i)).setState(st);
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, c.env);
    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input && input.url) || String(input);
      st.log.push({ kind: "fetch", url, method: (init && init.method) || "GET" });
      return new Response(c.fetchReply === undefined ? "<html><head><title>Example page</title></head></html>" : c.fetchReply, { status: 200, headers: { "content-type": "text/html" } });
    };
    globalThis.Deno = { serve: (a, b) => { st.edge = typeof a === "function" ? a : b; return { finished: Promise.resolve() }; }, env: { get: (k) => st.env[k], toObject: () => ({ ...st.env }) } };
    for (const level of ["log", "info", "warn", "error", "debug"]) console[level] = (...args) => { st.log.push({ kind: "console", level, text: args.map((a) => { try { return typeof a === "string" ? a : JSON.stringify(a); } catch { return String(a); } }).join(" ").slice(0, 4000) }); };
    const out = { id: c.id, calls: [], log: [] };
    for (const call of c.calls) {
      st.request = call.kind === "function" || call.kind === "component" ? call.request || null : { method: call.method, url: call.url, headers: call.headers || {} };
      try {
        const mod = await import(new URL(call.file + ".mjs?c=" + i, ROOT).href);
        if (call.kind === "route") {
          const fn = mod[call.method];
          if (typeof fn !== "function") { out.calls.push({ thrown: "no " + call.method + " handler" }); continue; }
          const p = call.params || {};
          out.calls.push(await response(await fn(request(call), { params: Object.assign(Promise.resolve(p), p) })));
        } else if (call.kind === "edge") {
          if (typeof st.edge !== "function") { out.calls.push({ thrown: "no Deno.serve handler" }); continue; }
          out.calls.push(await response(await st.edge(request(call))));
        } else if (call.kind === "middleware") {
          const fn = mod.middleware || mod.default;
          const { NextRequest } = await import(HIMAYA + "mocks/next__server.mjs?c=" + i);
          if (typeof fn !== "function") { out.calls.push({ status: 200, headers: { "x-middleware-next": "1" }, body: "" }); continue; }
          out.calls.push(await response(await fn(new NextRequest(call.url, { method: call.method, headers: call.headers || {} }))));
        } else {
          const fn = mod[call.export];
          if (typeof fn !== "function") { out.calls.push({ thrown: "no export " + call.export }); continue; }
          const v = call.kind === "component" ? await fn(call.props) : await fn(...(call.args || []));
          out.calls.push(v instanceof Response ? await response(v) : { value: plain(v) });
        }
      } catch (e) {
        out.calls.push({ thrown: String((e && e.message) || e).slice(0, 500), redirect: e && e.himayaRedirect, notFound: !!(e && e.himayaNotFound) });
      }
    }
    out.log = plain(st.log);
    // Sends are asynchronous: wait until each result has gone before the next case (and the exit).
    await new Promise((resolve) => talk({ index: i, result: out }, undefined, undefined, () => resolve(undefined)));
  }
  await new Promise((resolve) => talk({ done: true }, undefined, undefined, () => resolve(undefined)));
  process.exit(0);
}
void env;
process.once("message", (cases) => { void run(Array.isArray(cases) ? cases : []); });
`;

/** Harness folders still on disk (each is removed with its tree; tests check none are left). */
const LIVE = new Set<string>();
export const liveHarnessDirs = (): string[] => [...LIVE];

const safeName = (pkg: string) => pkg.replace(/[^A-Za-z0-9]+/g, "__").replace(/^_+|_+$/g, "");

/** A package name from a specifier: "npm:stripe@16", "https://esm.sh/stripe@14", "@a/b/c" → "@a/b". */
function packageOf(spec: string): string {
  const s = spec
    .replace(/^npm:/, "")
    .replace(/^jsr:/, "")
    .replace(/^https?:\/\/(esm\.sh|cdn\.skypack\.dev|esm\.run|deno\.land\/x)\//, "");
  const parts = s.split("/");
  const strip = (p: string) => p.replace(/(?<=.)@[^/]*$/, "");
  if (s.startsWith("@") && parts.length >= 2) {
    const rest = parts.slice(2).join("/");
    const base = `${parts[0] ?? ""}/${strip(parts[1] ?? "")}`;
    return rest && `${base}/${rest}` in MOCKS ? `${base}/${rest}` : base;
  }
  const base = strip(parts[0] ?? "");
  const sub = parts.slice(1).join("/");
  return sub && `${base}/${sub}` in MOCKS ? `${base}/${sub}` : base;
}

type Built = { dir: string; runner: string };

const IMPORT = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])([^"'\n]+)\2/g;
const CLAUSE = /import\s+([^'";]+?)\s+from\s*["']([^"']+)["']/g;

/** The transpiled copy of the tree's code, built once per tree. */
export function buildHarness(tree: Tree): Built {
  const cached = tree.cache.get("harness");
  if (cached) return cached as Built;
  // The real path: Node names modules by it (on macOS /var is /private/var), and the hook compares.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "himaya-harness-")));
  LIVE.add(dir);
  tree.onDispose(() => {
    rmSync(dir, { recursive: true, force: true });
    LIVE.delete(dir);
  });
  const code = tree.ctx.code();
  const write = (rel: string, text: string) => {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  };
  write("__himaya/state.mjs", STATE_SOURCE);
  write("__himaya/network.mjs", NETWORK_SOURCE);
  const requested = new Map<string, Set<string>>();
  const builtins = new Set(builtinModules);
  for (const [path] of code.files) {
    const text = tree.text(path);
    if (text === null) continue;
    let js = ts.transpileModule(text, {
      fileName: path,
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        jsxImportSource: "react",
        esModuleInterop: true,
        verbatimModuleSyntax: false,
      },
    }).outputText;
    const depth = path.split("/").length - 1;
    const up = depth ? "../".repeat(depth) : "./";
    for (const m of js.matchAll(CLAUSE)) {
      const pkg = packageOf(m[2] ?? "");
      const names = requested.get(pkg) ?? new Set<string>();
      const clause = m[1] ?? "";
      const named = /\{([^}]*)\}/.exec(clause)?.[1];
      if (named)
        for (const n of named
          .split(",")
          .map((x) =>
            x
              .trim()
              .split(/\s+as\s+/)[0]
              ?.trim(),
          )
          .filter(Boolean))
          names.add(n ?? "");
      if (/^\s*[A-Za-z_$][\w$]*\s*(,|$)/.test(clause)) names.add("default");
      requested.set(pkg, names);
    }
    js = js.replace(IMPORT, (whole, lead: string, q: string, spec: string) => {
      const target = code.resolve(path, spec);
      if (target)
        return `${lead}${q}${posix.relative(posix.dirname(path) || ".", `${target}.mjs`).replace(/^(?!\.)/, "./")}${q}`;
      const bare = spec.replace(/^node:/, "");
      if (spec.startsWith("node:") || builtins.has(bare)) {
        if (bare === "child_process") return `${lead}${q}${up}__himaya/mocks/child_process.mjs${q}`;
        if (BLOCKED_BUILTINS.has(bare.split("/")[0] ?? bare))
          return `${lead}${q}${up}__himaya/network.mjs${q}`;
        return `${lead}${q}node:${bare}${q}`;
      }
      if (spec.startsWith(".") || spec.startsWith("/"))
        return `${lead}${q}${up}__himaya/network.mjs${q}`;
      return `${lead}${q}${up}__himaya/mocks/${safeName(packageOf(spec))}.mjs${q}`;
    });
    write(`${path}.mjs`, js);
  }
  // Stand-ins: the known ones, plus a name for anything else an app imports.
  const written = new Set<string>();
  for (const [pkg, names] of requested) {
    const file = `__himaya/mocks/${safeName(pkg)}.mjs`;
    if (written.has(file)) continue;
    written.add(file);
    const known = MOCKS[pkg];
    const have = new Set(known?.exports ?? []);
    const extra = [...names].filter((n) => !have.has(n) && /^[A-Za-z_$][\w$]*$/.test(n));
    write(
      file,
      `${known ? known.source : 'import { missing } from "../state.mjs";\n'}${known ? '\nimport { missing as __missing } from "../state.mjs";\n' : ""}${extra
        .map((n) =>
          n === "default"
            ? `export default ${known ? "__missing" : "missing"}(${JSON.stringify(pkg)}, "default");`
            : `export const ${n} = ${known ? "__missing" : "missing"}(${JSON.stringify(pkg)}, ${JSON.stringify(n)});`,
        )
        .join("\n")}\n`,
    );
  }
  for (const [pkg, m] of Object.entries(MOCKS)) {
    const file = `__himaya/mocks/${safeName(pkg)}.mjs`;
    if (!written.has(file)) write(file, m.source);
  }
  write("__himaya/runner.mjs", RUNNER);
  const built = { dir, runner: join(dir, "__himaya", "runner.mjs") };
  tree.cache.set("harness", built);
  return built;
}

/** Which flag switches on Node's permission model (22 accepts both; newer versions only the first). */
const PERMISSION = process.allowedNodeEnvironmentFlags.has("--permission")
  ? "--permission"
  : "--experimental-permission";

/**
 * Runs the cases in a child process (60 s at most) under Node's permission model: it may read only
 * the harness folder and write nothing. Cases go in and results come out over IPC; a case that
 * never answers comes back as an error.
 */
export async function runHarness(
  tree: Tree,
  cases: readonly HarnessCase[],
): Promise<HarnessResult[]> {
  if (!cases.length) return [];
  const h = buildHarness(tree);
  const got = new Map<number, HarnessResult>();
  let fatal = "";
  const stderr = await new Promise<string>((resolveRun) => {
    const child = spawn(
      process.execPath,
      [PERMISSION, `--allow-fs-read=${h.dir}`, "--no-warnings", h.runner],
      {
        cwd: h.dir,
        env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: h.dir, ...egressEnv() },
        stdio: ["ignore", "ignore", "pipe", "ipc"],
      },
    );
    let err = "";
    child.stderr?.on("data", (d: Buffer) => {
      if (err.length < 4000) err += d.toString("utf8");
    });
    child.on("message", (m: unknown) => {
      if (!isRecord(m)) return;
      if (typeof m.fatal === "string") fatal = m.fatal;
      if (typeof m.index === "number" && isRecord(m.result)) {
        const r = m.result;
        got.set(m.index, {
          id: typeof r.id === "string" ? r.id : String(m.index),
          calls: Array.isArray(r.calls) ? (r.calls as CallResult[]) : [],
          log: Array.isArray(r.log) ? (r.log as LogEntry[]) : [],
        });
      }
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.on("close", () => {
      clearTimeout(timer);
      resolveRun(err);
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolveRun(e.message);
    });
    child.send([...cases]);
  });
  return cases.map((c, i): HarnessResult => {
    const r = got.get(i);
    if (r) return { ...r, id: c.id };
    return {
      id: c.id,
      calls: [],
      log: [],
      error: fatal || stderr.split("\n").slice(0, 3).join(" ") || "the case didn't finish",
    };
  });
}
