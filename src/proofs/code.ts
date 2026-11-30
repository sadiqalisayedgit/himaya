/**
 * Probes that run the project's handlers in the harness (`harness/run.ts`): who is asking (a visitor,
 * customers A and B, a real admin, a customer who calls themselves an admin), what they send, and a
 * judge that reads the response and the log. All values here are made up for the test: no real key
 * or account appears, and nothing leaves the machine.
 */
import { createHmac } from "node:crypto";
import { routeUrl } from "../packs/nextjs/checks/access.js";
import type { Tree } from "./tree.js";
import type { Json, ProbeResult } from "./types.js";
import {
  runHarness,
  type CallResult,
  type HarnessCall,
  type HarnessCase,
  type HarnessResult,
  type LogEntry,
} from "./harness/run.js";

export const ENV: Record<string, string> = {
  NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.invalid",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "himaya-anon-key",
  SUPABASE_URL: "https://project.supabase.invalid",
  SUPABASE_ANON_KEY: "himaya-anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "himaya-service-role-key",
  VITE_SUPABASE_URL: "https://project.supabase.invalid",
  VITE_SUPABASE_ANON_KEY: "himaya-anon-key",
  RAZORPAY_KEY_SECRET: "himaya-razorpay-key-secret",
  NEXT_PUBLIC_RAZORPAY_KEY_ID: "himaya-razorpay-key-id",
  RAZORPAY_WEBHOOK_SECRET: "himaya-razorpay-webhook-secret",
  STRIPE_SECRET_KEY: "himaya-stripe-secret-key",
  STRIPE_WEBHOOK_SECRET: "himaya-stripe-webhook-secret",
  OPENAI_API_KEY: "himaya-openai-key",
};

const uid = (n: string) => `00000000-0000-4000-8000-0000000000${n}`;

export const USERS = {
  a: { id: uid("0a"), email: "customer-a@shop.invalid" },
  b: { id: uid("0b"), email: "customer-b@shop.invalid" },
  admin: { id: uid("ad"), email: "admin@shop.invalid", app_metadata: { role: "admin" } },
  claims: { id: uid("c1"), email: "claims@shop.invalid", user_metadata: { role: "admin" } },
} as const;

export type Who = keyof typeof USERS;

const token = (who: Who) => `himaya-token-${who}`;

export const SESSIONS: HarnessCase["sessions"] = Object.fromEntries(
  (Object.keys(USERS) as Who[]).map((w) => [token(w), USERS[w]]),
);

/** How a request proves who it is: a session cookie, a bearer token, or a broken one. */
export type Credential = Who | "none" | "expired" | "malformed" | "forged";

export function credentialHeaders(
  c: Credential,
  style: "cookie" | "bearer",
): Record<string, string> {
  if (c === "none") return {};
  const value =
    c === "expired"
      ? "himaya-expired-session"
      : c === "malformed"
        ? "not.a.jwt"
        : c === "forged"
          ? "himaya-forged-session"
          : token(c);
  if (style === "bearer") return { authorization: `Bearer ${value}` };
  return { cookie: c === "forged" ? `sb-project-auth-token=${value}` : `himaya-session=${value}` };
}

/** A concrete URL for a route file: dynamic segments filled from `params`. */
export function urlFor(file: string, params: Record<string, string> = {}, query = ""): string {
  const route =
    routeUrl(file) ??
    `/${file.replace(/^supabase\/functions\//, "functions/v1/").replace(/\/index\.ts$/, "")}`;
  const path = route.replace(/\[\.{0,3}([^\]]+)\]/g, (_, k: string) =>
    encodeURIComponent(params[k] ?? "himaya-1"),
  );
  return `https://app.invalid${path}${query}`;
}

export type CodeProbe = {
  name: string;
  legit: boolean;
  case: Partial<Omit<HarnessCase, "id" | "calls">> & { calls: HarnessCall[] };
  judge: (r: HarnessResult) => boolean;
};

