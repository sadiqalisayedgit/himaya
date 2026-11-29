/**
 * Guard's red lines (docs/ARCHITECTURE.md: Himaya Guard). Each compares the file before and after
 * the proposed edit and blocks only what the edit adds, so an old problem never blocks unrelated
 * work (scan reports those). Text only: no PGlite, no ts-morph, no network. A wrong block costs
 * more than a miss here, so every rule is narrow (CLAUDE.md product rule 13).
 */
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { findInvisible, INSTRUCTION_FILE, normalBidi } from "../engine/invisible.js";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { splitSql } from "../engine/sql-split.js";
import { secretKind, stripPublicPrefix } from "../engine/secrets-names.js";
import { findSecrets } from "../engine/secret-formats.js";
import { knownBad, lookalikeOf } from "../engine/package-names.js";
import { parseProfile, type Profile } from "../engine/profile.js";
import { isRecord, parseJson } from "../engine/configs.js";
import { parsePromises } from "../promises/schema.js";
import { GUARD_COPY } from "../copy/guard.js";
import type { RuleId } from "./rules.js";

export type Block = { rule: RuleId; message: string };

/** A file change: its path from the project root, and its text before (null if new) and after. */
export type FileChange = { root: string; path: string; before: string | null; after: string };

const MAX_READ = 2_000_000;

export function readIfFile(abs: string): string | null {
  try {
    const st = lstatSync(abs);
    if (!st.isFile() || st.size > MAX_READ) return null;
    return readFileSync(abs, "utf8");
  } catch {
    return null;
  }
}

// ---------- SQL ----------

const ident = String.raw`(?:"[^"]+"|[A-Za-z_][\w$]*)`;
const qualified = String.raw`((?:${ident}\.)?${ident})`;
const bare = (n: string) => n.replace(/^"|"$/g, "").toLowerCase();
/** `schema.table` → { schema, table }; unqualified names are in `public`. */
function nameOf(q: string): { schema: string; table: string } {
  const parts = q.match(/"[^"]+"|[^.]+/g) ?? [q];
  const table = bare(parts[parts.length - 1] ?? q);
  return { schema: parts.length > 1 ? bare(parts[0] ?? "public") : "public", table };
}

