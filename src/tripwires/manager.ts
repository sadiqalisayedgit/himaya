/**
 * `himaya tripwire add | list | test` (docs/ARCHITECTURE.md: Tripwires). `add` writes the tripwire
 * files on a himaya/ branch after the owner's yes; `test` checks Himaya's own tripwire code, and
 * refuses to run files that changed since Himaya wrote them; the scan reports tripwire problems.
 */
import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ts } from "ts-morph";
import decoyData from "../data/tripwire-decoys.json" with { type: "json" };
import { sha256 } from "../engine/hash.js";
import { isRecord, parseJson } from "../engine/configs.js";
import { createTextReader, walkProject, type ProjectFile } from "../engine/files.js";
import { appRoutes, matchesRoute } from "./routes.js";
import { shieldMiddlewareSource } from "../shields/templates/app.js";
import {
  LURE_FILE,
  MIDDLEWARE_FILE,
  TRIPWIRE_FILE,
  lureSource,
  middlewareSource,
  tripwireSource,
  type TripwireConfig,
} from "./templates/app.js";

export const TRIPWIRES_JSON = ".himaya/tripwires.json";
export const DEFAULT_LURE_NAME = "NEXT_PUBLIC_ADMIN_API_KEY";
const LURE_NAME = /^NEXT_PUBLIC_[A-Z][A-Z0-9_]{2,60}$/;

export class TripwireRefused extends Error {}

export type TripwireRecord = {
  format: 1;
  decoys: { id: string; path: string }[];
  lures: { id: string; name: string; valueHash: string }[];
  /** Files Himaya wrote, with the hash of what it wrote (base folder included in the path). */
  files: Record<string, string>;
  /** The root layout Himaya added the lure to, or null when the lure isn't in the page. */
  layout: string | null;
};

const DECOY_PATH = /^\/[a-z0-9/_-]{1,100}$/;
const SAFE_ID = /^[A-Z0-9-]{1,20}$/;

export function readRecord(root: string): TripwireRecord | null {
  const path = join(root, TRIPWIRES_JSON);
  if (!existsSync(path) || lstatSync(path).isSymbolicLink()) return null;
  const parsed = parseJson(readFileSync(path, "utf8"));
  if (!parsed.ok || !isRecord(parsed.value)) return null;
  const v = parsed.value;
  const list = (x: unknown) => (Array.isArray(x) ? x.filter(isRecord) : []);
  const str = (x: unknown) => (typeof x === "string" ? x : "");
  const record: TripwireRecord = {
    format: 1,
    decoys: list(v.decoys).map((d) => ({ id: str(d.id), path: str(d.path) })),
    lures: list(v.lures).map((l) => ({
      id: str(l.id),
      name: str(l.name),
      valueHash: str(l.valueHash),
    })),
    files: isRecord(v.files)
      ? Object.fromEntries(
          Object.entries(v.files).filter((e): e is [string, string] => typeof e[1] === "string"),
        )
      : {},
    layout: typeof v.layout === "string" ? v.layout : null,
  };
  // The record names environment variables and paths that go into code: only expected shapes.
  const valid =
    record.decoys.every((d) => SAFE_ID.test(d.id) && DECOY_PATH.test(d.path)) &&
    record.lures.every((l) => SAFE_ID.test(l.id) && LURE_NAME.test(l.name)) &&
    record.lures.length <= 1;
  return valid ? record : null;
}

function configOf(r: TripwireRecord): TripwireConfig {
  const lure = r.lures[0];
  return {
    decoys: r.decoys,
    lure: { id: lure?.id ?? "TW-LURE", name: lure?.name ?? DEFAULT_LURE_NAME },
  };
}

/** `src/` when the app keeps its code there (Next.js wants middleware beside `app/`). */
function baseDir(root: string): string {
  return existsSync(join(root, "src", "app")) || existsSync(join(root, "src", "pages"))
    ? "src/"
    : "";
}

export type AddPlan = {
  base: string;
  decoys: { id: string; path: string }[];
  lureName: string;
  layout: string | null;
};

