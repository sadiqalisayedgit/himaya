/**
 * Stand-ins for the libraries an app's handlers import (ARCHITECTURE: Proving fixes, ACCESS, INJ,
 * PAY and AI checks), written as plain JavaScript modules into the harness folder. No real database,
 * payment provider or AI provider is ever called: every client records what it was asked to do in
 * the case's log, and answers from the case's seeded data or scripted replies. Network modules
 * refuse outright, and `fetch` only records the address (CLAUDE.md product rule 2).
 *
 * Every module reads the case's state through `state.mjs`, set by the runner before each case; the
 * app's own code may not import it (the runner's hook refuses).
 */

/** Shared helpers every stand-in imports. */
const STATE = String.raw`
let current = null;
export const H = () => current;
export function setState(s) { current = s; }
export function log(entry) { H().log.push(entry); }
export function missing(pkg, name) {
  const f = function () { throw new Error("Himaya has no stand-in for " + pkg + "." + name); };
  return new Proxy(f, { get: (t, p) => (p === "then" ? undefined : missing(pkg, name + "." + String(p))) });
}
export function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
`;

const NEXT_SERVER = String.raw`
import { H } from "../state.mjs";
function cookieJar(headers) {
  const raw = headers.get("cookie") || "";
  const list = raw.split(";").map((p) => p.trim()).filter(Boolean).map((p) => {
    const i = p.indexOf("=");
    return { name: decodeURIComponent(p.slice(0, i)), value: decodeURIComponent(p.slice(i + 1)) };
  });
  return {
    get: (n) => list.find((c) => c.name === n),
    getAll: () => list.slice(),
    has: (n) => list.some((c) => c.name === n),
    set: () => undefined,
    delete: () => undefined,
  };
}
export class NextRequest extends Request {
  constructor(input, init) {
    super(input, init);
    this.nextUrl = new URL(typeof input === "string" ? input : input.url);
    this.nextUrl.clone = () => new URL(this.nextUrl.href);
    this.cookies = cookieJar(this.headers);
  }
}
export class NextResponse extends Response {
  constructor(body, init) {
    super(body, init);
    this.cookies = { set: () => undefined, get: () => undefined, getAll: () => [], delete: () => undefined };
  }
  static json(body, init) {
    const headers = new Headers((init && init.headers) || {});
    headers.set("content-type", "application/json");
    return new NextResponse(JSON.stringify(body), { ...(init || {}), headers });
  }
  static redirect(url, init) {
    const status = typeof init === "number" ? init : (init && init.status) || 307;
    const r = new NextResponse(null, { status, headers: { location: String(url) } });
    return r;
  }
  static next(init) {
    const r = new NextResponse(null, { status: 200, headers: { "x-middleware-next": "1" } });
    return r;
  }
  static rewrite(url) {
    return new NextResponse(null, { status: 200, headers: { "x-middleware-rewrite": String(url) } });
  }
}
export function userAgent() { return { isBot: false, ua: "" }; }
export const after = (fn) => { try { fn(); } catch {} };
export const __cookieJar = cookieJar;
`;

const NEXT_HEADERS = String.raw`
import { H } from "../state.mjs";
import { __cookieJar } from "./next__server.mjs";
export function cookies() {
  const req = H().request;
  return __cookieJar(new Headers((req && req.headers) || {}));
}
export function headers() {
  const req = H().request;
  return new Headers((req && req.headers) || {});
}
export function draftMode() { return { isEnabled: false }; }
`;

const NEXT_NAVIGATION = String.raw`
export function redirect(url) { const e = new Error("NEXT_REDIRECT"); e.digest = "NEXT_REDIRECT;replace;" + url + ";307"; e.himayaRedirect = String(url); throw e; }
export const permanentRedirect = redirect;
export function notFound() { const e = new Error("NEXT_NOT_FOUND"); e.digest = "NEXT_NOT_FOUND"; e.himayaNotFound = true; throw e; }
export function useRouter() { return { push() {}, replace() {}, refresh() {}, back() {}, prefetch() {} }; }
export function usePathname() { return "/"; }
export function useSearchParams() { return new URLSearchParams(); }
export function useParams() { return {}; }
`;

