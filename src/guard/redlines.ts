/**
 * Guard's red lines (docs/ARCHITECTURE.md: Himaya Guard). Each compares the file before and after
 * the proposed edit and blocks only what the edit adds, so an old problem never blocks unrelated
 * work (scan reports those). Text only: no PGlite, no ts-morph, no network.
 */
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { splitSql } from "../engine/sql-split.js";
import { secretKind, stripPublicPrefix } from "../engine/secrets-names.js";
import { findSecrets } from "../engine/secret-formats.js";
import { knownBad, lookalikeOf } from "../engine/package-names.js";
import type { Profile } from "../engine/profile.js";
import { parsePromises } from "../promises/schema.js";
import { GUARD_COPY } from "../copy/guard.js";

export type RuleId = "DATA-01" | "DATA-02" | "SEC-01" | "SEC-03" | "PROMISE" | "PROOF" | "DEPS-04";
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
const unquote = (n: string) => (n.split(".").pop() ?? n).replace(/^"|"$/g, "").toLowerCase();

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

const RLS_OFF = new RegExp(
  String.raw`^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${qualified}\s+disable\s+row\s+level\s+security`,
  "i",
);
const POLICY = new RegExp(
  String.raw`^create\s+policy\s+${ident}\s+on\s+${qualified}([\s\S]*)$`,
  "i",
);
const TRUE_EXPR = /\b(using|with\s+check)\s*\(\s*\(?\s*true\s*\)?\s*\)/i;
const COLUMN_GRANT = new RegExp(
  String.raw`^grant\s+([\s\S]+?)\s+on\s+(?:table\s+)?${qualified}\s+to\s+([\s\S]+)$`,
  "i",
);

/** Tables the owner said matter: sensitive_tables plus every table a database promise names. */
function guardedTables(profile: Profile): { sensitive: Set<string>; readableByAll: Set<string> } {
  const sensitive = new Set(profile.sensitiveTables.map((t) => t.toLowerCase()));
  const readableByAll = new Set(profile.publicTables.map((t) => t.toLowerCase()));
  for (const p of parsePromises(profile.promises).promises) {
    if (p.kind === "public-read-admin-write") readableByAll.add(p.table.toLowerCase());
    if ("table" in p) sensitive.add(p.table.toLowerCase());
  }
  return { sensitive, readableByAll };
}

export function sqlBlocks(added: readonly string[], profile: Profile): Block[] {
  const out: Block[] = [];
  const { sensitive, readableByAll } = guardedTables(profile);
  const promised = parsePromises(profile.promises).promises.flatMap((p) =>
    p.kind === "role-only-column" ? [{ id: p.id, table: p.table, column: p.column }] : [],
  );
  for (const s of added) {
    const off = RLS_OFF.exec(s);
    if (off?.[1]) {
      out.push({ rule: "DATA-01", message: GUARD_COPY.rlsOff(unquote(off[1])) });
      continue;
    }
    const pol = POLICY.exec(s);
    if (pol?.[1] && pol[2] !== undefined) {
      const table = unquote(pol[1]);
      const rest = pol[2];
      if (/\bas\s+restrictive\b/i.test(rest) || !TRUE_EXPR.test(rest) || !sensitive.has(table))
        continue;
      const command =
        /\bfor\s+(all|select|insert|update|delete)\b/i.exec(rest)?.[1]?.toLowerCase() ?? "all";
      if (command === "select" && readableByAll.has(table)) continue;
      const roles =
        /\bto\s+([\w\s,"]+?)(?:\s+using|\s+with|$)/i.exec(rest)?.[1]?.toLowerCase() ?? "";
      out.push({
        rule: "DATA-02",
        message: GUARD_COPY.openPolicy(
          table,
          command === "select" ? "read" : "change",
          roles || "public",
        ),
      });
      continue;
    }
    const grant = COLUMN_GRANT.exec(s);
    if (grant?.[1] && grant[2] && grant[3] && /\b(anon|authenticated|public)\b/i.test(grant[3])) {
      const table = unquote(grant[2]);
      for (const p of promised) {
        if (p.table.toLowerCase() !== table) continue;
        const privs = grant[1].toLowerCase();
        const cols = /(?:update|insert|all(?:\s+privileges)?)\s*\(([^)]*)\)/.exec(privs)?.[1];
        if (cols?.split(",").some((c) => unquote(c.trim()) === p.column.toLowerCase()))
          out.push({
            rule: "PROMISE",
            message: GUARD_COPY.promisedColumn(`${p.table}.${p.column}`, p.id),
          });
      }
    }
  }
  return out;
}

// ---------- secrets ----------

const PUBLIC_NAME = /\b(?:NEXT_PUBLIC_|VITE_|EXPO_PUBLIC_)[A-Z0-9_]+\b/g;

function publicSecretNames(text: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const [name] of text.matchAll(PUBLIC_NAME))
    if (secretKind(name) && stripPublicPrefix(name).prefix) m.set(name, (m.get(name) ?? 0) + 1);
  return m;
}