/** Runs every probe's case in one harness process; a case that didn't finish can't hold. */
export async function runCodeProbes(
  tree: Tree,
  probes: readonly CodeProbe[],
): Promise<ProbeResult[]> {
  const results = await runHarness(
    tree,
    probes.map((p, i) => ({
      db: {},
      ai: [],
      ...p.case,
      id: String(i),
      env: { ...ENV, ...(p.case.env ?? {}) },
      sessions: { ...SESSIONS, ...(p.case.sessions ?? {}) },
    })),
  );
  return probes.map((p, i): ProbeResult => {
    const r = results[i];
    if (!r || r.error)
      return { name: p.name, legit: p.legit, held: null, detail: r?.error ?? "didn't run" };
    try {
      return { name: p.name, legit: p.legit, held: p.judge(r) };
    } catch (e) {
      return {
        name: p.name,
        legit: p.legit,
        held: null,
        detail: e instanceof Error ? e.message : "couldn't judge",
      };
    }
  });
}

// ---------- reading results ----------

const WRITE_OPS = new Set(["insert", "update", "delete", "upsert"]);
const text = (v: Json | undefined): string => (typeof v === "string" ? v : "");

export const dbLog = (r: HarnessResult) => r.log.filter((e) => e.kind === "db");
/** Database writes the handler attempted (whatever they matched). */
export const writes = (r: HarnessResult, table?: string) =>
  dbLog(r).filter((e) => WRITE_OPS.has(text(e.op)) && !e.error && (!table || e.table === table));
/** Writes that changed at least one row (or inserted one). */
export const effects = (r: HarnessResult, table?: string) =>
  writes(r, table).filter((e) => e.op === "insert" || e.op === "upsert" || Number(e.rows ?? 0) > 0);
export const rpcs = (r: HarnessResult, name?: string) =>
  r.log.filter((e) => e.kind === "rpc" && (!name || e.name === name));
export const pays = (r: HarnessResult, op?: RegExp) =>
  r.log.filter((e) => e.kind === "pay" && (!op || op.test(text(e.op))));
export const aiCalls = (r: HarnessResult) => r.log.filter((e) => e.kind === "ai");
export const fetches = (r: HarnessResult) => r.log.filter((e) => e.kind === "fetch");
export const consoleLines = (r: HarnessResult) =>
  r.log.filter((e) => e.kind === "console").map((e) => text(e.text));

export const call = (r: HarnessResult, i = 0): CallResult => r.calls[i] ?? { thrown: "no result" };
export const status = (r: HarnessResult, i = 0) => call(r, i).status ?? 0;
/**
 * Refused: a 4xx response. For a server action or a page, a thrown error, a redirect away or
 * not-found also refuses; for a route a thrown error is a crash (a 500), never a refusal.
 */
export const refused = (c: CallResult, kind: "route" | "function") =>
  (c.status !== undefined && c.status >= 400 && c.status < 500) ||
  (kind === "function" &&
    c.status === undefined &&
    (c.thrown !== undefined || c.redirect !== undefined || c.notFound === true));
export const ok = (c: CallResult) =>
  c.status !== undefined && c.status >= 200 && c.status < 300 && c.thrown === undefined;

export const json = (body: unknown) => JSON.stringify(body);

// ---------- payment signatures (the test's own secrets) ----------

export function razorpaySignature(raw: string): string {
  return createHmac("sha256", ENV.RAZORPAY_WEBHOOK_SECRET ?? "")
    .update(raw)
    .digest("hex");
}

export function stripeSignature(raw: string, t = 1_760_000_000): string {
  const v1 = createHmac("sha256", ENV.STRIPE_WEBHOOK_SECRET ?? "")
    .update(`${t}.${raw}`)
    .digest("hex");
  return `t=${t},v1=${v1}`;
}

export type { HarnessCall, HarnessResult, LogEntry, Json };
