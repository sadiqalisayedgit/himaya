/**
 * The promise format, v1 (docs/PROMISES.md), validated strictly. The engine reads only `kind` and
 * its parameters. The owner's sentence (`says`) is checked to be text and then dropped here, so no
 * later code can read it: changing it can never change a result.
 */
import { isRecord } from "../engine/configs.js";

export const PROMISE_FORMAT = "himaya-promises/1";

/** A column that may be reached through a foreign key: `patient_id -> patients.user_id`. */
export type ColumnPath = { column: string; via?: { table: string; column: string } };
/**
 * `table(first, second)`, positional; what each column means depends on the kind (PROMISES.md):
 * shares: (row, user) · followers: (follower, followed) · entitlement: (subscriber, creator) ·
 * blocks: (blocker, blocked) · contact: (sender, recipient) · members: (user, team).
 */
export type TableRef = { table: string; userColumn: string; otherColumn: string };

export type PromiseSpec =
  | { id: string; kind: "own-rows"; table: string; owner: ColumnPath }
  | { id: string; kind: "parties-only"; table: string; parties: ColumnPath[] }
  | {
      id: string;
      kind: "shared-with";
      table: string;
      owner: ColumnPath;
      shares: TableRef;
      revoked?: string;
    }
  | { id: string; kind: "append-only"; table: string }
  | { id: string; kind: "own-files"; bucket: string; folder: "user-id" }
  | {
      id: string;
      kind: "audience";
      table: string;
      owner: string;
      visibility: string;
      values: { public?: string; followers?: string; private?: string; draft?: string };
      followers?: TableRef;
      publishAt?: string;
    }
  | {
      id: string;
      kind: "hidden-columns";
      columns: { table: string; column: string }[];
      visibleTo: string[];
    }
  | {
      id: string;
      kind: "subscribers-only";
      table: string;
      owner: string;
      premium?: string;
      entitlement: TableRef;
      status: { column: string; active: string; expired?: string; cancelled?: string };
      endsAt?: string;
    }
  | {
      id: string;
      kind: "blocks";
      table: string;
      owner: string;
      blocks: TableRef;
      contact?: TableRef;
    }
  | { id: string; kind: "public-read-admin-write"; table: string }
  | {
      id: string;
      kind: "role-only-column";
      table: string;
      column: string;
      roles: string[];
      serverOnly: boolean;
    }
  | { id: string; kind: "tenant-isolation"; table: string; tenant: string; members: TableRef }
  | { id: string; kind: "admin-only-action"; routes: string[] }
  | { id: string; kind: "server-price"; routes: string[] }
  | { id: string; kind: "no-secrets-in-browser" }
  | { id: string; kind: "ai-asks-first"; actions: string[] }
  | { id: string; kind: "unchecked"; reason: string };

export type PromiseKind = PromiseSpec["kind"];

export const DATABASE_KINDS: ReadonlySet<PromiseKind> = new Set([
  "own-rows",
  "parties-only",
  "shared-with",
  "append-only",
  "own-files",
  "audience",
  "hidden-columns",
  "subscribers-only",
  "blocks",
  "public-read-admin-write",
  "role-only-column",
  "tenant-isolation",
]);
export const CODE_KINDS: ReadonlySet<PromiseKind> = new Set([
  "admin-only-action",
  "server-price",
  "no-secrets-in-browser",
  "ai-asks-first",
]);

export type ParsedPromises = {
  promises: PromiseSpec[];
  errors: string[];
  /** Entries that couldn't be read at all; they still count in the summary line. */
  invalid: { id: string; reason: string }[];
};

const ID = /^[a-z0-9][a-z0-9-]{0,59}$/;
const NAME = /^[a-z_][a-z0-9_]{0,62}$/i;
const ROUTE = /^\/[A-Za-z0-9_\-/[\].:{}]*$/;
const ACTION =
  /^(refund|send-email|send-message|pay|transfer|delete:[a-z_][a-z0-9_]*|update:[a-z_][a-z0-9_]*|insert:[a-z_][a-z0-9_]*)$/;

export const COMMON = ["id", "says", "kind", "format"];
export const PARAMS: Readonly<Record<string, string[] | undefined>> = {
  "own-rows": ["table", "owner"],
  "parties-only": ["table", "parties"],
  "shared-with": ["table", "owner", "shares", "revoked"],
  "append-only": ["table"],
  "own-files": ["bucket", "folder"],
  audience: ["table", "owner", "visibility", "values", "followers", "publish_at"],
  "hidden-columns": ["columns", "visible_to"],
  "subscribers-only": ["table", "owner", "premium", "entitlement", "status", "ends_at"],
  blocks: ["table", "owner", "blocks", "contact"],
  "public-read-admin-write": ["table"],
  "role-only-column": ["column", "roles", "server-only"],
  "admin-only-column": ["column"],
  "tenant-isolation": ["table", "tenant", "members"],
  "admin-only-action": ["routes"],
  "server-price": ["routes"],
  "no-secrets-in-browser": [],
  "ai-asks-first": ["actions"],
};