const REACT = String.raw`
export function createElement(type, props, ...children) {
  const p = { ...(props || {}) };
  if (children.length) p.children = children.length === 1 ? children[0] : children;
  return { type, props: p };
}
export const Fragment = "Fragment";
export const Suspense = "Suspense";
export function useState(v) { return [typeof v === "function" ? v() : v, () => undefined]; }
export function useEffect() {}
export function useLayoutEffect() {}
export function useMemo(f) { return f(); }
export function useCallback(f) { return f; }
export function useRef(v) { return { current: v }; }
export function useContext() { return undefined; }
export function createContext(v) { return { Provider: "Provider", Consumer: "Consumer", _v: v }; }
export function useTransition() { return [false, (f) => f()]; }
export function cache(f) { return f; }
export function use(v) { return v; }
export default { createElement, Fragment, useState, useEffect, useMemo, useCallback, useRef, useContext, createContext, cache };
`;

const JSX_RUNTIME = String.raw`
export function jsx(type, props) { return { type, props: props || {} }; }
export const jsxs = jsx;
export const jsxDEV = jsx;
export const Fragment = "Fragment";
`;

/**
 * The Supabase stand-in: an in-memory store seeded by the case, a query builder that applies the
 * filters PostgREST would (eq, in, ilike, or-strings…), and auth answered from the case's sessions.
 * Every query is logged with the client it came from ("admin" with the service-role key).
 */
