/**
 * Fixes and proofs for the database checks (docs/CHECKS.md DATA-01 to DATA-07). Every fix is a new
 * migration (never an edit to an old one); every proof runs in PGlite as a visitor, user A, user B
 * and the server. Names say what an attacker could do; a probe holds when that's refused.
 */
import { Node, SyntaxKind } from "ts-morph";
import type { Finding } from "../engine/finding.js";
import { findingId } from "../engine/finding.js";
import type { PolicyInfo, Schema } from "../engine/schema.js";
import { PROTECTED_COLUMNS } from "../packs/supabase/checks/data.js";
import { loginOnly, norm } from "../packs/supabase/sql.js";
import { VISITOR, SERVER, q, signedIn, type Principal, type World } from "../promises/world.js";
import type { ColumnPath } from "../promises/schema.js";
import {
  newMigration,
  ownerGrid,
  ownerPath,
  ownerSql,
  runDbProbes,
  seesThrough,
  serverOnlyGrid,
  type DbProbe,
  type OwnerAction,
} from "../proofs/db.js";
import type { Tree } from "../proofs/tree.js";
import type { FixPatch, FixSpec, Json } from "../proofs/types.js";
import { DATA_FIX } from "../copy/fix-steps.js";

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const words = (s: string) => s.replace(/_/g, " ");

/** Recorded proof parameters are plain JSON; these read them back with fallbacks. */
const arr = (v: Json | undefined): Json[] => (Array.isArray(v) ? v : []);
const obj = (v: Json | undefined): Record<string, Json> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? v : {};
const str = (v: Json | undefined): string => (typeof v === "string" ? v : "");
const strs = (v: Json | undefined): string[] => arr(v).map(str).filter(Boolean);
const pathJson = (p: ColumnPath): Json =>
  p.via
    ? { column: p.column, via: { table: p.via.table, column: p.via.column } }
    : { column: p.column };
function readPath(v: Json | undefined): ColumnPath | null {
  const o = obj(v);
  const column = str(o.column);
  if (!column) return null;
  const via = obj(o.via);
  return str(via.table) && str(via.column)
    ? { column, via: { table: str(via.table), column: str(via.column) } }
    : { column };
}

async function needSchema(tree: Tree): Promise<Schema> {
  const s = await tree.schema();
  if (!s) throw new Error("no schema");
  return s;
}

const tableFindings = (findings: readonly Finding[]) => [
  ...new Set(findings.map((f) => f.subject).filter((s): s is string => !!s)),
];

// ---------- DATA-01 ----------

const data01: FixSpec = {
  checkId: "DATA-01",
  kind: "database",
  steps: DATA_FIX.data01,
  async params(findings, tree) {
    const schema = await needSchema(tree);
    return {
      tables: tableFindings(findings).map((table) => {
        const owner = ownerPath(schema, table);
        return {
          table,
          owner: owner ? pathJson(owner) : null,
          public: tree.ctx.profile.publicTables.includes(table),
        };
      }),
    };
  },
  probes(tree, params) {
    return runDbProbes(tree, async (w) => {
      const out: DbProbe[] = [];
      for (const t of arr(obj(params).tables).map(obj)) {
        const table = str(t.table);
        const owner = readPath(t.owner);
        if (t.public === true) out.push(...(await publicTableGrid(w, table)));
        else if (owner) out.push(...(await ownerGrid(w, table, owner, ["read", "change"])));
        else out.push(...(await serverOnlyGrid(w, table)));
      }
      return out;
    });
  },
  async patch(findings, tree) {
    const schema = await needSchema(tree);
    const profile = tree.ctx.profile;
    const lines = [DATA_FIX.header("DATA-01")];
    for (const table of tableFindings(findings)) {
      const t = `public.${q(table)}`;
      lines.push("", `alter table ${t} enable row level security;`);
      if (profile.publicTables.includes(table)) {
        lines.push(
          `create policy "${table}: anyone can read" on ${t} for select to anon, authenticated using (true);`,
        );
        continue;
      }
      const owner = ownerPath(schema, table);
      if (!owner) {
        lines.push(DATA_FIX.serverOnlyComment(table));
        continue;
      }
      const own = ownerSql(table, owner);
      lines.push(
        `create policy "${table}: owner reads" on ${t} for select to authenticated using (${own});`,
        `create policy "${table}: owner adds" on ${t} for insert to authenticated with check (${own});`,
        `create policy "${table}: owner changes" on ${t} for update to authenticated using (${own}) with check (${own});`,
        `create policy "${table}: owner deletes" on ${t} for delete to authenticated using (${own});`,
      );
    }
    return { edits: [newMigration(tree, "rls", lines)], humanSteps: [] };
  },
};