class Bad extends Error {}

function name(v: unknown, what: string): string {
  if (typeof v !== "string" || !NAME.test(v))
    throw new Bad(`${what} must be a table or column name`);
  return v;
}

/** `col` or `col -> table.col`. */
export function parseColumnPath(v: unknown, what: string): ColumnPath {
  if (typeof v !== "string")
    throw new Bad(`${what} must be a column name or "column -> table.column"`);
  const m = /^\s*([A-Za-z_][\w]*)\s*(?:->\s*([A-Za-z_][\w]*)\.([A-Za-z_][\w]*))?\s*$/.exec(v);
  if (!m?.[1]) throw new Bad(`${what} must be a column name or "column -> table.column"`);
  return m[2] && m[3] ? { column: m[1], via: { table: m[2], column: m[3] } } : { column: m[1] };
}

/** `table(user_column, other_column)`. */
export function parseTableRef(v: unknown, what: string): TableRef {
  if (typeof v !== "string") throw new Bad(`${what} must look like "table(column, column)"`);
  const m = /^\s*([A-Za-z_]\w*)\s*\(\s*([A-Za-z_]\w*)\s*,\s*([A-Za-z_]\w*)\s*\)\s*$/.exec(v);
  if (!m?.[1] || !m[2] || !m[3]) throw new Bad(`${what} must look like "table(column, column)"`);
  return { table: m[1], userColumn: m[2], otherColumn: m[3] };
}

function tableColumn(v: unknown, what: string): { table: string; column: string } {
  if (typeof v !== "string" || !/^[A-Za-z_]\w*\.[A-Za-z_]\w*$/.test(v))
    throw new Bad(`${what} must look like "table.column"`);
  const [table = "", column = ""] = v.split(".");
  return { table, column };
}

function strings(v: unknown, what: string, re: RegExp): string[] {
  if (
    !Array.isArray(v) ||
    v.length === 0 ||
    v.length > 50 ||
    !v.every((x): x is string => typeof x === "string" && re.test(x))
  ) {
    throw new Bad(`${what} must be a list`);
  }
  return v;
}