const SUPABASE = String.raw`
import { H, log, clone } from "../state.mjs";

function like(pattern, value, ci) {
  const re = new RegExp("^" + String(pattern).replace(/[.+?^$(){}|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".") + "$", ci ? "i" : "");
  return re.test(String(value));
}
function cmp(op, a, b) {
  if (op === "eq") return a !== undefined && a !== null && String(a) === String(b);
  if (op === "neq") return String(a) !== String(b);
  if (op === "gt") return Number(a) > Number(b);
  if (op === "gte") return Number(a) >= Number(b);
  if (op === "lt") return Number(a) < Number(b);
  if (op === "lte") return Number(a) <= Number(b);
  if (op === "like") return like(b, a, false);
  if (op === "ilike") return like(b, a, true);
  if (op === "is") return b === null || b === "null" ? a === null || a === undefined : String(a) === String(b);
  if (op === "in") return (Array.isArray(b) ? b : []).map(String).includes(String(a));
  if (op === "cs" || op === "contains") return JSON.stringify(a).includes(JSON.stringify(b).slice(1, -1));
  return false;
}
/** Splits on commas that aren't inside parentheses or double quotes. */
function topSplit(s) {
  const out = []; let depth = 0; let quote = false; let cur = "";
  for (const ch of s) {
    if (ch === '"') quote = !quote;
    if (!quote && ch === "(") depth++;
    if (!quote && ch === ")") depth--;
    if (!quote && depth === 0 && ch === ",") { out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}
/** A PostgREST logic string ("a.eq.1,b.ilike.%x%", "and(...)") as a row test; null when it can't be read. */
function logic(s, mode) {
  const parts = topSplit(s).map((p) => p.trim()).filter(Boolean);
  const tests = [];
  for (const p of parts) {
    const nested = /^(and|or)\((.*)\)$/s.exec(p);
    if (nested) { const t = logic(nested[2], nested[1]); if (!t) return null; tests.push(t); continue; }
    const m = /^([A-Za-z_][\w]*)\.(not\.)?(eq|neq|gt|gte|lt|lte|like|ilike|is|in)\.(.*)$/s.exec(p);
    if (!m) return null;
    let v = m[4];
    if (/^".*"$/s.test(v)) v = v.slice(1, -1);
    if (m[3] === "in") v = v.replace(/^\(|\)$/g, "").split(",");
    const col = m[1]; const op = m[3]; const neg = !!m[2];
    tests.push((row) => (neg ? !cmp(op, row[col], v) : cmp(op, row[col], v)));
  }
  return (row) => (mode === "and" ? tests.every((t) => t(row)) : tests.some((t) => t(row)));
}

function project(row, cols) {
  if (!cols || cols.trim() === "*" || cols.includes("(")) return clone(row);
  const out = {};
  for (const c of cols.split(",").map((x) => x.trim()).filter(Boolean)) {
    const name = c.split(":").pop().trim();
    out[name] = row[name];
  }
  return out;
}

let seq = 0;
class Query {
  constructor(client, table) {
    this.client = client; this.table = table; this.op = "select"; this.cols = "*"; this.filters = []; this.ors = [];
    this.values = undefined; this.wantRows = false; this.singleRow = false; this.maybeRow = false; this.limitN = null; this.count = null;
  }
  select(cols, opts) { if (this.op === "select") this.cols = cols || "*"; else { this.wantRows = true; this.retCols = cols || "*"; } if (opts && opts.count) this.count = opts.count; return this; }
  insert(v) { this.op = "insert"; this.values = v; return this; }
  upsert(v, o) { this.op = "upsert"; this.values = v; this.upsertOn = o && o.onConflict; return this; }
  update(v) { this.op = "update"; this.values = v; return this; }
  delete() { this.op = "delete"; return this; }
  eq(c, v) { this.filters.push(["eq", c, v]); return this; }
  neq(c, v) { this.filters.push(["neq", c, v]); return this; }
  gt(c, v) { this.filters.push(["gt", c, v]); return this; }
  gte(c, v) { this.filters.push(["gte", c, v]); return this; }
  lt(c, v) { this.filters.push(["lt", c, v]); return this; }
  lte(c, v) { this.filters.push(["lte", c, v]); return this; }
  like(c, v) { this.filters.push(["like", c, v]); return this; }
  ilike(c, v) { this.filters.push(["ilike", c, v]); return this; }
  is(c, v) { this.filters.push(["is", c, v]); return this; }
  in(c, v) { this.filters.push(["in", c, v]); return this; }
  contains(c, v) { this.filters.push(["cs", c, v]); return this; }
  match(o) { for (const [k, v] of Object.entries(o || {})) this.filters.push(["eq", k, v]); return this; }
  filter(c, op, v) { this.filters.push([op, c, v]); return this; }
  not(c, op, v) { this.filters.push(["not:" + op, c, v]); return this; }
  or(s) { this.ors.push(String(s)); return this; }
  textSearch(c, q) { this.filters.push(["ilike", c, "%" + q + "%"]); return this; }
  order() { return this; }
  limit(n) { this.limitN = n; return this; }
  range(a, b) { this.limitN = b - a + 1; return this; }
  abortSignal() { return this; }
  returns() { return this; }
  throwOnError() { return this; }
  single() { this.singleRow = true; return this; }
  maybeSingle() { this.maybeRow = true; return this; }
  csv() { return this; }
  then(res, rej) { return this.run().then(res, rej); }
  matches(row) {
    for (const [op, c, v] of this.filters) {
      if (op.startsWith("not:")) { if (cmp(op.slice(4), row[c], v)) return false; continue; }
      if (!cmp(op, row[c], v)) return false;
    }
    return true;
  }
  async run() {
    const st = H();
    const rows = (st.db[this.table] = st.db[this.table] || []);
    const entry = { kind: "db", op: this.op, table: this.table, client: this.client.kind, user: this.client.userId(), filters: this.filters.map(([o, c, v]) => o + ":" + c + "=" + (Array.isArray(v) ? v.join("|") : String(v))), or: this.ors.slice() };
    if (st.failDb) { entry.error = true; log(entry); return { data: null, error: { message: st.failDb, code: "XX000", details: "himaya forced failure" }, count: null, status: 500 }; }
    const orTests = [];
    for (const s of this.ors) {
      const t = logic(s, "or");
      if (!t) { entry.error = true; log(entry); return { data: null, error: { message: "failed to parse logic tree ((" + s + "))", code: "PGRST100" }, count: null, status: 400 }; }
      orTests.push(t);
    }
    const hit = rows.filter((r) => this.matches(r) && orTests.every((t) => t(r)));
    let data = null;
    if (this.op === "select") data = hit.map((r) => project(r, this.cols));
    if (this.op === "insert" || this.op === "upsert") {
      const list = (Array.isArray(this.values) ? this.values : [this.values]).map((v) => ({ ...clone(v || {}) }));
      for (const v of list) {
        for (const cols of (st.unique[this.table] || [])) {
          const dupe = rows.find((r) => cols.every((c) => r[c] !== undefined && String(r[c]) === String(v[c])));
          if (dupe && this.op === "insert") { entry.values = list; entry.error = true; log(entry); return { data: null, error: { message: "duplicate key value violates unique constraint", code: "23505" }, count: null, status: 409 }; }
          if (dupe) { Object.assign(dupe, v); continue; }
        }
        if (v.id === undefined) v.id = "row-" + (++seq);
        rows.push(v);
      }
      entry.values = list;
      data = list.map((r) => project(r, this.retCols));
    }
    if (this.op === "update") {
      for (const r of hit) Object.assign(r, clone(this.values));
      entry.values = clone(this.values);
      data = hit.map((r) => project(r, this.retCols));
    }
    if (this.op === "delete") {
      for (const r of hit) rows.splice(rows.indexOf(r), 1);
      data = hit.map((r) => project(r, this.retCols));
    }
    entry.rows = hit.length;
    log(entry);
    if (this.limitN !== null && Array.isArray(data)) data = data.slice(0, this.limitN);
    if (this.singleRow || this.maybeRow) {
      if (!data || data.length === 0) return this.maybeRow ? { data: null, error: null, status: 200 } : { data: null, error: { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" }, status: 406 };
      if (data.length > 1 && this.singleRow) return { data: null, error: { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" }, status: 406 };
      return { data: data[0], error: null, status: 200 };
    }
    if (this.op !== "select" && !this.wantRows) data = null;
    return { data, error: null, count: this.count ? hit.length : null, status: 200 };
  }
}

/** The signed-in user for a token, or null (expired, forged and malformed tokens get null). */
function userFor(token) {
  if (!token) return null;
  const u = H().sessions[token];
  return u ? clone(u) : null;
}
function tokenFromCookies(list) {
  for (const c of list || []) {
    if (c.name === "himaya-session" || /^sb-.*-auth-token(\.\d+)?$/.test(c.name)) return c.value;
  }
  return null;
}
function tokenFromRequest() {
  const req = H().request;
  const h = new Headers((req && req.headers) || {});
  const auth = h.get("authorization");
  if (auth && /^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, "");
  const raw = h.get("cookie") || "";
  const list = raw.split(";").map((p) => p.trim()).filter(Boolean).map((p) => ({ name: p.slice(0, p.indexOf("=")), value: p.slice(p.indexOf("=") + 1) }));
  return tokenFromCookies(list);
}

function makeClient(kind, token) {
  const client = {
    kind,
    userId: () => { const u = userFor(token()); return u ? u.id : null; },
    from: (t) => new Query(client, t),
    schema: () => client,
    rpc: async (name, args) => {
      log({ kind: "rpc", name, args: clone(args || {}), client: kind, user: client.userId() });
      const fn = H().rpc[name];
      return fn ? { data: fn, error: null } : { data: null, error: null };
    },
    auth: {
      getUser: async (jwt) => { const u = userFor(jwt || token()); return u ? { data: { user: u }, error: null } : { data: { user: null }, error: { message: "Auth session missing!", status: 401 } }; },
      getSession: async () => { const t = token(); const u = userFor(t); return { data: { session: u ? { user: u, access_token: t } : null }, error: null }; },
      getClaims: async () => { const u = userFor(token()); return { data: u ? { claims: { sub: u.id, app_metadata: u.app_metadata || {}, user_metadata: u.user_metadata || {} } } : null, error: u ? null : { message: "no session" } }; },
      exchangeCodeForSession: async () => ({ data: {}, error: null }),
      signOut: async () => ({ error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      admin: { getUserById: async (id) => ({ data: { user: Object.values(H().sessions).find((u) => u.id === id) || null }, error: null }) },
    },
    storage: {
      from: (bucket) => ({
        upload: async (path) => { log({ kind: "storage", op: "upload", bucket, path }); return { data: { path }, error: null }; },
        createSignedUrl: async (path) => ({ data: { signedUrl: "https://storage.invalid/" + bucket + "/" + path + "?token=t" }, error: null }),
        getPublicUrl: (path) => ({ data: { publicUrl: "https://storage.invalid/" + bucket + "/" + path } }),
        remove: async () => ({ data: [], error: null }),
        download: async () => ({ data: null, error: null }),
      }),
    },
    channel: () => ({ on() { return this; }, subscribe() { return this; }, send: async () => "ok" }),
    removeChannel: async () => "ok",
    realtime: { setAuth() {} },
  };
  return client;
}

function isServiceKey(key) {
  const env = H().env;
  return !!key && (key === env.SUPABASE_SERVICE_ROLE_KEY || key === env.SUPABASE_SECRET_KEY || /service[_-]?role/i.test(String(key)));
}

export function createClient(url, key, opts) {
  const kind = isServiceKey(key) ? "admin" : "user";
  const headerAuth = opts && opts.global && opts.global.headers && (opts.global.headers.Authorization || opts.global.headers.authorization);
  const fixed = headerAuth ? String(headerAuth).replace(/^Bearer\s+/i, "") : null;
  return makeClient(kind, () => (kind === "admin" ? null : fixed || tokenFromRequest()));
}
export function createServerClient(url, key, opts) {
  const c = opts && opts.cookies;
  const read = () => {
    if (c && typeof c.getAll === "function") return tokenFromCookies(c.getAll());
    if (c && typeof c.get === "function") return (c.get("himaya-session") && c.get("himaya-session").value) || c.get("himaya-session") || null;
    return null;
  };
  return makeClient(isServiceKey(key) ? "admin" : "user", () => {
    const t = read();
    return typeof t === "string" ? t : t && t.value ? t.value : tokenFromRequest();
  });
}
export function createBrowserClient(url, key) { return makeClient("user", () => null); }
export default { createClient };
`;