/** A table meant to be read by everyone: only the server may write it. */
async function publicTableGrid(w: World, table: string): Promise<DbProbe[]> {
  const grid = await serverOnlyGrid(w, table);
  const id = w.pk(table);
  const row = await w.insert(table, {});
  return [
    ...grid.filter((p) => !/could read/.test(p.name)),
    {
      name: `a visitor can still read ${words(table)}`,
      legit: true,
      held: async () => (await w.visible(VISITOR, table, [row[id]])) === 1,
    },
  ];
}

// ---------- DATA-02 ----------

/** The policies DATA-02 flagged, matched by the finding's own ID. */
function flaggedPolicies(schema: Schema, findings: readonly Finding[]): PolicyInfo[] {
  return schema.policies.filter((p) =>
    findings.some(
      (f) => f.id === findingId("DATA-02", f.location.file, `policy:${p.table}:${p.name}`),
    ),
  );
}

const usesUserMetadata = (p: PolicyInfo) =>
  /user_metadata|raw_user_meta_data/.test(`${p.qual ?? ""} ${p.withCheck ?? ""}`);

const ACTIONS: Record<PolicyInfo["cmd"], OwnerAction[]> = {
  SELECT: ["read"],
  INSERT: ["add"],
  UPDATE: ["change"],
  DELETE: ["delete"],
  ALL: ["read", "change", "add", "delete"],
};

const data02: FixSpec = {
  checkId: "DATA-02",
  kind: "database",
  steps: DATA_FIX.data02,
  async params(findings, tree) {
    const schema = await needSchema(tree);
    const byTable = new Map<string, PolicyInfo[]>();
    for (const p of flaggedPolicies(schema, findings))
      byTable.set(p.table, [...(byTable.get(p.table) ?? []), p]);
    return {
      tables: [...byTable].map(([table, ps]) => {
        const owner = ownerPath(schema, table);
        return {
          table,
          metadata: ps.some(usesUserMetadata),
          publicWrite: publicWrite(tree, ps),
          publicRead: tree.ctx.profile.publicTables.includes(table),
          owner: owner ? pathJson(owner) : null,
          actions: [...new Set(ps.flatMap((p) => ACTIONS[p.cmd]))],
        };
      }),
    };
  },
  probes(tree, params) {
    return runDbProbes(tree, async (w) => {
      const out: DbProbe[] = [];
      for (const t of arr(obj(params).tables).map(obj)) {
        const table = str(t.table);
        if (t.metadata === true) out.push(...(await metadataGrid(w, table)));
        else if (t.publicWrite === true) out.push(...(await boundedWriteGrid(w, table)));
        else {
          const owner = readPath(t.owner);
          if (owner)
            out.push(
              ...(await ownerGrid(
                w,
                table,
                owner,
                strs(t.actions) as OwnerAction[],
                t.publicRead === true,
              )),
            );
        }
      }
      return out;
    });
  },
  async patch(findings, tree) {
    const schema = await needSchema(tree);
    const lines = [DATA_FIX.header("DATA-02")];
    for (const p of flaggedPolicies(schema, findings)) {
      const t = `public.${q(p.table)}`;
      let using = p.qual;
      let check = p.withCheck;
      let roles = p.roles.includes("public") ? ["authenticated"] : p.roles;
      if (publicWrite(tree, [p])) {
        const limits = textColumns(schema, p.table).map(
          (c) => `char_length(${q(c)}) <= ${MAX_TEXT}`,
        );
        if (!limits.length) return null;
        check = limits.join(" and ");
      } else if (usesUserMetadata(p)) {
        const swap = (e: string | null) =>
          e
            ?.replace(/user_metadata/g, "app_metadata")
            .replace(/raw_user_meta_data/g, "raw_app_meta_data") ?? null;
        using = swap(using);
        check = swap(check);
      } else {
        const owner = ownerPath(schema, p.table);
        if (!owner) return null;
        const own = ownerSql(p.table, owner);
        using = p.cmd === "INSERT" ? null : own;
        check = p.cmd === "SELECT" || p.cmd === "DELETE" ? null : own;
        roles = roles.filter((r) => r !== "anon");
        if (!roles.length) roles = ["authenticated"];
      }
      lines.push(
        "",
        `drop policy ${q(p.name)} on ${t};`,
        `create policy ${q(p.name)} on ${t} as ${p.permissive ? "permissive" : "restrictive"} for ${p.cmd.toLowerCase()} to ${roles.join(", ")}${using ? ` using (${using})` : ""}${check ? ` with check (${check})` : ""};`,
      );
    }
    return { edits: [newMigration(tree, "policies", lines)], humanSteps: [DATA_FIX.adminHuman] };
  },
};

