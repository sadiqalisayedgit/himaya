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
import { walkProject, type ProjectFile } from "../engine/files.js";
import { appRoutes, matchesRoute } from "./routes.js";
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
};

export function readRecord(root: string): TripwireRecord | null {
  const path = join(root, TRIPWIRES_JSON);
  if (!existsSync(path) || lstatSync(path).isSymbolicLink()) return null;
  const parsed = parseJson(readFileSync(path, "utf8"));
  if (!parsed.ok || !isRecord(parsed.value)) return null;
  const v = parsed.value;
  const list = (x: unknown) => (Array.isArray(x) ? x.filter(isRecord) : []);
  const str = (x: unknown) => (typeof x === "string" ? x : "");
  return {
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
  };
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
  if (
    existsSync(join(root, base, MIDDLEWARE_FILE)) ||
    existsSync(join(root, base, "middleware.js"))
  )
    throw new TripwireRefused(
      `This app already has ${base}${MIDDLEWARE_FILE}. Add one line to it by hand: event.waitUntil(tripwire(request)) (see himaya/tripwire.ts), so Himaya never rewrites your middleware.`,
    );
  if (readRecord(root))
    throw new TripwireRefused("Tripwires are already set (himaya tripwire list).");
  const { files } = walkProject(root);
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
export function withLure(layoutText: string, importPath: string): string | null {
  if (!/<body[^>]*>/.test(layoutText) || layoutText.includes("HimayaLure")) return null;
  const body = layoutText.replace(/<body([^>]*)>/, (m) => `${m}\n        <HimayaLure />`);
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
  const record: TripwireRecord = {
    format: 1,
    decoys: plan.decoys,
    lures: [{ id: "TW-LURE", name: plan.lureName, valueHash: sha256(lureValue) }],
    files: Object.fromEntries(
      Object.entries(contents)
        .filter(([p]) => p !== plan.layout)
        .map(([p, t]) => [p, sha256(t)]),
    ),
  };
  contents[TRIPWIRES_JSON] = JSON.stringify(record, null, 2) + "\n";
  for (const [p, t] of Object.entries(contents)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), t);
  }
  return { files: Object.keys(contents), lureValue, record };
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
  const routes = appRoutes(files);
  const own = new Set([...Object.keys(r.files), TRIPWIRES_JSON]);
  for (const d of r.decoys) {
    if (matchesRoute(d.path, routes))
      out.push(`The app now serves the decoy path ${d.path}, so real users could trip it.`);
    for (const f of files) {
      if (own.has(f.path) || /(^|\/)(node_modules|\.next)\//.test(f.path)) continue;
      const text = read(f.path);
      if (text?.includes(d.path)) {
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
  }
  return out;
}

// ---------- test ----------

export type TestCase = { name: string; passed: boolean; detail?: string };

type Posted = { url: string; body: Record<string, unknown> };

/** Loads Himaya's tripwire code for this config as a fresh module (never the project's file). */
type Send = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

async function loadTripwire(
  config: TripwireConfig,
  n: number,
  send: Send,
): Promise<(r: Request) => Promise<void>> {
  // A unique marker per load: modules are cached by URL, and each case needs a fresh one.
  const js = ts.transpileModule(
    tripwireSource(config) + `\n// run ${n} ${randomBytes(8).toString("hex")}\n`,
    {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    },
  ).outputText;
  const mod: unknown = await import(
    `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`
  );
  if (!isRecord(mod) || typeof mod.tripwire !== "function")
    throw new TripwireRefused("Himaya's tripwire code didn't load.");
  const run = mod.tripwire as (r: Request, s: Send) => Promise<void>;
  return (r) => run(r, send);
}

/**
 * Checks the tripwires in a sandbox of mocked requests: each trap alerts exactly once, normal
 * pages, real API routes and a real key trip nothing, alerts are rate-limited, the webhook comes
 * only from the environment, and a slow webhook never delays the response.
 */
export async function testTripwires(root: string): Promise<TestCase[]> {
  const r = readRecord(root);
  if (!r) throw new TripwireRefused("No tripwires are set (himaya tripwire add).");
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
    check(`${suffix} matches Himaya's template`, p !== undefined && r.files[p] === sha256(text));
  }

  const { files } = walkProject(root);
  const routes = appRoutes(files);
  for (const d of config.decoys)
    check(
      `decoy ${d.path} isn't a real route, so the app answers it with its own 404`,
      !matchesRoute(d.path, routes),
    );

  const lure = randomBytes(24).toString("base64url");
  const realKey = randomBytes(30).toString("base64url");
  const hook = "https://hooks.example.invalid/himaya-test";
  const saved = {
    lure: process.env[config.lure.name],
    hook: process.env.HIMAYA_ALERT_WEBHOOK,
    warn: console.warn,
  };
  let posted: Posted[] = [];
  let delayMs = 0;
  // Alerts are handed to this recorder instead of the network: nothing leaves the machine.
  const send: Send = async (input, init) => {
    await new Promise((res) => setTimeout(res, delayMs));
    const body: unknown = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
    posted.push({
      url: input instanceof Request ? input.url : String(input),
      body: isRecord(body) ? body : {},
    });
    return new Response("ok");
  };
  process.env[config.lure.name] = lure;
  process.env.HIMAYA_ALERT_WEBHOOK = hook;
  console.warn = () => undefined;
  const base = "https://app.example.invalid";
  const req = (path: string, init: RequestInit = {}) => new Request(base + path, init);
  try {
    let n = 0;
    const once = async (name: string, request: Request, expectId: string | null) => {
      const tripwire = await loadTripwire(config, n++, send);
      posted = [];
      await tripwire(request);
      const ok =
        expectId === null
          ? posted.length === 0
          : posted.length === 1 && posted[0]?.body.tripwire === expectId;
      check(name, ok, ok ? undefined : `${posted.length} alerts`);
      return posted[0];
    };
    for (const d of config.decoys) {
      const hit = await once(
        `decoy ${d.path} alerts exactly once`,
        req(d.path, { headers: { "x-forwarded-for": "203.0.113.77" } }),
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
          "userAgent" in fields,
      );
    }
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
      "a request with a real key trips nothing",
      req("/api/orders", { headers: { authorization: `Bearer ${realKey}` } }),
      null,
    );
    const steer = await once(
      "a webhook named in the request is never used",
      req(`${config.decoys[0]?.path ?? "/"}?webhook=https://other.example.invalid`, {
        headers: { "x-himaya-webhook": "https://other.example.invalid" },
      }),
      config.decoys[0]?.id ?? null,
    );
    check("alerts go only to HIMAYA_ALERT_WEBHOOK", steer?.url === hook);

    // At most 5 alerts a minute.
    const tripwire = await loadTripwire(config, n++, send);
    posted = [];
    const first = config.decoys[0]?.path ?? "/";
    for (let i = 0; i < 8; i++) await tripwire(req(first));
    check("at most 5 alerts a minute", posted.length === 5, `${posted.length} alerts`);

    // The middleware hands the alert to event.waitUntil and returns at once; a slow webhook
    // must not hold up the check itself beyond the post.
    delayMs = 300;
    const slow = await loadTripwire(config, n++, send);
    const started = performance.now();
    const pending = slow(req(first));
    const handedOff = performance.now() - started;
    await pending;
    check(
      "the trap answers without waiting for the alert",
      handedOff < 50,
      `${Math.round(handedOff)} ms`,
    );

    // Without a webhook, nothing is sent anywhere.
    delayMs = 0;
    delete process.env.HIMAYA_ALERT_WEBHOOK;
    await once("with no webhook set, nothing is sent", req(first), null);
  } finally {
    if (saved.lure === undefined) delete process.env[config.lure.name];
    else process.env[config.lure.name] = saved.lure;
    if (saved.hook === undefined) delete process.env.HIMAYA_ALERT_WEBHOOK;
    else process.env.HIMAYA_ALERT_WEBHOOK = saved.hook;
    console.warn = saved.warn;
  }
  return cases;
}

export function listTripwires(root: string): string[] {
  const r = readRecord(root);
  if (!r) return ["No tripwires are set. Add them with: himaya tripwire add"];
  return [
    ...r.decoys.map((d) => `${d.id} · decoy path ${d.path}`),
    ...r.lures.map((l) => `${l.id} · lure key ${l.name} (grants nothing; only its hash is stored)`),
    `Alerts go to HIMAYA_ALERT_WEBHOOK in your app's environment.`,
  ];
}