const RAZORPAY = String.raw`
import { createHmac, timingSafeEqual } from "node:crypto";
import { H, log, clone } from "../state.mjs";
let n = 0;
export default class Razorpay {
  constructor(opts) { this.opts = opts || {}; }
  get orders() { return {
    create: async (o) => { log({ kind: "pay", op: "razorpay.orders.create", args: clone(o) }); return { id: "order_himaya_" + (++n), entity: "order", amount: o && o.amount, currency: o && o.currency, status: "created" }; },
    fetch: async (id) => (H().payments.orders || {})[id] || { id, amount: 0, currency: "INR", status: "created" },
  }; }
  get payments() { return {
    fetch: async (id) => (H().payments.payments || {})[id] || { id, amount: 0, currency: "INR", status: "captured" },
    refund: async (id, o) => { log({ kind: "pay", op: "razorpay.payments.refund", args: { id, ...(clone(o) || {}) } }); return { id: "rfnd_himaya", payment_id: id }; },
    capture: async (id, amount) => { log({ kind: "pay", op: "razorpay.payments.capture", args: { id, amount } }); return { id }; },
  }; }
  get refunds() { return { create: async (o) => { log({ kind: "pay", op: "razorpay.refunds.create", args: clone(o) }); return { id: "rfnd_himaya" }; } }; }
  static validateWebhookSignature(body, signature, secret) {
    const want = createHmac("sha256", String(secret)).update(String(body)).digest("hex");
    const a = Buffer.from(want); const b = Buffer.from(String(signature || ""));
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
export function validateWebhookSignature(body, signature, secret) { return Razorpay.validateWebhookSignature(body, signature, secret); }
`;