function parseOne(raw: Record<string, unknown>, id: string): PromiseSpec {
  const kind = raw.kind;
  if (typeof kind !== "string") throw new Bad("kind is missing");
  if (kind === "unchecked") return { id, kind: "unchecked", reason: "kind: unchecked" };
  // Own keys only: "constructor" or "__proto__" must not find an inherited value.
  const allowed = Object.hasOwn(PARAMS, kind) ? PARAMS[kind] : undefined;
  // Kinds Himaya doesn't know are kept, never reported as kept (PROMISES.md: versioning).
  if (!allowed)
    return { id, kind: "unchecked", reason: `Himaya doesn't know the kind "${kind}" yet` };
  for (const k of Object.keys(raw))
    if (!COMMON.includes(k) && !allowed.includes(k)) throw new Bad(`unknown parameter "${k}"`);
  switch (kind) {
    case "own-rows":
      return {
        id,
        kind,
        table: name(raw.table, "table"),
        owner: parseColumnPath(raw.owner, "owner"),
      };
    case "parties-only": {
      if (!Array.isArray(raw.parties) || raw.parties.length < 2 || raw.parties.length > 6)
        throw new Bad("parties must list at least two columns");
      return {
        id,
        kind,
        table: name(raw.table, "table"),
        parties: raw.parties.map((p, i) => parseColumnPath(p, `parties[${i}]`)),
      };
    }
    case "shared-with":
      return {
        id,
        kind,
        table: name(raw.table, "table"),
        owner: parseColumnPath(raw.owner, "owner"),
        shares: parseTableRef(raw.shares, "shares"),
        ...(raw.revoked !== undefined ? { revoked: name(raw.revoked, "revoked") } : {}),
      };
    case "append-only":
    case "public-read-admin-write":
      return { id, kind, table: name(raw.table, "table") };
    case "own-files":
      if (raw.folder !== undefined && raw.folder !== "user-id")
        throw new Bad('folder must be "user-id" (the user\'s ID as the first folder)');
      return { id, kind, bucket: name(raw.bucket, "bucket"), folder: "user-id" };
    case "audience": {
      if (!isRecord(raw.values))
        throw new Bad("values must map public, followers and private to the column's values");
      const values: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw.values)) {
        if (
          !["public", "followers", "private", "draft"].includes(k) ||
          typeof v !== "string" ||
          v.length > 60
        )
          throw new Bad(`values.${k} isn't allowed`);
        values[k] = v;
      }
      return {
        id,
        kind,
        table: name(raw.table, "table"),
        owner: name(raw.owner, "owner"),
        visibility: name(raw.visibility, "visibility"),
        values,
        ...(raw.followers !== undefined
          ? { followers: parseTableRef(raw.followers, "followers") }
          : {}),
        ...(raw.publish_at !== undefined ? { publishAt: name(raw.publish_at, "publish_at") } : {}),
      };
    }
    case "hidden-columns": {
      if (!Array.isArray(raw.columns) || raw.columns.length === 0)
        throw new Bad("columns must list table.column entries");
      return {
        id,
        kind,
        columns: raw.columns.map((c, i) => tableColumn(c, `columns[${i}]`)),
        visibleTo: strings(raw.visible_to, "visible_to", NAME),
      };
    }
    case "subscribers-only": {
      const st = raw.status;
      if (!isRecord(st) || typeof st.active !== "string")
        throw new Bad("status must name the column and its active value");
      for (const [k, v] of Object.entries(st))
        if (
          !["column", "active", "expired", "cancelled"].includes(k) ||
          typeof v !== "string" ||
          v.length > 60
        )
          throw new Bad(`status.${k} isn't allowed`);
      const opt = (k: string) => (typeof st[k] === "string" ? { [k]: st[k] } : {});
      return {
        id,
        kind,
        table: name(raw.table, "table"),
        owner: name(raw.owner, "owner"),
        ...(raw.premium !== undefined ? { premium: name(raw.premium, "premium") } : {}),
        entitlement: parseTableRef(raw.entitlement, "entitlement"),
        status: {
          column: name(st.column, "status.column"),
          active: st.active,
          ...opt("expired"),
          ...opt("cancelled"),
        },
        ...(raw.ends_at !== undefined ? { endsAt: name(raw.ends_at, "ends_at") } : {}),
      };
    }
    case "blocks":
      return {
        id,
        kind,
        table: name(raw.table, "table"),
        owner: name(raw.owner, "owner"),
        blocks: parseTableRef(raw.blocks, "blocks"),
        ...(raw.contact !== undefined ? { contact: parseTableRef(raw.contact, "contact") } : {}),
      };
    case "role-only-column":
    case "admin-only-column": {
      const { table, column } = tableColumn(raw.column, "column");
      const serverOnly = raw["server-only"] === true;
      const roles =
        kind === "admin-only-column"
          ? ["admin"]
          : serverOnly
            ? []
            : strings(raw.roles, "roles", NAME);
      return { id, kind: "role-only-column", table, column, roles, serverOnly };
    }
    case "tenant-isolation":
      return {
        id,
        kind,
        table: name(raw.table, "table"),
        tenant: name(raw.tenant, "tenant"),
        members: parseTableRef(raw.members, "members"),
      };
    case "admin-only-action":
    case "server-price":
      return { id, kind, routes: strings(raw.routes, "routes", ROUTE) };
    case "no-secrets-in-browser":
      return { id, kind };
    case "ai-asks-first":
      return { id, kind, actions: strings(raw.actions, "actions", ACTION) };
    default:
      return { id, kind: "unchecked", reason: `Himaya doesn't know the kind "${kind}" yet` };
  }
}

/** Validates the raw `promises:` list from himaya.md. Bad entries become errors, never guesses. */
export function parsePromises(raw: readonly unknown[]): ParsedPromises {
  const promises: PromiseSpec[] = [];
  const errors: string[] = [];
  const invalid: { id: string; reason: string }[] = [];
  const seen = new Set<string>();
  raw.forEach((entry, i) => {
    if (!isRecord(entry)) {
      errors.push(`Promise ${i + 1} must be a set of keys.`);
      invalid.push({ id: `promise-${i + 1}`, reason: "it must be a set of keys" });
      return;
    }
    const id = entry.id;
    if (typeof id !== "string" || !ID.test(id)) {
      errors.push(`Promise ${i + 1} needs an id (lowercase letters, digits and dashes).`);
      invalid.push({ id: `promise-${i + 1}`, reason: "it needs a valid id" });
      return;
    }
    if (seen.has(id)) {
      errors.push(`Two promises share the id "${id}".`);
      invalid.push({ id: `${id} (second)`, reason: "another promise has the same id" });
      return;
    }
    seen.add(id);
    if (entry.says !== undefined && typeof entry.says !== "string")
      errors.push(`Promise ${id}: "says" must be text.`);
    if (entry.format !== undefined && entry.format !== PROMISE_FORMAT)
      errors.push(`Promise ${id}: format must be ${PROMISE_FORMAT}.`);
    try {
      promises.push(parseOne(entry, id));
    } catch (e) {
      const reason = e instanceof Bad ? e.message : "couldn't be read";
      errors.push(`Promise ${id}: ${reason}.`);
      invalid.push({ id, reason });
    }
  });
  return { promises, errors, invalid };
}