const MAX_TEXT = 5000;

/** An open insert on a table the owner says anyone may write to (a contact form). */
const publicWrite = (tree: Tree, ps: readonly PolicyInfo[]) =>
  ps.every((p) => p.cmd === "INSERT" && tree.ctx.profile.publicWriteTables.includes(p.table));

function textColumns(schema: Schema, table: string): string[] {
  const t = schema.tables.find((x) => x.schema === "public" && x.name === table);
  return (t?.columns ?? [])
    .filter((c) => /^(text|character varying|citext)/i.test(c.type))
    .map((c) => c.name);
}

/** A table anyone may write to: rows stay open to add, but a field can't hold megabytes. */
async function boundedWriteGrid(w: World, table: string): Promise<DbProbe[]> {
  const normal = await w.values(table, {});
  delete normal[w.pk(table)];
  const cols = textColumns(w.schema, table);
  const huge = { ...normal };
  for (const c of cols) huge[c] = "x".repeat(MAX_TEXT * 20);
  const t = words(table);
  return [
    {
      name: `a visitor could fill ${t} with a hundred-kilobyte field`,
      legit: false,
      held: async () => !(await w.canInsert(VISITOR, table, huge)),
    },
    {
      name: `a visitor can still add ${t}`,
      legit: true,
      held: async () => w.canInsert(VISITOR, table, normal),
    },
  ];
}

/** Rules that trusted user_metadata: a customer who says they're an admin, and a real admin. */
async function metadataGrid(w: World, table: string): Promise<DbProbe[]> {
  const pk = w.pk(table);
  const row = await w.insert(table, {});
  const id = row[pk];
  const claims = {
    label: "a customer who calls themselves an admin",
    role: "authenticated" as const,
    sub: await w.user("self-admin"),
    userMetadata: { role: "admin" },
  };
  const admin = {
    label: "a real admin",
    role: "authenticated" as const,
    sub: await w.user("real-admin"),
    appMetadata: { role: "admin" },
  };
  const change = await w.changeFor(table, id, []);
  const fresh = await w.values(table, {});
  delete fresh[pk];
  const t = words(table);
  return [
    {
      name: `a customer who writes "admin" in their own profile data could read ${t}`,
      legit: false,
      held: async () => (await w.visible(claims, table, [id])) === 0,
    },
    {
      name: `a customer who writes "admin" in their own profile data could change ${t}`,
      legit: false,
      held: async () => (await w.update(claims, table, id, change.sql, change.params)) === 0,
    },
    {
      name: `a customer who writes "admin" in their own profile data could add ${t}`,
      legit: false,
      held: async () => !(await w.canInsert(claims, table, fresh)),
    },
    {
      name: `a customer who writes "admin" in their own profile data could delete ${t}`,
      legit: false,
      held: async () => (await w.remove(claims, table, id)) === 0,
    },
    {
      name: `an admin set by the server can still manage ${t}`,
      legit: true,
      held: async () =>
        (await w.visible(admin, table, [id])) === 1 &&
        (await w.update(admin, table, id, change.sql, change.params)) === 1,
    },
  ];
}

// ---------- DATA-03 ----------