const STRIPE = String.raw`
import { createHmac, timingSafeEqual } from "node:crypto";
import { H, log, clone } from "../state.mjs";
function verify(payload, header, secret) {
  const text = typeof payload === "string" ? payload : Buffer.from(payload).toString("utf8");
  const parts = Object.fromEntries(String(header || "").split(",").map((p) => p.split("=")).filter((x) => x.length === 2));
  const sig = createHmac("sha256", String(secret)).update(parts.t + "." + text).digest("hex");
  const a = Buffer.from(sig); const b = Buffer.from(String(parts.v1 || ""));
  if (!parts.t || a.length !== b.length || !timingSafeEqual(a, b)) { const e = new Error("No signatures found matching the expected signature for payload."); e.type = "StripeSignatureVerificationError"; throw e; }
  return JSON.parse(text);
}
export default class Stripe {
  constructor(key) { this.key = key; }
  getApiField() { return "2024-06-20"; }
  get webhooks() { return { constructEvent: verify, constructEventAsync: async (p, h, s) => verify(p, h, s) }; }
  get checkout() { return { sessions: { create: async (o) => { log({ kind: "pay", op: "stripe.checkout.sessions.create", args: clone(o) }); return { id: "cs_himaya", url: "https://checkout.invalid/cs_himaya" }; }, retrieve: async (id) => (H().payments.sessions || {})[id] || { id } } }; }
  get paymentIntents() { return { create: async (o) => { log({ kind: "pay", op: "stripe.paymentIntents.create", args: clone(o) }); return { id: "pi_himaya", client_secret: "pi_himaya_secret" }; }, retrieve: async (id) => ({ id }) }; }
  get refunds() { return { create: async (o) => { log({ kind: "pay", op: "stripe.refunds.create", args: clone(o) }); return { id: "re_himaya" }; } }; }
}
Stripe.Stripe = Stripe;
Stripe.createSubtleCryptoProvider = () => ({});
Stripe.createFetchHttpClient = () => ({});
export { Stripe };
`;