function statements(sql: string): string[] {
  return splitSql(sql).map((s) =>
    s.text
      .replace(/--[^\n]*/g, " ")
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

/** Statements in `after` that weren't in `before` (by normalised text, counting repeats). */
function addedStatements(before: string | null, after: string): string[] {
  const old = new Map<string, number>();
  for (const s of before ? statements(before) : [])
    old.set(s.toLowerCase(), (old.get(s.toLowerCase()) ?? 0) + 1);
  const out: string[] = [];
  for (const s of statements(after)) {
    const k = s.toLowerCase();
    const n = old.get(k) ?? 0;
    if (n > 0) old.set(k, n - 1);
    else out.push(s);
  }
  return out;
}

const ALTER = new RegExp(
  String.raw`^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${qualified}\s+([\s\S]*)$`,
  "i",
);
const POLICY = new RegExp(
  String.raw`^create\s+policy\s+${ident}\s+on\s+${qualified}([\s\S]*)$`,
  "i",
);
const TRUE_EXPR = /\b(using|with\s+check)\s*\(\s*\(?\s*true\s*\)?\s*\)/i;
const GRANT = new RegExp(
  String.raw`^grant\s+([\s\S]+?)\s+on\s+(?:table\s+)?${qualified}\s+to\s+([\s\S]+)$`,
  "i",
);
/** Roles an app's users can act as. Policies only for others (service_role…) are server-side. */
const USER_ROLES = /\b(anon|authenticated|public)\b/i;

/** Tables the owner said matter, and those meant to be read or written by everyone. */
function tableLists(profile: Profile) {
  const lower = (xs: readonly string[]) => new Set(xs.map((t) => t.toLowerCase()));
  const sensitive = lower(profile.sensitiveTables);
  const readableByAll = lower([...profile.publicTables, ...profile.sharedTables]);
  const writableByAll = lower(profile.publicWriteTables);
  for (const p of parsePromises(profile.promises).promises) {
    if (p.kind === "public-read-admin-write") readableByAll.add(p.table.toLowerCase());
    if ("table" in p) sensitive.add(p.table.toLowerCase());
  }
  return { sensitive, readableByAll, writableByAll };
}

/**
 * Red lines in SQL: switching row security off on an app table (unless the same SQL switches it
 * back on), an always-true policy for users on a table the owner said matters, and a column grant
 * that lets users change a promised column.
 */
export function sqlBlocks(added: readonly string[], profile: Profile, all = added): Block[] {
  const out: Block[] = [];
  const { sensitive, readableByAll, writableByAll } = tableLists(profile);
  const promised = parsePromises(profile.promises).promises.flatMap((p) =>
    p.kind === "role-only-column" ? [{ id: p.id, table: p.table, column: p.column }] : [],
  );
  // Row security's final state per table in the whole file.
  const finalRls = new Map<string, boolean>();
  for (const s of all) {
    const a = ALTER.exec(s);
    if (!a?.[1] || a[2] === undefined) continue;
    const { schema, table } = nameOf(a[1]);
    if (/\bdisable\s+row\s+level\s+security\b/i.test(a[2]))
      finalRls.set(`${schema}.${table}`, false);
    if (/\benable\s+row\s+level\s+security\b/i.test(a[2])) finalRls.set(`${schema}.${table}`, true);
  }
  for (const s of added) {
    const a = ALTER.exec(s);
    if (a?.[1] && a[2] !== undefined && /\bdisable\s+row\s+level\s+security\b/i.test(a[2])) {
      const { schema, table } = nameOf(a[1]);
      if (schema === "public" && finalRls.get(`${schema}.${table}`) === false)
        out.push({ rule: "DATA-01", message: GUARD_COPY.rlsOff(table) });
      continue;
    }
    const pol = POLICY.exec(s);
    if (pol?.[1] && pol[2] !== undefined) {
      const { schema, table } = nameOf(pol[1]);
      const rest = pol[2];
      if (schema !== "public" || /\bas\s+restrictive\b/i.test(rest) || !TRUE_EXPR.test(rest))
        continue;
      if (!sensitive.has(table)) continue;
      const roles =
        /\bto\s+([\w\s,"]+?)(?:\s+using\b|\s+with\b|$)/i.exec(rest)?.[1]?.toLowerCase() ?? "public";
      if (!USER_ROLES.test(roles)) continue;
      const command =
        /\bfor\s+(all|select|insert|update|delete)\b/i.exec(rest)?.[1]?.toLowerCase() ?? "all";
      if (command === "select" && readableByAll.has(table)) continue;
      if (command === "insert" && writableByAll.has(table)) continue;
      const anyone = /\b(anon|public)\b/.test(roles);
      out.push({
        rule: "DATA-02",
        message: GUARD_COPY.openPolicy(table, command === "select" ? "read" : "change", anyone),
      });
      continue;
    }
    const grant = GRANT.exec(s);
    if (grant?.[1] && grant[2] && grant[3] && USER_ROLES.test(grant[3])) {
      const { table } = nameOf(grant[2]);
      const granted = [
        ...grant[1].matchAll(/(update|insert|all(?:\s+privileges)?)\s*\(([^)]*)\)/gi),
      ]
        .flatMap((m) => (m[2] ?? "").split(","))
        .map((c) => bare(c.trim()));
      for (const p of promised)
        if (p.table.toLowerCase() === table && granted.includes(p.column.toLowerCase()))
          out.push({
            rule: "PROMISE",
            message: GUARD_COPY.promisedColumn(`${p.table}.${p.column}`, p.id),
          });
    }
  }
  return out;
}

/** SQL red lines for a .sql file edit. */
function sqlFileBlocks(before: string | null, after: string, profile: Profile): Block[] {
  return sqlBlocks(addedStatements(before, after), profile, statements(after));
}

// ---------- secrets ----------

const PUBLIC_NAME = /\b(?:NEXT_PUBLIC_|VITE_|EXPO_PUBLIC_)[A-Z0-9_]+\b/g;
/** Files where a public-prefixed name reaches the browser: code and env files, not docs. */
const CODE_OR_ENV = /(\.(tsx?|jsx?|mjs|cjs|vue|svelte|astro)$|(^|\/)\.env(\.[\w.-]+)?$)/;

export function publicSecretNames(text: string, lures: ReadonlySet<string>): Map<string, number> {
  const m = new Map<string, number>();
  for (const [name] of text.matchAll(PUBLIC_NAME))
    if (!lures.has(name) && secretKind(name) && stripPublicPrefix(name).prefix)
      m.set(name, (m.get(name) ?? 0) + 1);
  return m;
}

export function newPublicSecrets(
  before: string | null,
  after: string,
  lures: ReadonlySet<string>,
): string[] {
  const old = publicSecretNames(before ?? "", lures);
  return [...publicSecretNames(after, lures)]
    .filter(([n, c]) => c > (old.get(n) ?? 0))
    .map(([n]) => n);
}

/** Tripwire lure names registered in .himaya/tripwires.json: decoys that grant nothing. */
export function lureNames(root: string): Set<string> {
  const text = readIfFile(join(root, ".himaya/tripwires.json"));
  const parsed = text ? parseJson(text) : null;
  if (!parsed?.ok || !isRecord(parsed.value) || !Array.isArray(parsed.value.lures))
    return new Set();
  return new Set(
    parsed.value.lures
      .filter(isRecord)
      .flatMap((l) => (typeof l.name === "string" ? [l.name] : [])),
  );
}

const SERVICE_ROLE_TEXT = /SERVICE_ROLE|sb_secret_|SUPABASE_SECRET/i;
const looksServiceRole = (t: string) =>
  SERVICE_ROLE_TEXT.test(t) ||
  findSecrets(t).some((h) => /service-role|Supabase secret/.test(h.label));
const DIRECTIVE = (d: string) =>
  new RegExp(String.raw`^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["']use ${d}["']`);
const USE_CLIENT = DIRECTIVE("client");
const USE_SERVER = DIRECTIVE("server");
const SERVER_ONLY = /^\s*import\s+["']server-only["']/m;

/** Relative value imports of a module (not `import type`), resolved to files under the root. */
function relativeImports(root: string, file: string, text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(
    /(?:^|\n)\s*import\s+(?!type\b)(?:[^"';]*?\s+from\s+)?["'](\.{1,2}\/[^"']+|@\/[^"']+)["']|import\s*\(\s*["'](\.{1,2}\/[^"']+|@\/[^"']+)["']/g,
  )) {
    const spec = m[1] ?? m[2] ?? "";
    const base = spec.startsWith("@/")
      ? join(root, spec.slice(2))
      : resolve(dirname(join(root, file)), spec);
    for (const cand of [
      base,
      ...[".ts", ".tsx", ".js", ".jsx", ".mjs"].map((e) => base + e),
      ...["index.ts", "index.tsx", "index.js"].map((i) => join(base, i)),
    ]) {
      if (!cand.startsWith(root + sep)) continue;
      if (existsSync(cand) && extname(cand)) {
        out.push(cand);
        break;
      }
    }
  }
  return out;
}

/**
 * Whether `text` (a browser file) brings in an admin database client, directly or through a module
 * it imports. Server actions (`"use server"`) and `server-only` modules stay on the server.
 */
function adminClientIn(root: string, file: string, text: string): boolean {
  if (!USE_CLIENT.test(text)) return false;
  if (/createClient|createServerClient/.test(text) && looksServiceRole(text)) return true;
  return relativeImports(root, file, text).some((abs) => {
    const t = readIfFile(abs);
    return (
      t !== null &&
      !SERVER_ONLY.test(t) &&
      !USE_SERVER.test(t) &&
      /createClient|createServerClient/.test(t) &&
      looksServiceRole(t)
    );
  });
}

// ---------- packages ----------

const PKG_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

function depNames(text: string | null): Set<string> {
  if (!text) return new Set();
  const parsed = parseJson(text);
  if (!parsed.ok || !isRecord(parsed.value)) return new Set();
  const names = new Set<string>();
  for (const f of PKG_FIELDS) {
    const v = parsed.value[f];
    if (isRecord(v)) for (const k of Object.keys(v)) names.add(k.toLowerCase());
  }
  return names;
}

/**
 * A new package Guard won't let in: on the known-bad list, or a lookalike of a popular one, unless
 * the owner listed it in `allowed_packages` with a reason (DEPS-04's "Not a finding when"). Unlike
 * DEPS-04's scan, the real package being present is no excuse: a near-twin added next to it is
 * how slopsquatting works.
 */
export function packageBlock(name: string, profile: Profile): Block | null {
  if (profile.allowedPackages.some((p) => p.name.toLowerCase() === name.toLowerCase())) return null;
  if (knownBad(name)) return { rule: "DEPS-04", message: GUARD_COPY.knownBadPackage(name) };
  const real = lookalikeOf(name);
  return real ? { rule: "DEPS-04", message: GUARD_COPY.lookalikePackage(name, real) } : null;
}

// ---------- Himaya's own files ----------

/** Engine-owned proof files. Case-insensitive: macOS and Windows disks are. */
export function isProofFile(path: string): boolean {
  const p = path
    .replace(/\\/g, "/")
    .replace(/^(\.\/)+/, "")
    .toLowerCase();
  return p.startsWith("tests/himaya/") || p === ".himaya/proofs.json";
}

/** New `guard_ignore` entries in himaya.md: only the owner switches a red line off. */
function newGuardIgnores(before: string | null, after: string): string[] {
  const old = new Set(
    before === null ? [] : parseProfile(before).guardIgnore.map((g) => g.rule.toUpperCase()),
  );
  return parseProfile(after)
    .guardIgnore.map((g) => g.rule.toUpperCase())
    .filter((r) => !old.has(r));
}

// ---------- PAY-02: payment webhooks ----------

const SERVER_FILE =
  /(^|\/)(app\/(.*\/)?route|pages\/api\/.*|supabase\/functions\/[^/]+\/index)\.(tsx?|jsx?|mjs)$/;
const PAYMENT_EVENT =
  /["'`](payment\.(captured|authorized)|order\.paid|checkout\.session\.completed|payment_intent\.succeeded|invoice\.paid|charge\.(succeeded|refunded)|refund\.(processed|created))["'`]/;
/** A signature check: the provider SDK, an HMAC compared in constant time, or a helper named for it. */
const SIGNATURE_CHECK =
  /constructEvent(Async)?\s*\(|validateWebhookSignature\s*\(|\bwebhooks?\.verify\s*\(|\bWebhook\([^)]*\)\.verify\s*\(|createHmac\s*\([\s\S]*(timingSafeEqual|safeCompare)|\bverify\w*(Signature|Webhook)\w*\s*\(/i;

/** A server route that acts on payment-provider events with no signature check anywhere in it. */
export function unsignedPaymentWebhook(path: string, text: string): boolean {
  if (!SERVER_FILE.test(path)) return false;
  const payments =
    PAYMENT_EVENT.test(text) || (/webhook/i.test(path) && /\b(stripe|razorpay)\b/i.test(text));
  return payments && !SIGNATURE_CHECK.test(text);
}

// ---------- file changes ----------

/** Disallowed invisible characters in an instruction file's text (AGENT-05 rule 1), by code point and count. */
function hiddenIn(text: string): Map<number, number> {
  const hits = findInvisible(text);
  const fine = normalBidi(text, hits);
  const out = new Map<number, number>();
  for (const h of hits) if (!fine.has(h)) out.set(h.codePoint, (out.get(h.codePoint) ?? 0) + 1);
  return out;
}

/** Whether `after` holds a hidden character `before` didn't, or more of one. */
function addsHidden(before: string | null, after: string): boolean {
  const was = before === null ? new Map<number, number>() : hiddenIn(before);
  return [...hiddenIn(after)].some(([cp, n]) => n > (was.get(cp) ?? 0));
}

export function fileBlocks(c: FileChange, profile: Profile): Block[] {
  if (isProofFile(c.path)) return [{ rule: "PROOF", message: GUARD_COPY.proofFile(c.path) }];
  const out: Block[] = [];
  if (c.path.toLowerCase() === "himaya.md")
    for (const rule of newGuardIgnores(c.before, c.after))
      out.push({ rule: "GUARD", message: GUARD_COPY.guardIgnoreAdded(rule) });
  if (/\.sql$/i.test(c.path)) out.push(...sqlFileBlocks(c.before, c.after, profile));
  if (CODE_OR_ENV.test(c.path))
    for (const name of newPublicSecrets(c.before, c.after, lureNames(c.root)))
      out.push({ rule: "SEC-01", message: GUARD_COPY.publicSecret(name) });
  if (
    /\.(tsx?|jsx?|mjs)$/.test(c.path) &&
    adminClientIn(c.root, c.path, c.after) &&
    !(c.before !== null && adminClientIn(c.root, c.path, c.before))
  )
    out.push({ rule: "SEC-03", message: GUARD_COPY.adminClientInBrowser(c.path) });
  // Only when this edit makes the webhook unsigned: an old one is the scan's to report.
  if (
    unsignedPaymentWebhook(c.path, c.after) &&
    !(c.before !== null && unsignedPaymentWebhook(c.path, c.before))
  )
    out.push({ rule: "PAY-02", message: GUARD_COPY.unsignedWebhook(c.path) });
  // Only characters this edit adds: ones already there are the scan's to report.
  if (INSTRUCTION_FILE.test(c.path) && addsHidden(c.before, c.after))
    out.push({ rule: "AGENT-05", message: GUARD_COPY.hiddenCharacters(c.path) });
  if (/(^|\/)package\.json$/.test(c.path)) {
    const before = depNames(c.before);
    for (const n of depNames(c.after)) {
      if (before.has(n)) continue;
      const b = packageBlock(n, profile);
      if (b) out.push(b);
    }
  }
  return out;
}

export function relPath(root: string, abs: string): string | null {
  const r = relative(root, resolve(root, abs));
  return r.startsWith("..") || resolve(r) === r ? null : r.split(sep).join("/");
}