/** Works out what `add` would write, refusing when the app's layout makes it unsafe. */
export function planTripwires(root: string, lureName = DEFAULT_LURE_NAME): AddPlan {
  if (!LURE_NAME.test(lureName))
    throw new TripwireRefused("The lure name must look like NEXT_PUBLIC_SOMETHING.");
  const pkg = existsSync(join(root, "package.json"))
    ? parseJson(readFileSync(join(root, "package.json"), "utf8"))
    : null;
  const deps =
    pkg?.ok && isRecord(pkg.value) && isRecord(pkg.value.dependencies)
      ? pkg.value.dependencies
      : {};
  if (!("next" in deps))
    throw new TripwireRefused("Tripwires are written for Next.js apps; this isn't one.");
  const base = baseDir(root);
  const existing = ["middleware", "proxy"]
    .flatMap((n) => ["ts", "js", "mjs", "tsx", "jsx"].map((e) => `${base}${n}.${e}`))
    .find((p) => existsSync(join(root, p)));
  if (existing)
    throw new TripwireRefused(
      `This app already has ${existing}. Add one line to it by hand: event.waitUntil(tripwire(request)) (see himaya/tripwire.ts), so Himaya never rewrites your middleware.`,
    );
  if (!existsSync(join(root, "tsconfig.json")))
    throw new TripwireRefused("Tripwires are written in TypeScript, and this app doesn't use it.");
  if (readRecord(root) || existsSync(join(root, TRIPWIRES_JSON)))
    throw new TripwireRefused("Tripwires are already set (himaya tripwire list).");
  for (const p of [TRIPWIRE_FILE, LURE_FILE].map((f) => `${base}${f}`))
    if (existsSync(join(root, p)))
      throw new TripwireRefused(`${p} already exists; Himaya won't replace it.`);
  const { files } = walkProject(root);
  // A lure must be a name the app doesn't use: a real key under that name would be silenced.
  const read = createTextReader();
  const user = files.find(
    (f) => /(\.(tsx?|jsx?|mjs|cjs)|(^|\/)\.env[^/]*)$/.test(f.path) && read(f)?.includes(lureName),
  );
  if (user)
    throw new TripwireRefused(
      `${lureName} is already used in ${user.path}; choose another name with --lure.`,
    );
  const routes = appRoutes(files);
  const publicFiles = new Set(
    files.filter((f) => f.path.startsWith("public/")).map((f) => f.path.slice(6)),
  );
  const decoys = decoyData.decoys
    .map((d) => d.path)
    .filter((p) => !matchesRoute(p, routes) && !publicFiles.has(p))
    .slice(0, 3)
    .map((path, i) => ({ id: `TW-${i + 1}`, path }));
  if (decoys.length < 2)
    throw new TripwireRefused("This app already uses the paths Himaya would use as decoys.");
  const layoutPath = `${base}app/layout.tsx`;
  const layout = existsSync(join(root, layoutPath)) ? layoutPath : null;
  return { base, decoys, lureName, layout };
}