const OPENAI = String.raw`
import { H, log, clone } from "../state.mjs";
function next(args) {
  log({ kind: "ai", args: clone(args) });
  const st = H();
  const reply = st.ai.shift() || { content: "OK" };
  return reply;
}
export default class OpenAI {
  constructor(opts) { this.opts = opts || {}; }
  get chat() { return { completions: { create: async (args) => {
    const r = next(args);
    const message = { role: "assistant", content: r.content === undefined ? null : r.content };
    if (r.tool_calls) message.tool_calls = r.tool_calls.map((t, i) => ({ id: "call_" + i, type: "function", function: { name: t.name, arguments: JSON.stringify(t.arguments || {}) } }));
    return { id: "chatcmpl-himaya", choices: [{ index: 0, message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } };
  } } }; }
  get responses() { return { create: async (args) => { const r = next(args); return { output_text: r.content || "", output: [] }; } }; }
}
export { OpenAI };
`;

/** A small zod: enough of the API for handlers to validate input the way they wrote it. */
const ZOD = String.raw`
class Fail extends Error {}
const ok = (data) => ({ success: true, data });
const bad = (msg) => ({ success: false, error: { message: msg, issues: [{ message: msg }], flatten: () => ({ fieldErrors: {} }), format: () => ({}) } });
class T {
  constructor(check) { this.check = check; this.mods = []; }
  _run(v) { if (v === undefined && this.isOptional) return undefined; if (v === null && this.isNullable) return null; if (v === undefined && "dflt" in this) return this.dflt; let out = this.check(v); for (const m of this.mods) out = m(out); return out; }
  safeParse(v) { try { return ok(this._run(v)); } catch (e) { return bad(e.message); } }
  async safeParseAsync(v) { return this.safeParse(v); }
  parse(v) { const r = this.safeParse(v); if (!r.success) { const e = new Error(r.error.message); e.issues = r.error.issues; throw e; } return r.data; }
  async parseAsync(v) { return this.parse(v); }
  _m(f) { const t = Object.create(Object.getPrototypeOf(this)); Object.assign(t, this); t.mods = [...this.mods, f]; return t; }
  optional() { const t = this._m((x) => x); t.isOptional = true; return t; }
  nullable() { const t = this._m((x) => x); t.isNullable = true; return t; }
  nullish() { const t = this.optional(); t.isNullable = true; return t; }
  default(d) { const t = this._m((x) => x); t.dflt = d; return t; }
  refine(f, m) { return this._m((x) => { if (!f(x)) throw new Fail(typeof m === "string" ? m : (m && m.message) || "Invalid"); return x; }); }
  superRefine() { return this; }
  transform(f) { return this._m(f); }
  describe() { return this; }
  min(n, m) { return this._m((x) => { if ((typeof x === "number" ? x : x.length) < n) throw new Fail(m || "Too small"); return x; }); }
  max(n, m) { return this._m((x) => { if ((typeof x === "number" ? x : x.length) > n) throw new Fail(m || "Too big"); return x; }); }
  length(n) { return this._m((x) => { if (x.length !== n) throw new Fail("Wrong length"); return x; }); }
  email() { return this._m((x) => { if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)) throw new Fail("Invalid email"); return x; }); }
  url() { return this._m((x) => { try { new URL(x); } catch { throw new Fail("Invalid url"); } return x; }); }
  uuid() { return this._m((x) => { if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x)) throw new Fail("Invalid uuid"); return x; }); }
  regex(re) { return this._m((x) => { if (!re.test(x)) throw new Fail("Invalid"); return x; }); }
  trim() { return this._m((x) => x.trim()); }
  toLowerCase() { return this._m((x) => x.toLowerCase()); }
  int() { return this._m((x) => { if (!Number.isInteger(x)) throw new Fail("Expected integer"); return x; }); }
  positive() { return this._m((x) => { if (!(x > 0)) throw new Fail("Must be positive"); return x; }); }
  nonnegative() { return this._m((x) => { if (!(x >= 0)) throw new Fail("Must not be negative"); return x; }); }
  nonempty() { return this.min(1); }
  finite() { return this._m((x) => { if (!Number.isFinite(x)) throw new Fail("Not finite"); return x; }); }
  array() { return z.array(this); }
  or(o) { return z.union([this, o]); }
}
const prim = (type) => new T((v) => { if (typeof v !== type || (type === "number" && Number.isNaN(v))) throw new Fail("Expected " + type); return v; });
export const z = {
  string: () => prim("string"),
  number: () => prim("number"),
  boolean: () => prim("boolean"),
  bigint: () => prim("bigint"),
  any: () => new T((v) => v),
  unknown: () => new T((v) => v),
  literal: (l) => new T((v) => { if (v !== l) throw new Fail("Invalid literal"); return v; }),
  enum: (vals) => new T((v) => { if (!vals.includes(v)) throw new Fail("Invalid enum value"); return v; }),
  nativeEnum: (e) => new T((v) => { if (!Object.values(e).includes(v)) throw new Fail("Invalid enum value"); return v; }),
  array: (inner) => new T((v) => { if (!Array.isArray(v)) throw new Fail("Expected array"); return v.map((x) => inner._run(x)); }),
  object: (shape) => { const t = new T((v) => { if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Fail("Expected object"); const out = {}; for (const [k, s] of Object.entries(shape)) { const r = s._run(v[k]); if (r !== undefined) out[k] = r; } if (t.isStrict) for (const k of Object.keys(v)) if (!(k in shape)) throw new Fail("Unrecognized key " + k); return out; }); t.shape = shape; t.strict = () => { t.isStrict = true; return t; }; t.passthrough = () => t; t.extend = (more) => z.object({ ...shape, ...more }); t.pick = () => t; t.omit = () => t; t.partial = () => t; return t; },
  record: (a, b) => new T((v) => { if (typeof v !== "object" || v === null) throw new Fail("Expected object"); return v; }),
  union: (opts) => new T((v) => { for (const o of opts) { const r = o.safeParse(v); if (r.success) return r.data; } throw new Fail("Invalid input"); }),
  discriminatedUnion: (k, opts) => z.union(opts),
  tuple: (items) => new T((v) => { if (!Array.isArray(v)) throw new Fail("Expected array"); return items.map((s, i) => s._run(v[i])); }),
  null: () => new T((v) => { if (v !== null) throw new Fail("Expected null"); return v; }),
  undefined: () => new T((v) => { if (v !== undefined) throw new Fail("Expected undefined"); return v; }),
  date: () => new T((v) => { if (!(v instanceof Date)) throw new Fail("Expected date"); return v; }),
  coerce: { number: () => new T((v) => { const n = Number(v); if (Number.isNaN(n)) throw new Fail("Expected number"); return n; }), string: () => new T((v) => String(v)), boolean: () => new T((v) => Boolean(v)), date: () => new T((v) => new Date(v)) },
  instanceof: (c) => new T((v) => { if (!(v instanceof c)) throw new Fail("Invalid"); return v; }),
};
export const ZodError = Error;
export default z;
`;