const data03: FixSpec = {
  checkId: "DATA-03",
  kind: "database",
  steps: DATA_FIX.data03,
  params: (findings) => Promise.resolve({ buckets: tableFindings(findings) }),
  probes(tree, params) {
    return runDbProbes(tree, async (w, schema) => {
      const out: DbProbe[] = [];
      for (const bucket of strs(obj(params).buckets)) {
        const b = schema.buckets.find((x) => x.id === bucket);
        if (!b) continue;
        const a = await w.user(`${bucket}-owner`);
        const other = await w.user(`${bucket}-other`);
        const file = await w.insert(
          "objects",
          { bucket_id: bucket, name: `${a}/himaya-test.pdf`, owner: a },
          0,
          "storage",
        );
        const A = signedIn("the file's owner", a);
        const B = signedIn("another customer", other);
        const upload = (who: Principal) =>
          w.canInsert(
            who,
            "objects",
            { bucket_id: bucket, name: `${a}/himaya-upload.pdf`, owner: a },
            "storage",
          );
        out.push(
          {
            name: `anyone with the link could open files in ${bucket} (the bucket is public)`,
            legit: false,
            held: () => Promise.resolve(!b.public),
          },
          {
            name: `another customer could open a customer's file in ${bucket}`,
            legit: false,
            held: async () => (await w.visible(B, "objects", [file.id], "storage")) === 0,
          },
          {
            name: `a visitor who isn't signed in could open a customer's file in ${bucket}`,
            legit: false,
            held: async () => (await w.visible(VISITOR, "objects", [file.id], "storage")) === 0,
          },
          {
            name: `another customer could delete a customer's file in ${bucket}`,
            legit: false,
            held: async () => (await w.remove(B, "objects", file.id, "storage")) === 0,
          },
          {
            name: `another customer could upload into a customer's folder in ${bucket}`,
            legit: false,
            held: async () => !(await upload(B)),
          },
          {
            name: `a visitor who isn't signed in could upload into a customer's folder in ${bucket}`,
            legit: false,
            held: async () => !(await upload(VISITOR)),
          },
          {
            name: `a customer can open their own file in ${bucket}`,
            legit: true,
            held: async () => (await w.visible(A, "objects", [file.id], "storage")) === 1,
          },
        );
      }
      return out;
    });
  },
  patch(findings, tree) {
    const lines = [DATA_FIX.header("DATA-03")];
    const human: string[] = [];
    for (const bucket of tableFindings(findings)) {
      const own = `bucket_id = ${lit(bucket)} and (storage.foldername(name))[1] = (select auth.uid())::text`;
      lines.push(
        "",
        `update storage.buckets set public = false where id = ${lit(bucket)};`,
        `create policy ${q(`${bucket}: owner reads`)} on storage.objects for select to authenticated using (${own});`,
        `create policy ${q(`${bucket}: owner uploads`)} on storage.objects for insert to authenticated with check (${own});`,
        `create policy ${q(`${bucket}: owner replaces`)} on storage.objects for update to authenticated using (${own}) with check (${own});`,
        `create policy ${q(`${bucket}: owner deletes`)} on storage.objects for delete to authenticated using (${own});`,
      );
      const usesPublicUrl = [...tree.ctx.code().files.values()].some((sf) =>
        new RegExp(`from\\(\\s*["'\`]${bucket}["'\`]\\s*\\)\\s*\\.getPublicUrl`).test(
          sf.getFullText(),
        ),
      );
      human.push(usesPublicUrl ? DATA_FIX.signedUrls(bucket) : DATA_FIX.folderLayout(bucket));
    }
    return Promise.resolve({
      edits: [newMigration(tree, "private-files", lines)],
      humanSteps: human,
    });
  },
};

// ---------- DATA-04 ----------

function protectedIn(tree: Tree, schema: Schema, table: string): string[] {
  const t = schema.tables.find((x) => x.schema === "public" && x.name === table);
  if (!t) return [];
  const listed = tree.ctx.profile.protectedColumns;
  return t.columns
    .map((c) => c.name)
    .filter((c) => PROTECTED_COLUMNS.has(c) || listed.includes(`${table}.${c}`));
}

/** Columns the owner may still change: everything but keys, owners, protected and timestamps. */
function safeColumns(schema: Schema, table: string, protectedCols: readonly string[]): string[] {
  const t = schema.tables.find((x) => x.schema === "public" && x.name === table);
  if (!t) return [];
  const fk = new Set(t.foreignKeys.flatMap((f) => f.columns));
  return t.columns
    .map((c) => c.name)
    .filter(
      (c) =>
        !protectedCols.includes(c) &&
        !t.primaryKey.includes(c) &&
        !fk.has(c) &&
        !/^(created_at|updated_at|id)$/.test(c),
    );
}