export function newPublicSecrets(before: string | null, after: string): string[] {
  const old = publicSecretNames(before ?? "");
  return [...publicSecretNames(after)].filter(([n, c]) => c > (old.get(n) ?? 0)).map(([n]) => n);
}

const SERVICE_ROLE_TEXT = /SERVICE_ROLE|sb_secret_|SUPABASE_SECRET/i;
const looksServiceRole = (t: string) =>
  SERVICE_ROLE_TEXT.test(t) ||
  findSecrets(t).some((h) => /service-role|Supabase secret/.test(h.label));
const USE_CLIENT = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["']use client["']/;
const SERVER_ONLY = /^\s*import\s+["']server-only["']/m;

/** Relative imports of a module, resolved to files under the root. */
function relativeImports(root: string, file: string, text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(
    /(?:from\s+|import\s*\(\s*|import\s+)["'](\.{1,2}\/[^"']+|@\/[^"']+)["']/g,
  )) {
    const spec = m[1] ?? "";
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

/** Whether `text` (a browser file) brings in an admin database client, directly or by importing one. */
function adminClientIn(root: string, file: string, text: string): boolean {
  if (!USE_CLIENT.test(text)) return false;
  if (/createClient|createServerClient/.test(text) && looksServiceRole(text)) return true;
  return relativeImports(root, file, text).some((abs) => {
    const t = readIfFile(abs);
    return (
      t !== null &&
      !SERVER_ONLY.test(t) &&
      /createClient|createServerClient/.test(t) &&
      looksServiceRole(t)
    );
  });
}

// ---------- packages ----------

const PKG_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

function depNames(text: string | null): Set<string> {
  if (!text) return new Set();
  try {
    const j: unknown = JSON.parse(text);
    if (typeof j !== "object" || j === null) return new Set();
    const names = new Set<string>();
    for (const f of PKG_FIELDS) {
      const v = (j as Record<string, unknown>)[f];
      if (typeof v === "object" && v !== null)
        for (const k of Object.keys(v)) names.add(k.toLowerCase());
    }
    return names;
  } catch {
    return new Set();
  }
}

/**
 * A new package Guard won't let in: on the known-bad list, or a lookalike of a popular one. Unlike
 * DEPS-04's scan of existing dependencies, the real package being present is no excuse here:
 * adding a near-twin next to it is exactly how slopsquatting works.
 */
export function packageBlock(name: string): Block | null {
  if (knownBad(name)) return { rule: "DEPS-04", message: GUARD_COPY.knownBadPackage(name) };
  const real = lookalikeOf(name);
  return real ? { rule: "DEPS-04", message: GUARD_COPY.lookalikePackage(name, real) } : null;
}

// ---------- proof files ----------

export function isProofFile(path: string): boolean {
  const p = path.replace(/\\/g, "/").replace(/^\.\//, "");
  return p.startsWith("tests/himaya/") || p === ".himaya/proofs.json";
}

// ---------- file changes ----------

export function fileBlocks(c: FileChange, profile: Profile): Block[] {
  if (isProofFile(c.path)) return [{ rule: "PROOF", message: GUARD_COPY.proofFile(c.path) }];
  const out: Block[] = [];
  if (/\.sql$/i.test(c.path)) out.push(...sqlBlocks(addedStatements(c.before, c.after), profile));
  for (const name of newPublicSecrets(c.before, c.after))
    out.push({ rule: "SEC-01", message: GUARD_COPY.publicSecret(name) });
  if (
    /\.(tsx?|jsx?|mjs)$/.test(c.path) &&
    adminClientIn(c.root, c.path, c.after) &&
    !(c.before !== null && adminClientIn(c.root, c.path, c.before))
  )
    out.push({ rule: "SEC-03", message: GUARD_COPY.adminClientInBrowser(c.path) });
  if (/(^|\/)package\.json$/.test(c.path)) {
    const before = depNames(c.before);
    const after = depNames(c.after);
    for (const n of after) {
      if (before.has(n)) continue;
      const b = packageBlock(n);
      if (b) out.push(b);
    }
  }
  return out;
}

export function relPath(root: string, abs: string): string | null {
  const r = relative(root, resolve(root, abs));
  return r.startsWith("..") || resolve(r) === r ? null : r.split(sep).join("/");
}