const CHILD_PROCESS = String.raw`
import { log } from "../state.mjs";
function record(cmd, args) { log({ kind: "shell", cmd: [cmd, ...(Array.isArray(args) ? args : [])].join(" ") }); }
export function exec(cmd, o, cb) { record(cmd); const done = typeof o === "function" ? o : cb; if (done) done(null, "", ""); return { on() {}, kill() {} }; }
export function execSync(cmd) { record(cmd); return ""; }
export function execFile(cmd, args, o, cb) { record(cmd, args); const done = [o, cb].find((x) => typeof x === "function"); if (done) done(null, "", ""); return { on() {}, kill() {} }; }
export function execFileSync(cmd, args) { record(cmd, args); return ""; }
export function spawn(cmd, args) { record(cmd, args); return { on() { return this; }, stdout: { on() {} }, stderr: { on() {} }, kill() {} }; }
export function spawnSync(cmd, args) { record(cmd, args); return { status: 0, stdout: "", stderr: "" }; }
export default { exec, execSync, execFile, execFileSync, spawn, spawnSync };
`;

const NETWORK = String.raw`
const refuse = () => { throw new Error("Network modules are switched off in Himaya proofs"); };
const handler = { get: (t, p) => (p === "then" ? undefined : refuse) };
const m = new Proxy({}, handler);
export default m;
`;