/** Adds the lure component to the root layout: one import and one element after `<body>`. */
const BODY_TAG = /<body(?:\s+[\w-]+(?:=(?:"[^"]*"|'[^']*'|\{[^{}<>]*\}))?)*\s*>/;

export function withLure(layoutText: string, importPath: string): string | null {
  if (!BODY_TAG.test(layoutText) || layoutText.includes("HimayaLure")) return null;
  const body = layoutText.replace(BODY_TAG, (m) => `${m}\n        <HimayaLure />`);
  const lines = body.split("\n");
  let at = 0;
  while (
    at < lines.length &&
    /^\s*(["']use (client|server)["'];?|\/\/.*|)\s*$/.test(lines[at] ?? "")
  )
    at++;
  lines.splice(at, 0, `import { HimayaLure } from "${importPath}";`);
  return lines.join("\n");
}

export type Written = { files: string[]; lureValue: string; record: TripwireRecord };

/** Writes the tripwire files (the caller has made the himaya/ branch and has the owner's yes). */
export function writeTripwires(root: string, plan: AddPlan): Written {
  const lureValue = randomBytes(24).toString("base64url");
  const config: TripwireConfig = {
    decoys: plan.decoys,
    lure: { id: "TW-LURE", name: plan.lureName },
  };
  const contents: Record<string, string> = {
    [`${plan.base}${TRIPWIRE_FILE}`]: tripwireSource(config),
    [`${plan.base}${MIDDLEWARE_FILE}`]: middlewareSource(),
    [`${plan.base}${LURE_FILE}`]: lureSource(plan.lureName),
  };
  if (plan.layout) {
    const depth = plan.layout.split("/").length - 1 - (plan.base ? 1 : 0);
    const updated = withLure(
      readFileSync(join(root, plan.layout), "utf8"),
      `${"../".repeat(depth)}himaya/Lure`,
    );
    if (updated) contents[plan.layout] = updated;
  }
  const layout = plan.layout && contents[plan.layout] ? plan.layout : null;
  const record: TripwireRecord = {
    format: 1,
    decoys: plan.decoys,
    lures: [{ id: "TW-LURE", name: plan.lureName, valueHash: sha256(lureValue) }],
    files: Object.fromEntries(
      Object.entries(contents)
        .filter(([p]) => p !== plan.layout)
        .map(([p, t]) => [p, sha256(t)]),
    ),
    layout,
  };
  contents[TRIPWIRES_JSON] = JSON.stringify(record, null, 2) + "\n";
  // Check every path first, so nothing is written when one of them is unsafe.
  for (const p of Object.keys(contents)) assertInside(root, p);
  for (const [p, t] of Object.entries(contents)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), t);
  }
  return { files: Object.keys(contents), lureValue, record };
}

/**
 * Refuses a path that leaves the project through a link: every existing folder on the way and the
 * file itself must be real (a dangling link would otherwise be written through).
 */
export function assertInside(root: string, rel: string): void {
  if (rel.startsWith("/") || rel.split("/").includes(".."))
    throw new TripwireRefused(`Refusing to write ${rel}.`);
  let at = root;
  for (const part of rel.split("/")) {
    at = join(at, part);
    let st;
    try {
      st = lstatSync(at);
    } catch {
      return; // Nothing exists from here on, so nothing can be a link.
    }
    if (st.isSymbolicLink())
      throw new TripwireRefused(`${rel} goes through a link, so Himaya won't write it.`);
  }
}

/** Problems a scan reports: changed files, decoys the app now serves, links, robots and sitemap. */
export function tripwireProblems(
  r: TripwireRecord,
  read: (path: string) => string | null,
  files: readonly ProjectFile[],
): string[] {
  const out: string[] = [];
  for (const [p, hash] of Object.entries(r.files)) {
    const text = read(p);
    if (text === null) out.push(`The tripwire file ${p} is missing.`);
    else if (sha256(text) !== hash)
      out.push(
        `The tripwire file ${p} changed since Himaya wrote it; review it before trusting it.`,
      );
  }
  if (r.layout !== null && !(read(r.layout) ?? "").includes("<HimayaLure />"))
    out.push(`The lure was removed from ${r.layout}, so it no longer reaches the page.`);
  const routes = appRoutes(files);
  const own = new Set([...Object.keys(r.files), TRIPWIRES_JSON]);
  const built = /(^|\/)(node_modules|\.next|out|dist|build|\.open-next|\.netlify|\.vercel)\//;
  for (const d of r.decoys) {
    if (matchesRoute(d.path, routes))
      out.push(`The app now serves the decoy path ${d.path}, so real users could trip it.`);
    const linked = new RegExp(`${d.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`);
    for (const f of files) {
      if (own.has(f.path) || built.test(f.path)) continue;
      if (!linked.test(read(f.path) ?? "")) continue;
      const where = /robots/.test(f.path)
        ? "robots.txt"
        : /sitemap/.test(f.path)
          ? "the sitemap"
          : f.path;
      out.push(
        `The decoy path ${d.path} appears in ${where}; decoys must never be linked or listed.`,
      );
    }
  }
  return out;
}

// ---------- test ----------

export type TestCase = { name: string; passed: boolean; detail?: string };

type Posted = { url: string; body: Record<string, unknown> };
type Send = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
type Deps = { send: Send; now: () => number; log: (line: string) => void };
type Tripwire = (r: Request) => Promise<void>;
const textOf = (v: unknown) => (typeof v === "string" ? v : "");

/** Imports generated JavaScript as a fresh module (modules are cached by URL, so each is unique). */
async function importFresh(source: string): Promise<Record<string, unknown>> {
  const js = ts.transpileModule(`${source}\n// ${randomBytes(8).toString("hex")}\n`, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod: unknown = await import(
    `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`
  );
  if (!isRecord(mod)) throw new TripwireRefused("Himaya's tripwire code didn't load.");
  return mod;
}

/** Himaya's tripwire template for this config (never the project's file), bound to test deps. */
async function loadTripwire(config: TripwireConfig, deps: Deps): Promise<Tripwire> {
  const mod = await importFresh(tripwireSource(config));
  if (typeof mod.tripwire !== "function")
    throw new TripwireRefused("Himaya's tripwire code didn't load.");
  const run = mod.tripwire as (r: Request, d: Deps) => Promise<void>;
  return (r) => run(r, deps);
}

/**
 * Himaya's middleware template with `next/server` replaced by a stand-in: `NextResponse.next()`
 * returns one marker object, so a test can see that every request gets the same pass-through.
 */
async function loadMiddleware(trip: Tripwire): Promise<{
  run: (r: Request, e: { waitUntil: (p: Promise<unknown>) => void }) => unknown;
  NEXT: unknown;
}> {
  const source = middlewareSource()
    .replace(
      /^import \{ NextResponse[^\n]*\n/m,
      "export const NEXT = { passThrough: true };\nconst NextResponse = { next: () => NEXT };\n",
    )
    .replace(
      /^import \{ tripwire \}[^\n]*\n/m,
      "let tripwire = (_r: Request): Promise<void> => Promise.resolve();\nexport function use(t: (r: Request) => Promise<void>) { tripwire = t; }\n",
    );
  const mod = await importFresh(source);
  if (typeof mod.middleware !== "function" || typeof mod.use !== "function")
    throw new TripwireRefused("Himaya's middleware template didn't load.");
  (mod.use as (t: Tripwire) => void)(trip);
  return {
    run: mod.middleware as (r: Request, e: { waitUntil: (p: Promise<unknown>) => void }) => unknown,
    NEXT: mod.NEXT,
  };
}

/**
 * Checks the tripwires in a sandbox of mocked requests: the middleware gives every request (trap,
 * lure or normal) the same pass-through before any alert finishes; each trap alerts exactly once;
 * normal pages, real API routes and a real key trip nothing; alerts are rate-limited with an
 * "and N more" summary; the webhook comes only from the environment. Nothing leaves the machine.
 */
export async function testTripwires(root: string): Promise<TestCase[]> {
  const r = readRecord(root);
  if (!r) throw new TripwireRefused("No tripwires are set, or .himaya/tripwires.json isn't valid.");
  const config = configOf(r);
  const cases: TestCase[] = [];
  const check = (name: string, passed: boolean, detail?: string) =>
    cases.push({ name, passed, ...(detail ? { detail } : {}) });

  // Only Himaya's own code is ever run: the files must be exactly what Himaya wrote.
  for (const [p, hash] of Object.entries(r.files)) {
    const path = join(root, p);
    const text =
      existsSync(path) && !lstatSync(path).isSymbolicLink() ? readFileSync(path, "utf8") : null;
    check(`${p} is exactly what Himaya wrote`, text !== null && sha256(text) === hash);
  }
  if (cases.some((c) => !c.passed)) return cases;
  const expected = {
    [TRIPWIRE_FILE]: tripwireSource(config),
    [MIDDLEWARE_FILE]: middlewareSource(),
  };
  for (const [suffix, text] of Object.entries(expected)) {
    const p = Object.keys(r.files).find((f) => f.endsWith(suffix));
    // With a stopgap shield added, the middleware is Himaya's combined one (shields first).
    const allowed = suffix === MIDDLEWARE_FILE ? [text, shieldMiddlewareSource(true)] : [text];
    check(
      `${suffix} matches Himaya's template`,
      p !== undefined && allowed.some((t) => r.files[p] === sha256(t)),
    );
  }

  const { files } = walkProject(root);
  const routes = appRoutes(files);
  for (const d of config.decoys)
    check(
      `decoy ${d.path} isn't a real route, so the app answers it with its own 404`,
      !matchesRoute(d.path, routes),
    );

  const lure = randomBytes(24).toString("base64url");
  const realKey = randomBytes(24).toString("base64url");
  const hook = "https://hooks.example.invalid/himaya-test";
  const saved = { lure: process.env[config.lure.name], hook: process.env.HIMAYA_ALERT_WEBHOOK };
  let posted: Posted[] = [];
  let logged: string[] = [];
  let clock = 1_000_000;
  // Alerts are handed to this recorder instead of the network.
  const record: Send = (input, init) => {
    const body: unknown = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
    posted.push({
      url: input instanceof Request ? input.url : String(input),
      body: isRecord(body) ? body : {},
    });
    return Promise.resolve(new Response("ok"));
  };
  const deps: Deps = { send: record, now: () => clock, log: (l) => void logged.push(l) };
  process.env[config.lure.name] = lure;
  process.env.HIMAYA_ALERT_WEBHOOK = hook;
  const base = "https://app.example.invalid";
  const req = (path: string, init: RequestInit = {}) => new Request(base + path, init);
  const first = config.decoys[0]?.path ?? "/";
  try {
    const once = async (name: string, request: Request, expectId: string | null) => {
      const tripwire = await loadTripwire(config, deps);
      posted = [];
      logged = [];
      await tripwire(request);
      const ok =
        expectId === null
          ? posted.length === 0 && logged.length === 0
          : posted.length === 1 && posted[0]?.body.tripwire === expectId && logged.length === 1;
      check(name, ok, ok ? undefined : `${posted.length} alerts`);
      return posted[0];
    };

    // The middleware itself: the same pass-through for every request, before any alert settles.
    const neverSends: Deps = { ...deps, send: () => new Promise<Response>(() => undefined) };
    const mw = await loadMiddleware(await loadTripwire(config, neverSends));
    const settled: boolean[] = [];
    const answers = [
      req(first),
      req("/api/orders", { headers: { authorization: `Bearer ${lure}` } }),
      req("/"),
    ].map((rq, i) => {
      settled[i] = false;
      return mw.run(rq, { waitUntil: (p) => void p.then(() => (settled[i] = true)) });
    });
    await new Promise((res) => setTimeout(res, 20));
    check(
      "a trap, a lure and a normal request all get the app's own response, unchanged",
      answers.every((a) => a === mw.NEXT),
    );
    check(
      "the response doesn't wait for the alert (it is handed to waitUntil)",
      settled[0] === false && settled[1] === false && settled[2] === true,
    );

    for (const d of config.decoys) {
      const hit = await once(
        `decoy ${d.path} alerts exactly once`,
        req(d.path, { headers: { "x-forwarded-for": "203.0.113.77:51234" } }),
        d.id,
      );
      const fields = hit?.body ?? {};
      check(
        `alert for ${d.path} carries the specified fields`,
        hit?.url === hook &&
          fields.event === "tripwire.hit" &&
          fields.path === d.path &&
          fields.method === "GET" &&
          typeof fields.time === "string" &&
          fields.ip === "203.0.113.0/24" &&
          "userAgent" in fields &&
          typeof fields.content === "string",
      );
    }
    const v6 = await once(
      "an IPv6 address is shortened to /48",
      req(first, { headers: { "x-forwarded-for": "[2001:db8:abcd:12::1]:443" } }),
      config.decoys[0]?.id ?? null,
    );
    check("IPv6 shortening keeps only the network", v6?.body.ip === "2001:db8:abcd::/48");
    await once(
      "a lure in a header alerts once",
      req("/api/orders", { headers: { authorization: `Bearer ${lure}` } }),
      config.lure.id,
    );
    await once("a lure in the query alerts once", req(`/api/orders?key=${lure}`), config.lure.id);
    await once(
      "a lure in a form body alerts once",
      req("/api/orders", {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "content-length": String(lure.length + 4),
        },
        body: `key=${lure}`,
      }),
      config.lure.id,
    );
    const real = routes
      .filter((rt) => !rt.includes("**"))
      .map((rt) => "/" + rt.map((s) => (s === "*" ? "1" : s)).join("/"));
    for (const path of real.slice(0, 40))
      await once(
        `real route ${path} trips nothing`,
        req(path, { method: path.startsWith("/api/") ? "POST" : "GET" }),
        null,
      );
    await once(
      "a request with a real key (same length as the lure) trips nothing",
      req("/api/orders", { headers: { authorization: `Bearer ${realKey}`, "x-api-key": realKey } }),
      null,
    );
    const steer = await once(
      "a webhook named in the request is never used",
      req(`${first}?webhook=https://other.example.invalid`, {
        headers: { "x-himaya-webhook": "https://other.example.invalid" },
      }),
      config.decoys[0]?.id ?? null,
    );
    check("alerts go only to HIMAYA_ALERT_WEBHOOK", steer?.url === hook);
    const mention = await once(
      "a lure on any path alerts, with the path made harmless for chat",
      req("/@everyone/x", { headers: { authorization: `Bearer ${lure}` } }),
      config.lure.id,
    );
    const said = textOf(mention?.body.text);
    check("no mentions or markup reach the chat", said.length > 0 && !/[@<>]/.test(said), said);

    // At most 5 alerts a minute, then one "and N more" summary with the next alert.
    const tripwire = await loadTripwire(config, deps);
    posted = [];
    for (let i = 0; i < 8; i++) await tripwire(req(first));
    check("at most 5 alerts a minute", posted.length === 5, `${posted.length} alerts`);
    clock += 61_000;
    await tripwire(req(first));
    const summary = textOf(posted[5]?.body.text);
    check(
      "the next minute's alert says how many were held back",
      /\(and 3 more in the last minute\)/.test(summary),
      summary,
    );

    // Without a webhook, only the security event is logged; nothing is sent anywhere.
    delete process.env.HIMAYA_ALERT_WEBHOOK;
    const quiet = await loadTripwire(config, deps);
    posted = [];
    logged = [];
    await quiet(req(first));
    check(
      "with no webhook set, the hit is only logged as a security event",
      posted.length === 0 &&
        logged.length === 1 &&
        logged[0]?.startsWith("security:tripwire.hit ") === true,
    );
  } finally {
    if (saved.lure === undefined) delete process.env[config.lure.name];
    else process.env[config.lure.name] = saved.lure;
    if (saved.hook === undefined) delete process.env.HIMAYA_ALERT_WEBHOOK;
    else process.env.HIMAYA_ALERT_WEBHOOK = saved.hook;
  }
  return cases;
}

export function listTripwires(root: string): string[] {
  const r = readRecord(root);
  if (!r) return ["No tripwires are set. Add them with: himaya tripwire add"];
  return [
    ...r.decoys.map((d) => `${d.id} · decoy path ${d.path}`),
    ...r.lures.map(
      (l) =>
        `${l.id} · lure key ${l.name} (grants nothing; only its hash is stored)${r.layout ? "" : ": not in the page yet, add <HimayaLure /> to your root layout"}`,
    ),
    `Alerts go to HIMAYA_ALERT_WEBHOOK in your app's environment (at most 5 a minute per running instance).`,
  ];
}