const data04: FixSpec = {
  checkId: "DATA-04",
  kind: "database",
  steps: DATA_FIX.data04,
  async params(findings, tree) {
    const schema = await needSchema(tree);
    return {
      tables: tableFindings(findings).map((table) => {
        const cols = protectedIn(tree, schema, table);
        const owner = ownerPath(schema, table);
        return {
          table,
          columns: cols,
          safe: safeColumns(schema, table, cols).slice(0, 1),
          owner: owner?.column ?? null,
        };
      }),
    };
  },
  probes(tree, params) {
    return runDbProbes(tree, async (w) => {
      const out: DbProbe[] = [];
      for (const t of arr(obj(params).tables).map(obj)) {
        const table = str(t.table);
        const owner = str(t.owner);
        if (!owner) continue;
        const a = await w.user(`${table}-owner`);
        const row = await w.insert(table, { [owner]: a });
        const id = row[w.pk(table)];
        const A = signedIn("user A", a);
        const info = w.table(table);
        for (const col of strs(t.columns)) {
          const c = info.columns.find((x) => x.name === col);
          if (!c) continue;
          const change = await w.changeClause(info, c);
          out.push({
            name: `a customer could change their own ${words(col)} in ${words(table)}`,
            legit: false,
            held: async () => (await w.update(A, table, id, change.sql, change.params)) === 0,
          });
        }
        for (const col of strs(t.safe)) {
          const c = info.columns.find((x) => x.name === col);
          if (!c) continue;
          const change = await w.changeClause(info, c);
          out.push({
            name: `a customer can still change their own ${words(col)} in ${words(table)}`,
            legit: true,
            held: async () => (await w.update(A, table, id, change.sql, change.params)) === 1,
          });
        }
      }
      return out;
    });
  },
  async patch(findings, tree) {
    const schema = await needSchema(tree);
    const lines = [DATA_FIX.header("DATA-04")];
    for (const table of tableFindings(findings)) {
      const cols = protectedIn(tree, schema, table);
      const safe = safeColumns(schema, table, cols);
      lines.push("", `revoke update on public.${q(table)} from anon, authenticated;`);
      if (safe.length)
        lines.push(
          `grant update (${safe.map(q).join(", ")}) on public.${q(table)} to authenticated;`,
        );
    }
    return {
      edits: [newMigration(tree, "protected-columns", lines)],
      humanSteps: [DATA_FIX.serverChanges],
    };
  },
};

// ---------- DATA-05 ----------

type Source = { kind: "function" | "view"; name: string; args: string; table: string };

function flaggedSources(schema: Schema, findings: readonly Finding[]): Source[] {
  const out: Source[] = [];
  for (const f of schema.functions.filter((x) => x.schema === "public")) {
    if (
      !findings.some(
        (x) => x.id === findingId("DATA-05", x.location.file, `function:${f.name}(${f.args})`),
      )
    )
      continue;
    const table = /^SETOF\s+(?:public\.)?"?(\w+)"?$/i.exec(f.returns.trim())?.[1] ?? "";
    out.push({ kind: "function", name: f.name, args: f.args, table });
  }
  for (const v of schema.views.filter((x) => x.schema === "public")) {
    if (!findings.some((x) => x.id === findingId("DATA-05", x.location.file, `view:${v.name}`)))
      continue;
    const table = /\bfrom\s+(?:public\.)?"?(\w+)"?/i.exec(v.definition)?.[1] ?? "";
    out.push({ kind: "view", name: v.name, args: "", table });
  }
  return out;
}

const calledByApp = (tree: Tree, name: string) =>
  [...tree.ctx.code().files.values()].some((sf) =>
    new RegExp(`\\.rpc\\(\\s*["'\`]${name}["'\`]`).test(sf.getFullText()),
  );