const NOTHING = "export {};\nexport default {};\n";

export type MockModule = { source: string; exports: readonly string[] };

const ex = (...names: string[]) => names;

/** Package → stand-in module. Bare names an app imports that aren't listed get a generic stand-in. */
export const MOCKS: Record<string, MockModule> = {
  "next/server": {
    source: NEXT_SERVER,
    exports: ex("NextRequest", "NextResponse", "userAgent", "after", "__cookieJar"),
  },
  "next/headers": { source: NEXT_HEADERS, exports: ex("cookies", "headers", "draftMode") },
  "next/navigation": {
    source: NEXT_NAVIGATION,
    exports: ex(
      "redirect",
      "permanentRedirect",
      "notFound",
      "useRouter",
      "usePathname",
      "useSearchParams",
      "useParams",
    ),
  },
  "server-only": { source: NOTHING, exports: ex("default") },
  "client-only": { source: NOTHING, exports: ex("default") },
  react: {
    source: REACT,
    exports: ex(
      "createElement",
      "Fragment",
      "Suspense",
      "useState",
      "useEffect",
      "useLayoutEffect",
      "useMemo",
      "useCallback",
      "useRef",
      "useContext",
      "createContext",
      "useTransition",
      "cache",
      "use",
      "default",
    ),
  },
  "react/jsx-runtime": { source: JSX_RUNTIME, exports: ex("jsx", "jsxs", "jsxDEV", "Fragment") },
  "react/jsx-dev-runtime": {
    source: JSX_RUNTIME,
    exports: ex("jsx", "jsxs", "jsxDEV", "Fragment"),
  },
  "@supabase/supabase-js": {
    source: SUPABASE,
    exports: ex("createClient", "createServerClient", "createBrowserClient", "default"),
  },
  "@supabase/ssr": {
    source: SUPABASE,
    exports: ex("createClient", "createServerClient", "createBrowserClient", "default"),
  },
  razorpay: { source: RAZORPAY, exports: ex("default", "validateWebhookSignature") },
  stripe: { source: STRIPE, exports: ex("default", "Stripe") },
  openai: { source: OPENAI, exports: ex("default", "OpenAI") },
  zod: { source: ZOD, exports: ex("z", "ZodError", "default") },
  child_process: {
    source: CHILD_PROCESS,
    exports: ex("exec", "execSync", "execFile", "execFileSync", "spawn", "spawnSync", "default"),
  },
};

/** Node modules a proof may never use: network and processes are stand-ins or refusals. */
export const BLOCKED_BUILTINS = new Set([
  "net",
  "tls",
  "http",
  "https",
  "http2",
  "dgram",
  "dns",
  "worker_threads",
  "cluster",
  "inspector",
  "vm",
]);

export const STATE_SOURCE = STATE;
export const NETWORK_SOURCE = NETWORK;