const data05: FixSpec = {
  checkId: "DATA-05",
  kind: "database",
  steps: DATA_FIX.data05,
  async params(findings, tree) {
    const schema = await needSchema(tree);
    return {
      sources: flaggedSources(schema, findings)
        .filter((s) => s.table && (s.kind === "view" || s.args === ""))
        .map((s) => ({ ...s, called: s.kind === "function" && calledByApp(tree, s.name) })),
    };
  },
  probes(tree, params) {
    return runDbProbes(tree, async (w) => {
      const out: DbProbe[] = [];
      for (const s of arr(obj(params).sources).map(obj)) {
        const table = str(s.table);
        const name = str(s.name);
        const source = s.kind === "view" ? `public.${q(name)}` : `public.${q(name)}()`;
        const owner = ownerPath(w.schema, table);
        const pk = w.pk(table);
        const a = await w.user(`${name}-a`);
        const row = await w.insert(table, owner && !owner.via ? { [owner.column]: a } : {});
        const id = row[pk];
        const B = signedIn("another signed-in customer", await w.user(`${name}-b`));
        const what = s.kind === "view" ? `the ${name} view` : `${name}()`;
        out.push(
          {
            name: `another signed-in customer could get a customer's ${words(table)} through ${what}`,
            legit: false,
            held: async () => (await seesThrough(w, B, source, pk, id)) === 0,
          },
          {
            name: `a visitor who isn't signed in could get a customer's ${words(table)} through ${what}`,
            legit: false,
            held: async () => (await seesThrough(w, VISITOR, source, pk, id)) === 0,
          },
        );
        if (s.called === true && owner && !owner.via)
          out.push({
            name: `a customer still gets their own ${words(table)} through ${what}`,
            legit: true,
            held: async () => (await seesThrough(w, signedIn("user A", a), source, pk, id)) === 1,
          });
        else
          out.push({
            name: `the app's server can still use ${what}`,
            legit: true,
            held: async () => (await seesThrough(w, SERVER, source, pk, id)) === 1,
          });
      }
      return out;
    });
  },
  async patch(findings, tree) {
    const schema = await needSchema(tree);
    const lines = [DATA_FIX.header("DATA-05")];
    for (const s of flaggedSources(schema, findings)) {
      if (s.kind === "view") {
        lines.push("", `alter view public.${q(s.name)} set (security_invoker = true);`);
        continue;
      }
      const sig = `public.${q(s.name)}(${s.args})`;
      lines.push("", `alter function ${sig} set search_path = '';`);
      if (calledByApp(tree, s.name)) lines.push(`alter function ${sig} security invoker;`);
      else
        lines.push(
          DATA_FIX.serverOnlyFunction(s.name),
          `revoke execute on function ${sig} from public, anon, authenticated;`,
          `grant execute on function ${sig} to service_role;`,
        );
    }
    return { edits: [newMigration(tree, "definer-functions", lines)], humanSteps: [] };
  },
};

// ---------- DATA-06 ----------

const TENANT =
  /^(tenant_id|org_id|organization_id|organisation_id|team_id|workspace_id|company_id|account_id)$/;

function tenantOf(schema: Schema, table: string): string | null {
  const t = schema.tables.find((x) => x.schema === "public" && x.name === table);
  return t?.columns.map((c) => c.name).find((n) => TENANT.test(n)) ?? null;
}

/** The membership table a correlated tenant rule joins through ("team_members"), and its user column. */
function membershipOf(p: PolicyInfo): { table: string; user: string } | null {
  const m =
    /from\s+(?:public\.)?"?(\w+)"?\s+(\w+)?[\s\S]*?\.(\w+)\s*=\s*\(\s*select\s+auth\.uid\(\)/i.exec(
      p.qual ?? "",
    );
  return m?.[1] && m[3] ? { table: m[1], user: m[3] } : null;
}

const data06: FixSpec = {
  checkId: "DATA-06",
  kind: "database",
  core: 2,
  steps: DATA_FIX.data06,
  async params(findings, tree) {
    const schema = await needSchema(tree);
    return {
      tables: tableFindings(findings)
        .map((table) => ({ table, tenant: tenantOf(schema, table) ?? "" }))
        .filter((t) => t.tenant),
    };
  },
  probes(tree, params) {
    return runDbProbes(tree, async (w, schema) => {
      const out: DbProbe[] = [];
      for (const t of arr(obj(params).tables).map(obj)) {
        const table = str(t.table);
        const tenant = str(t.tenant);
        const rules = schema.policies.filter(
          (p) => p.schema === "public" && p.table === table && p.cmd !== "INSERT",
        );
        out.push(
          {
            name: `searches on ${words(table)} have no index that starts with ${tenant}, so timing can show hidden rows`,
            legit: false,
            held: () =>
              Promise.resolve(
                schema.indexes.some((ix) => ix.table === table && ix.columns[0] === tenant),
              ),
          },
          {
            name: `the rule on ${words(table)} reaches ${tenant} through a join on each row, so timing can show hidden rows`,
            legit: false,
            held: () =>
              Promise.resolve(
                !rules.some(
                  (p) =>
                    /\b(EXISTS|IN)\s*\(\s*SELECT/i.test(p.qual ?? "") &&
                    new RegExp(`\\b${table}\\.${tenant}\\b`).test(p.qual ?? ""),
                ),
              ),
          },
        );
        const join = rules.map(membershipOf).find((x) => x !== null);
        if (join) {
          const a = await w.user(`${table}-member`);
          const team = await w.insert(join.table, { [join.user]: a });
          const note = await w.insert(table, { [tenant]: team[tenant] });
          out.push({
            name: `a team member can still read their team's ${words(table)}`,
            legit: true,
            held: async () =>
              (await w.visible(signedIn("a member", a), table, [note[w.pk(table)]])) === 1,
          });
        }
      }
      return out;
    });
  },
  async patch(findings, tree) {
    const schema = await needSchema(tree);
    const lines = [DATA_FIX.header("DATA-06")];
    for (const table of tableFindings(findings)) {
      const tenant = tenantOf(schema, table);
      if (!tenant) return null;
      lines.push(
        "",
        `create index if not exists ${q(`${table}_${tenant}_himaya_idx`)} on public.${q(table)} (${q(tenant)});`,
      );
      for (const p of schema.policies.filter(
        (x) =>
          x.schema === "public" &&
          x.table === table &&
          new RegExp(`\\b${table}\\.${tenant}\\b`).test(x.qual ?? ""),
      )) {
        const m = membershipOf(p);
        if (!m) return null;
        const direct = `${q(tenant)} in (select m.${q(tenant)} from public.${q(m.table)} m where m.${q(m.user)} = (select auth.uid()))`;
        lines.push(
          `drop policy ${q(p.name)} on public.${q(table)};`,
          `create policy ${q(p.name)} on public.${q(table)} for ${p.cmd.toLowerCase()} to ${p.roles.join(", ")} using (${direct})${p.withCheck ? ` with check (${direct})` : ""};`,
        );
      }
    }
    return { edits: [newMigration(tree, "tenant-index", lines)], humanSteps: [] };
  },
};

// ---------- DATA-07 ----------

const MEMBERS = "room_members";

/** A channel call's topic as DATA-07 writes it: a literal, or a template's fixed start plus "*". */
function topicText(arg: Node): string | null {
  if (Node.isStringLiteral(arg) || Node.isNoSubstitutionTemplateLiteral(arg))
    return arg.getLiteralValue();
  if (Node.isTemplateExpression(arg)) return `${arg.getHead().getLiteralText()}*`;
  return null;
}

/** The channel topics DATA-07 flagged, matched by the findings' own IDs. */
function channelTopics(
  tree: Tree,
  findings: readonly Finding[],
): { file: string; prefix: string }[] {
  const out: { file: string; prefix: string }[] = [];
  for (const f of findings) {
    const sf = tree.ctx.code().files.get(f.location.file);
    for (const call of sf?.getDescendantsOfKind(SyntaxKind.CallExpression) ?? []) {
      const callee = call.getExpression();
      const arg = call.getArguments()[0];
      if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== "channel" || !arg)
        continue;
      const topic = topicText(arg);
      if (topic && f.id === findingId("DATA-07", f.location.file, `channel:${topic}`))
        out.push({ file: f.location.file, prefix: topic.replace(/\*$/, "") });
    }
  }
  return out;
}

/** Whether every `.channel(` call for this topic prefix asks for a private channel. */
function channelsPrivate(tree: Tree, prefix: string): boolean {
  let any = false;
  for (const sf of tree.ctx.code().files.values())
    for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== "channel") continue;
      const [topic, opts] = call.getArguments();
      if (!topic || !(topicText(topic) ?? "").startsWith(prefix)) continue;
      any = true;
      if (!opts || !/private\s*:\s*true/.test(opts.getText())) return false;
    }
  return any;
}

const data07: FixSpec = {
  checkId: "DATA-07",
  kind: "database",
  steps: DATA_FIX.data07,
  params: (findings, tree) =>
    Promise.resolve({ topics: [...new Set(channelTopics(tree, findings).map((t) => t.prefix))] }),
  probes(tree, params) {
    return runDbProbes(tree, async (w, schema) => {
      const out: DbProbe[] = [];
      const hasMembers = schema.tables.some((t) => t.schema === "public" && t.name === MEMBERS);
      for (const prefix of strs(obj(params).topics)) {
        const isPrivate = channelsPrivate(tree, prefix);
        const room = "himaya-room-1";
        const topic = `${prefix}${room}`;
        const member = signedIn("a room member", await w.user(`${prefix}member`));
        const formerMember = signedIn(
          "someone removed from the room",
          await w.user(`${prefix}former`),
        );
        const outsider = signedIn("a signed-in outsider", await w.user(`${prefix}outsider`));
        const otherRoom = signedIn("a member of another room", await w.user(`${prefix}other`));
        if (hasMembers) {
          await w.insert(MEMBERS, { room_id: room, user_id: member.sub ?? "" });
          await w.insert(MEMBERS, { room_id: "himaya-room-2", user_id: otherRoom.sub ?? "" });
        }
        await w.db.query(
          "insert into realtime.messages (topic, event, payload, private) values ($1, 'message', '{}'::jsonb, true)",
          [topic],
        );
        const receive = async (who: Principal) => {
          const r = await w.as(who, async () => {
            await w.db.query("select set_config('realtime.topic', $1, true)", [topic]);
            return w.db.query<{ n: number }>(
              "select count(*)::int as n from realtime.messages where topic = $1",
              [topic],
            );
          });
          return r !== "refused" && (r[0]?.n ?? 0) > 0;
        };
        const send = async (who: Principal) => {
          const r = await w.as(who, async () => {
            await w.db.query("select set_config('realtime.topic', $1, true)", [topic]);
            return w.db.query(
              "insert into realtime.messages (topic, event, payload, private) values ($1, 'message', '{}'::jsonb, true) returning 1",
              [topic],
            );
          });
          return r !== "refused" && r.length > 0;
        };
        // A public channel isn't checked against these rules at all: anyone with the key joins it.
        const blocked = (allowed: boolean) => isPrivate && !allowed;
        for (const [who, label] of [
          [outsider, "a signed-in outsider"],
          [otherRoom, "a member of another room"],
          [formerMember, "someone removed from the room"],
        ] as const) {
          out.push(
            {
              name: `${label} could receive a room's messages`,
              legit: false,
              held: async () => blocked(await receive(who)),
            },
            {
              name: `${label} could send into a room`,
              legit: false,
              held: async () => blocked(await send(who)),
            },
          );
        }
        out.push(
          {
            name: `a visitor who isn't signed in could receive a room's messages`,
            legit: false,
            held: async () => blocked(await receive(VISITOR)),
          },
          {
            name: "a room member can still receive and send messages",
            legit: true,
            held: async () => !isPrivate || ((await receive(member)) && (await send(member))),
          },
        );
      }
      return out;
    });
  },
  patch(findings, tree) {
    const edits: FixPatch["edits"] = [];
    const topics = channelTopics(tree, findings);
    for (const t of topics) {
      const sf = tree.ctx.code().files.get(t.file);
      if (!sf) return Promise.resolve(null);
      const before = tree.text(t.file);
      if (before === null) return Promise.resolve(null);
      let after = before;
      for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression).reverse()) {
        const callee = call.getExpression();
        if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== "channel") continue;
        const args = call.getArguments();
        const topic = args[0];
        if (!topic || args.length !== 1 || !(topicText(topic) ?? "").startsWith(t.prefix)) continue;
        const end = topic.getEnd();
        after = `${after.slice(0, end)}, { config: { private: true } }${after.slice(end)}`;
      }
      if (after === before) return Promise.resolve(null);
      const existing = edits.find((e) => e.path === t.file);
      if (existing) existing.after = after;
      else edits.push({ path: t.file, before, after });
    }
    const lines = [
      DATA_FIX.header("DATA-07"),
      "",
      `create table if not exists public.${MEMBERS} (`,
      "  room_id text not null,",
      "  user_id uuid not null references auth.users (id) on delete cascade,",
      "  primary key (room_id, user_id)",
      ");",
      `alter table public.${MEMBERS} enable row level security;`,
      `create policy "${MEMBERS}: see own" on public.${MEMBERS} for select to authenticated using (user_id = (select auth.uid()));`,
    ];
    for (const prefix of [...new Set(topics.map((t) => t.prefix))]) {
      const member = `exists (select 1 from public.${MEMBERS} m where m.user_id = (select auth.uid()) and ${lit(prefix)} || m.room_id = (select realtime.topic()))`;
      lines.push(
        `create policy ${q(`${prefix} members receive`)} on realtime.messages for select to authenticated using (${member});`,
        `create policy ${q(`${prefix} members send`)} on realtime.messages for insert to authenticated with check (${member});`,
      );
    }
    edits.push(newMigration(tree, "private-channels", lines));
    return Promise.resolve({ edits, humanSteps: [DATA_FIX.membersHuman(MEMBERS)] });
  },
};

export const DATA_SPECS: readonly FixSpec[] = [
  data01,
  data02,
  data03,
  data04,
  data05,
  data06,
  data07,
];
export { loginOnly, norm };
