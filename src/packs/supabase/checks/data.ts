/**
 * DATA-01 to DATA-07 (docs/CHECKS.md), read from the schema PGlite built from the migrations.
 * Every rule asks Postgres itself; nothing here parses SQL text to decide a finding.
 */
import { SyntaxKind, Node, type CallExpression } from "ts-morph";
import type { Check } from "../../../engine/packs.js";
import type { ScanContext } from "../../../engine/context.js";
import type { Finding } from "../../../engine/finding.js";
import type { PolicyInfo, Schema, TableInfo } from "../../../engine/schema.js";
import { locateStatement, sqlName } from "../../../engine/schema.js";
import { makeFinding } from "../../../engine/make-finding.js";
import { supabaseChains } from "../../../engine/code.js";
import { copyFor } from "../../../copy/checks.js";
import { DATA02, DATA_ASK, DATA_EXPLAIN, DATA_SEVERITY } from "../../../copy/data.js";
import {
  firstLine,
  isSensitive,
  loginOnly,
  norm,
  ownerColumns,
  pinsOwner,
  ownerCanPass,
  roleGated,
  staffOnlyGate,
  hasPersonalColumns,
  splitTop,
  stripOuter,
  policyStatement,
  tableStatement,
  visitorRoles,
  where,
} from "../sql.js";

const PACK = "supabase";
const publicTables = (s: Schema) => s.tables.filter((t) => t.schema === "public");

/** Whether a role can reach a table through Supabase's API at all (any table privilege). */
async function apiReachable(
  schema: Schema,
  table: string,
  role: "anon" | "authenticated",
): Promise<boolean> {
  for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"])
    if (await schema.tablePrivilege(role, table, priv)) return true;
  return false;
}

function readable(table: string): string {
  return table.replace(/_/g, " ");
}

// ---------- DATA-01 ----------

/**
 * A "table" whose only origin is a top-level `SELECT … INTO name`: almost always a variable of a
 * `DO` block whose quoting was broken, so Postgres would have rejected the whole migration while
 * Himaya, applying statements one by one, made the variable a table. Not a real table.
 */
export function madeBySelectInto(schema: Schema, name: string): boolean {
  if (tableStatement(schema, name)) return false;
  if (locateStatement(schema.statements, new RegExp(`create\\s+.*table[^;]*${sqlName(name)}`, "i")))
    return false;
  const into = locateStatement(
    schema.statements,
    new RegExp(`^\\s*select\\b[\\s\\S]*?\\binto\\s+(table\\s+)?${sqlName(name)}(\\s|$)`, "i"),
  );
  if (!into) return false;
  // The same file declares the name as a variable inside a DECLARE section (between a DECLARE
  // and the next BEGIN), not as a column.
  const declared = new RegExp(
    `(^|[;\\s])"?${name}"?\\s+(integer|int|bigint|smallint|numeric|decimal|float\\w*|real|double precision|text|varchar\\w*|uuid|boolean|bool|record|jsonb?|date|timestamp\\w*)\\b`,
    "i",
  );
  let inDeclare = false;
  for (const st of schema.statements.filter((x) => x.file === into.file)) {
    const d = /\bdeclare\b/i.exec(st.text);
    if (d) inDeclare = true;
    const scope = d ? st.text.slice(d.index) : st.text;
    const b = /\bbegin\b/i.exec(scope);
    if (inDeclare && declared.test(b ? scope.slice(0, b.index) : scope)) return true;
    if (b) inDeclare = false;
  }
  return false;
}

/**
 * The owner's question for a table finding: its consequence, the personal columns it exposes,
 * and "Is that intended?" (docs/DECISIONS.md: Needs your answer).
 */
export function askOwner(findings: Finding[], schema: Schema): Finding[] {
  return findings.map((f) => {
    if (f.question) return f;
    const t = f.subject
      ? schema.tables.find((x) => x.schema === "public" && x.name === f.subject)
      : undefined;
    const columns = (t?.columns ?? [])
      .map((col) => col.name)
      .filter((n) => PERSONAL_COLUMN.test(n) || PRIVATE_DETAIL.test(n))
      .slice(0, 3);
    return { ...f, question: DATA_ASK.withDetails(f.title, columns) };
  });
}

const PERSONAL_COLUMN =
  /^(email|phone|phone_number|address|address_line1|full_name|first_name|last_name|dob|date_of_birth)$/;

export const data01: Check = {
  id: "DATA-01",
  async run(ctx) {
    const schema = await ctx.schema();
    if (!schema) return [];
    const c = copyFor("DATA-01");
    const out: Finding[] = [];
    for (const t of publicTables(schema).filter((x) => !x.rls)) {
      if (madeBySelectInto(schema, t.name)) continue;
      // Point at the statement that left row security off: a later "disable" beats the create.
      const disabled = locateStatement(
        schema.statements,
        new RegExp(
          `alter\\s+table\\s+(only\\s+)?${sqlName(t.name)}\\s+disable\\s+row\\s+level\\s+security`,
          "i",
        ),
      );
      const st = disabled ?? tableStatement(schema, t.name);
      const userColumns = t.columns.some((col) => /^(user_id|email|phone|address)$/.test(col.name));
      const declaredPublic = ctx.profile.publicTables.includes(t.name) && !userColumns;
      const sensitive = isSensitive(ctx, t);
      const anon = await apiReachable(schema, t.name, "anon");
      const signedIn = await apiReachable(schema, t.name, "authenticated");
      const reachable = anon || signedIn;
      out.push(
        makeFinding(ctx, {
          checkId: "DATA-01",
          pack: PACK,
          tracks: ["TT-02"],
          ...where(st, ctx),
          anchor: `table:${t.name}`,
          subject: t.name,
          title: c.says(
            sensitive
              ? `every row of ${readable(t.name)}`
              : `and change the ${readable(t.name)} table`,
          ),
          explanation: c.explain(t.name),
          evidence: firstLine(st, `create table ${t.name}`),
          ...(declaredPublic
            ? { severity: "low" as const, severityReason: DATA_SEVERITY.publicTableLow }
            : !reachable
              ? { severity: "low" as const, severityReason: DATA_SEVERITY.notReachable }
              : {}),
          exposure: anon ? "public" : signedIn ? "authenticated" : "internal",
          touches: sensitive ? ["personal-data"] : [],
        }),
      );
    }
    return askOwner(out, schema);
  },
};

// ---------- DATA-02 ----------

type Reason = {
  rule: number;
  says: string;
  why: string;
  critical?: boolean;
  form?: boolean;
  signedInOnly?: boolean;
  ownerPinned?: boolean;
  rolePinned?: boolean;
};

function policyReasons(ctx: ScanContext, t: TableInfo, p: PolicyInfo): Reason[] {
  const reasons: Reason[] = [];
  const sensitive = isSensitive(ctx, t);
  const owners = ownerColumns(t);
  const name = readable(t.name);
  const visitors = visitorRoles(p);
  const qualTrue = norm(p.qual) === "true";
  const checkTrue = norm(p.withCheck) === "true";
  const metadata = /user_metadata|raw_user_meta_data/.test(`${p.qual ?? ""} ${p.withCheck ?? ""}`);

  // Restrictive policies only narrow what permissive ones allow; only rule 5 can apply to them.
  if (!p.permissive) {
    return metadata
      ? [{ rule: 5, says: DATA02.userMetadata(name), why: DATA02.userMetadataWhy(p.name) }]
      : [];
  }

  const excusedSelect =
    p.cmd === "SELECT" &&
    (ctx.profile.publicTables.includes(t.name) ||
      (ctx.profile.sharedTables.includes(t.name) && !visitors));
  const publicWrite = p.cmd === "INSERT" && ctx.profile.publicWriteTables.includes(t.name);

  // Rule 1: everyone allowed. For inserts the open part is the write check; otherwise it's which
  // rows can be reached (an ALL policy with a pinned USING and an open WITH CHECK is rule 4).
  const everyRow = p.cmd === "INSERT" ? checkTrue : qualTrue;
  if (everyRow && !excusedSelect) {
    if (publicWrite)
      reasons.push({
        rule: 1,
        says: DATA02.publicForm(name),
        why: DATA02.publicFormWhy(),
        form: true,
      });
    else
      reasons.push({
        rule: 1,
        says: DATA02.everyRow(visitors ? "Anyone" : "Any logged-in user", p.cmd, name),
        why: DATA02.everyRowWhy(p.name, t.name, qualTrue ? "using (true)" : "with check (true)"),
        critical:
          visitors && sensitive && (p.cmd === "UPDATE" || p.cmd === "DELETE" || p.cmd === "ALL"),
      });
  }
  // Rule 3: only checks that someone is logged in (with or without a role named), on a sensitive table.
  if (
    sensitive &&
    !ctx.profile.sharedTables.includes(t.name) &&
    !qualTrue &&
    loginOnly(p.qual) &&
    !reasons.length
  ) {
    reasons.push({
      rule: 3,
      says: DATA02.loginOnly(name, p.cmd),
      why: DATA02.loginOnlyWhy(p.name),
      signedInOnly: true,
    });
  }
  // Rule 2: no role named, on a sensitive table. When the rule already pins the owner, visitors
  // get nothing, so it's a smaller problem.
  if (sensitive && p.roles.includes("public") && !reasons.length) {
    // Inserts have no row filter: the owner or role check is in the write check.
    const gate = p.cmd === "INSERT" ? p.withCheck : p.qual;
    const owner = pinsOwner(gate, owners);
    const role = !owner && roleGated(gate);
    reasons.push({
      rule: 2,
      says: DATA02.noRole(name),
      why: DATA02.noRoleWhy(p.name),
      ownerPinned: owner || role,
      rolePinned: role,
    });
  }
  // Rule 4: an owner's update can hand the row to someone else.
  if (
    (p.cmd === "UPDATE" || p.cmd === "ALL") &&
    owners.length &&
    // The owner can update the row (CASE and the like included); an OR in the row filter is left
    // to the other rules, as before.
    ownerCanPass(p.qual, owners) &&
    !/\bOR\b/i.test(norm(p.qual)) &&
    !reasons.some((r) => r.rule === 1)
  ) {
    const effectiveCheck = p.withCheck ?? p.qual;
    if (!pinsOwner(effectiveCheck, owners)) {
      reasons.push({
        rule: 4,
        says: DATA02.moveRow(name),
        why: DATA02.moveRowWhy(
          p.name,
          p.withCheck === null ? "no write check" : `with check (${norm(p.withCheck)})`,
        ),
      });
    }
  }
  // Rule 5: rules based on data users can edit.
  if (metadata)
    reasons.push({ rule: 5, says: DATA02.userMetadata(name), why: DATA02.userMetadataWhy(p.name) });
  return reasons;
}

/** Columns that hold private details even in a list staff keep (salaries, health, identity). */
const PRIVATE_DETAIL =
  /(^|_)(full|first|last|employee|customer|patient|client|student|member|contact)_?name$|(^|_)(salary|salaries|wages?|income|diagnos[ie]s|medical\w*|health\w*|national_id|ssn|passport\w*|tax_id|iban|bank_account\w*|account_number|routing_number|mobile\w*|phone\w*|email\w*|address\w*|birth\w*|dob|gender)($|_)/i;

/**
 * Staff publish this table: it has at least one write rule, every write rule is staff-only, and it
 * doesn't point at a table holding people's data (an order's items are about the customer).
 */
function staffWritten(schema: Schema, t: TableInfo): boolean {
  const writes = schema.policies.filter(
    (w) => w.schema === "public" && w.table === t.name && w.cmd !== "SELECT",
  );
  const personalParent = t.foreignKeys.some((fk) => {
    if (fk.refSchema === "auth") return false;
    const parent = schema.tables.find((x) => x.name === fk.refTable && x.schema === fk.refSchema);
    return !parent || hasPersonalColumns(parent) || ownerColumns(parent).length > 0;
  });
  return (
    writes.length > 0 &&
    !personalParent &&
    writes.every(
      (w) =>
        (w.cmd === "INSERT" || staffGateWith(w.qual, schema.functions, schema.policies)) &&
        (w.cmd === "DELETE" ||
          staffGateWith(w.withCheck ?? w.qual, schema.functions, schema.policies)),
    )
  );
}

/** Whether people sign in anywhere: a rule or function uses the caller, or the code signs in. */
export function appHasSignIn(ctx: ScanContext, schema: Schema): boolean {
  const sql = [
    ...schema.policies.map((p) => `${p.qual ?? ""} ${p.withCheck ?? ""}`),
    ...schema.functions.map((f) => f.source),
  ].join("\n");
  if (/auth\.(uid|jwt|role)\(\)|auth\.users/i.test(sql)) return true;
  if (schema.statements.some((st) => /auth\.(uid|jwt)\(\)|references\s+auth\.users/i.test(st.text)))
    return true;
  // Sign-in libraries in the project's dependencies.
  if (
    Object.keys(ctx.discovered.dependencies).some((d) =>
      /^(next-auth|@auth\/|@clerk\/|@supabase\/auth-ui|@supabase\/auth-helpers|@supabase\/ssr$|lucia|better-auth|firebase$|@firebase\/auth|passport|jsonwebtoken|jose$|@kinde|@workos|@stytch|@auth0\/|express-session|iron-session)/.test(
        d,
      ),
    )
  )
    return true;
  return ctx.files.some(
    (f) =>
      /\.(m?[jt]sx?|cjs|vue|svelte|astro)$/.test(f.path) &&
      !/(^|\/)node_modules\//.test(f.path) &&
      /\bauth\.(signIn\w*|signUp|getUser|getSession|onAuthStateChange|verifyOtp)\b|\b(getServerSession|useSession|useUser|currentUser|clerkMiddleware|withAuth|signInWith\w+|signIn|auth)\s*\(|\bjwt\.sign\s*\(|\bbcrypt\w*\.compare\s*\(|<Auth\b/.test(
        ctx.text(f.path) ?? "",
      ),
  );
}

export const data02: Check = {
  id: "DATA-02",
  async run(ctx) {
    const schema = await ctx.schema();
    if (!schema) return [];
    const c = copyFor("DATA-02");
    const tables = new Map(publicTables(schema).map((t) => [t.name, t] as const));
    const out: Finding[] = [];
    let signIn: boolean | null = null;
    const signInApp = () => (signIn ??= appHasSignIn(ctx, schema));
    for (const p of schema.policies.filter((x) => x.schema === "public")) {
      const t = tables.get(p.table);
      if (!t || !t.rls) continue;
      const reasons = policyReasons(ctx, t, p);
      const first = reasons[0];
      if (!first) continue;
      const st = policyStatement(schema, p);
      const visitorsReach =
        visitorRoles(p) &&
        !first.signedInOnly &&
        !first.ownerPinned &&
        (await apiReachable(schema, t.name, "anon"));
      // Everyone reading a table that holds nothing about a person is usually public by design
      // (shop settings, closed days): worth a look, never Fix now. The profile settles it.
      const publicByDesign =
        first.rule === 1 &&
        p.cmd === "SELECT" &&
        reasons.length === 1 &&
        !isSensitive(ctx, t) &&
        !t.columns.some((col) => PRIVATE_DETAIL.test(col.name));
      // Signed-in users reading a list only staff can change (an exam list, a product catalogue):
      // published content, unless it holds contact or identity details.
      const staffPublished =
        first.rule === 1 &&
        p.cmd === "SELECT" &&
        reasons.length === 1 &&
        !visitorRoles(p) &&
        !ctx.profile.sensitiveTables.includes(t.name) &&
        !hasPersonalColumns(t) &&
        !t.columns.some((col) => PRIVATE_DETAIL.test(col.name)) &&
        staffWritten(schema, t);
      // An app with no sign-in anywhere: everything in it is shared by design, so open rules on a
      // table that holds nothing about a person are how it works, not a gap.
      const noSignInApp =
        reasons.every((r) => r.rule === 1) &&
        !isSensitive(ctx, t) &&
        !t.columns.some((col) => PRIVATE_DETAIL.test(col.name)) &&
        !signInApp();
      const severity = first.form
        ? { severity: "medium" as const, severityReason: DATA02.formWhy }
        : publicByDesign
          ? { severity: "low" as const, severityReason: DATA_SEVERITY.publicByDesign(t.name) }
          : staffPublished
            ? { severity: "low" as const, severityReason: DATA_SEVERITY.staffPublished }
            : noSignInApp
              ? {
                  severity:
                    p.cmd === "SELECT" || p.cmd === "INSERT"
                      ? ("low" as const)
                      : ("medium" as const),
                  severityReason: DATA_SEVERITY.noSignInApp,
                }
              : reasons.some((r) => r.critical)
                ? { severity: "critical" as const, severityReason: DATA02.criticalWhy }
                : first.ownerPinned
                  ? {
                      severity: "medium" as const,
                      severityReason: first.rolePinned
                        ? DATA_SEVERITY.noRoleButRole
                        : DATA_SEVERITY.noRoleButOwner,
                    }
                  : {};
      out.push(
        makeFinding(ctx, {
          checkId: "DATA-02",
          pack: PACK,
          tracks: ["TT-02"],
          ...where(st, ctx),
          anchor: `policy:${p.table}:${p.name}`,
          subject: p.table,
          title: c.says(first.says),
          explanation: `${reasons.map((r) => r.why).join(" ")} ${first.form ? DATA02.fixRateLimit : publicByDesign ? DATA_SEVERITY.publicByDesign(t.name) : DATA02.fixOwner}`,
          evidence: firstLine(st, `policy "${p.name}" on ${p.table}`),
          ...severity,
          exposure: visitorsReach ? "public" : "authenticated",
          touches: isSensitive(ctx, t) ? ["personal-data"] : [],
        }),
      );
    }
    return askOwner(out, schema);
  },
};

// ---------- DATA-03 ----------

const PRIVATE_BUCKET =
  /invoice|receipt|document|docs|kyc|(^|[-_])ids?([-_]|$)|identity|passport|private|user|upload|scan|medical|report|contract|statement|payslip|attachment/i;
const PUBLIC_BUCKET =
  /^(products?|public|images?|assets|banners?|static|media|marketing|logos?|thumbnails?|(user[-_])?avatars?|profile[-_]?(pictures|photos|images))$/i;

export const data03: Check = {
  id: "DATA-03",
  async run(ctx) {
    const schema = await ctx.schema();
    if (!schema) return [];
    const c = copyFor("DATA-03");
    const code = ctx.code();
    // Buckets that code uploads to with a user's ID in the path.
    const userKeyed = new Set<string>();
    for (const [path, sf] of code.files) {
      for (const ch of supabaseChains(path, sf)) {
        if (ch.kind !== "storage" || !ch.target) continue;
        const upload = ch.ops.find((o) => o.name === "upload");
        if (upload && /user|uid|auth|session/i.test(upload.args[0]?.getText() ?? ""))
          userKeyed.add(ch.target);
      }
    }
    const found = schema.buckets
      .filter(
        (b) => b.public && !ctx.profile.publicBuckets.includes(b.id) && !PUBLIC_BUCKET.test(b.id),
      )
      .filter((b) => PRIVATE_BUCKET.test(b.id) || userKeyed.has(b.id))
      .map((b) => {
        const st = locateStatement(
          schema.statements,
          new RegExp(
            `storage\\.buckets[\\s\\S]*'${b.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'`,
            "i",
          ),
        );
        return makeFinding(ctx, {
          checkId: "DATA-03",
          pack: PACK,
          tracks: ["TT-02"],
          ...where(st, ctx),
          anchor: `bucket:${b.id}`,
          subject: b.id,
          title: c.says(readable(b.id)),
          explanation: c.explain(b.id),
          evidence: firstLine(st, `bucket ${b.id} (public)`),
          exposure: "public",
          touches: ["personal-data"],
        });
      });
    return askOwner(found, schema);
  },
};

// ---------- DATA-04 ----------

export const PROTECTED_COLUMNS: ReadonlySet<string> = new Set([
  "role",
  "is_admin",
  "admin",
  "is_staff",
  "plan",
  "tier",
  "subscription_status",
  "credits",
  "balance",
  "points",
  "loyalty_points",
  "wallet",
  "verified",
  "is_verified",
  "email_verified",
  "stripe_customer_id",
  "razorpay_customer_id",
]);

/** The top-level AND parts of a policy expression, each without its outer brackets. */
export function topLevelParts(expr: string | null): string[] {
  return splitTop(stripOuter(expr ?? ""), "AND").map((x) => stripOuter(x));
}

/**
 * A write check that calls a helper to keep a column as it was: `check(is_admin, id)` as a whole
 * top-level AND part of the check, where the helper (one public function of that name) returns a
 * yes/no, reads that same column from this table by its single-column primary key into a
 * declared variable, assigns nothing else, and returns only whether the new value equals it.
 * Anything else (always true, another column, another table, a non-unique key, more than one
 * return, a call under OR or NOT) isn't a guard.
 */
export function helperPinsColumn(
  withCheck: string | null,
  col: string,
  t: TableInfo,
  sourceOf: (fn: string) => string,
  signatureOf: (fn: string) => string[] | undefined,
): boolean {
  if (t.primaryKey.length !== 1) return false;
  const pk = t.primaryKey[0] ?? "";
  for (const part of topLevelParts(withCheck)) {
    const call = /^(?:public\.)?(\w+)\s*\(([^()]*)\)$/i.exec(part);
    if (!call) continue;
    const fn = call[1] ?? "";
    const args = (call[2] ?? "").split(",").map((a) => a.trim().replace(/^\w+\./, ""));
    const colAt = args.indexOf(col);
    if (colAt === -1) continue;
    const body = sourceOf(fn);
    const sig = signatureOf(fn);
    if (!body || !sig) continue;
    if (/:=/.test(body) || (body.match(/\binto\b/gi) ?? []).length !== 1) continue;
    const sel = new RegExp(
      `select\\s+(?:\\w+\\.)?${col}\\s+into\\s+(\\w+)\\s+from\\s+(?:public\\.)?"?${t.name}"?(?:\\s+\\w+)?\\s+where\\s+(?:\\w+\\.)?(\\w+)\\s*=\\s*(\\w+)\\s*;`,
      "i",
    ).exec(body);
    const variable = sel?.[1];
    const keyCol = sel?.[2];
    const keyParam = sel?.[3];
    if (!variable || !keyCol || !keyParam || keyCol !== pk) continue;
    // The variable is the helper's own, declared before its body, never one of its parameters.
    const declare = /\bdeclare\b([^]*?)\bbegin\b/i.exec(body)?.[1] ?? "";
    if (sig.includes(variable) || !new RegExp(`(^|[;\\s])${variable}\\s+\\w`, "i").test(declare))
      continue;
    const returns = [...body.matchAll(/\breturn\b([^;]*);/gi)].map((m) => (m[1] ?? "").trim());
    if (returns.length !== 1) continue;
    const r = (returns[0] ?? "").replace(/^\(|\)$/g, "").trim();
    const m = /^(\w+)\s*(=|is not distinct from)\s*(\w+)$/i.exec(r);
    if (!m) continue;
    const [, left = "", , right = ""] = m;
    const other = left === variable ? right : right === variable ? left : null;
    if (!other || other === keyParam || other === variable) continue;
    // The column goes into the parameter compared, and the row's own key into the key parameter.
    if (sig[colAt] !== other) continue;
    const keyAt = sig.indexOf(keyParam);
    if (keyAt === -1 || args[keyAt] !== pk) continue;
    if (/\b(insert|update|delete|execute|perform)\b/i.test(body)) continue;
    return true;
  }
  return false;
}

export const data04: Check = {
  id: "DATA-04",
  async run(ctx) {
    const schema = await ctx.schema();
    if (!schema) return [];
    const c = copyFor("DATA-04");
    const out: Finding[] = [];
    const listed = ctx.profile.protectedColumns.map((pc) => {
      const [tt = "", cc = ""] = pc.split(".");
      return [tt, cc] as const;
    });
    for (const t of publicTables(schema).filter((x) => x.rls)) {
      const cols = t.columns
        .map((col) => col.name)
        .filter(
          (col) =>
            PROTECTED_COLUMNS.has(col) || listed.some(([tt, cc]) => tt === t.name && cc === col),
        );
      if (!cols.length) continue;
      const owners = [
        ...ownerColumns(t),
        ...(t.primaryKey.length === 1 &&
        t.foreignKeys.some(
          (f) => f.refTable === "users" && f.columns.includes(t.primaryKey[0] ?? ""),
        )
          ? t.primaryKey
          : []),
      ];
      const ownerUpdates = schema.policies
        .filter((p) => p.permissive)
        .filter(
          (p) =>
            p.schema === "public" &&
            p.table === t.name &&
            (p.cmd === "UPDATE" || p.cmd === "ALL") &&
            (p.roles.includes("authenticated") || p.roles.includes("public")) &&
            (ownerCanPass(p.qual, owners) || norm(p.qual) === "true"),
        );
      if (!ownerUpdates.length) continue;
      // Guard triggers: BEFORE … UPDATE triggers whose function compares NEW.col with OLD.col
      // (comments stripped), and write checks that pin the column with a subquery on the old row.
      const triggers = schema.triggers.filter(
        (tr) => tr.table === t.name && /BEFORE\b[^]*\bUPDATE\b/i.test(tr.definition),
      );
      // Only a function name with exactly one definition: an overload could be the one called.
      const only = (fn: string) => {
        const found = schema.functions.filter((x) => x.name === fn);
        return found.length === 1 ? found[0] : undefined;
      };
      const signatureOf = (fn: string) => {
        const f = only(fn);
        return f
          ? (f.args.trim() ? f.args.split(",") : []).map((x) => x.trim().split(/\s+/)[0] ?? "")
          : undefined;
      };
      const sourceOf = (fn: string) =>
        (only(fn)?.source ?? "").replace(/--[^\n]*|\/\*[^]*?\*\//g, "");
      const guarded = (col: string) =>
        triggers.some((tr) =>
          new RegExp(`\\b(new|old)\\.${col}\\b`, "i").test(
            (schema.functions.find((f) => f.name === tr.functionName)?.source ?? "").replace(
              /--[^\n]*|\/\*[^]*?\*\//g,
              "",
            ),
          ),
        ) ||
        ownerUpdates.every(
          (p) =>
            topLevelParts(p.withCheck).some((part) =>
              new RegExp(`^${col}\\s*(=|IS NOT DISTINCT FROM)\\s*\\(\\s*SELECT\\b`, "i").test(part),
            ) || helperPinsColumn(p.withCheck, col, t, sourceOf, signatureOf),
        );
      const open: string[] = [];
      for (const col of cols) {
        if (guarded(col)) continue;
        if (await schema.columnPrivilege("authenticated", t.name, col, "UPDATE")) open.push(col);
      }
      if (!open.length) continue;
      const p = ownerUpdates[0];
      const st = p ? policyStatement(schema, p) : tableStatement(schema, t.name);
      const money = open.some((col) =>
        /credit|balance|points|wallet|plan|tier|subscription/.test(col),
      );
      out.push(
        makeFinding(ctx, {
          checkId: "DATA-04",
          pack: PACK,
          tracks: ["TT-02"],
          ...where(st, ctx),
          anchor: `table:${t.name}`,
          subject: t.name,
          title: open.some((col) => /admin|role|staff/.test(col))
            ? c.says("")
            : DATA_EXPLAIN.selfEditTitle(open),
          explanation: c.explain(DATA_EXPLAIN.selfEdit(t.name, open)),
          evidence: firstLine(st, `${t.name}: ${open.join(", ")}`),
          exposure: "authenticated",
          touches: money ? ["auth", "payments"] : ["auth"],
        }),
      );
    }
    return askOwner(out, schema);
  },
};

// ---------- DATA-05 ----------

/** No-argument functions defined in migration text: `create function [public.]name() returns t … $$body$$`. */
export function helpersInMigrations(
  texts: readonly string[],
): { name: string; returns: string; source: string }[] {
  const out = new Map<string, { name: string; returns: string; source: string }>();
  for (const t of texts)
    for (const m of t.matchAll(
      /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?"?(\w+)"?\s*\(\s*\)\s*returns\s+(\w+)[^$;]*?\$(\w*)\$([\s\S]*?)\$\3\$/gi,
    ))
      if (m[1] && m[2] && m[4] !== undefined)
        out.set(m[1], { name: m[1], returns: m[2], source: m[4] });
  return [...out.values()];
}

/** Staff roles. Not "owner": in most apps every sign-up owns their own workspace. */
const STAFF_ROLE = /^(admin|administrator|super_?admin|staff|moderator|manager|editor)$/i;

type FnText = { name: string; returns: string; source: string };

/**
 * A yes/no helper that says yes only to staff: it only reads, and either reads an admins or staff
 * table for the caller, or reads a roles, members or permissions table (or a role column on the
 * caller's own profile row) naming at least one staff role and no other role.
 */
export function staffHelper(g: FnText, policies: readonly PolicyInfo[] = []): boolean {
  const src = g.source.replace(/--[^\n]*|\/\*[^]*?\*\//g, "");
  // The table it reads must not let ordinary users add or change rows (adding themselves as staff).
  for (const m of src.matchAll(/\bfrom\s+(?:[\w"]+\.)?"?(\w+)"?/gi)) {
    const table = m[1] ?? "";
    const selfWrite = policies.some(
      (w) =>
        w.table === table &&
        w.cmd !== "SELECT" &&
        w.cmd !== "DELETE" &&
        !staffOnlyGate(w.withCheck ?? w.qual),
    );
    if (selfWrite) return false;
  }
  if (!/^(boolean|bool)$/i.test(g.returns.trim())) return false;
  if (
    /\b(insert|update|delete|truncate|merge|execute|perform|copy|create|alter|drop|grant|revoke)\b/i.test(
      src,
    )
  )
    return false;
  const quoted = [...src.matchAll(/'([^']*)'/g)].map((q) => q[1] ?? "");
  const onlyStaff = quoted.every((q) => q === "" || STAFF_ROLE.test(q));
  const namesStaff = quoted.some((q) => STAFF_ROLE.test(q));
  const callerRow = /auth\.uid\(\)/.test(src);
  if (!callerRow || !onlyStaff) return false;
  if (
    /\bfrom\s+([\w."]*\.)?"?(\w+_)?(admins|administrators|admin_users|staff|staff_members|moderators)"?(\s|$)/i.test(
      src,
    )
  )
    return true;
  if (/\bfrom\s+([\w."]*\.)?"?\w*(role|member|permission)\w*/i.test(src)) return namesStaff;
  return (
    /\bwhere\b[^;]*?[\w.]+\s*=\s*\(?\s*(select\s+)?auth\.uid\(\)/is.test(src) &&
    /\w*(role|type)\w*/i.test(src) &&
    namesStaff
  );
}

/** A rule gate that only staff pass: a known form, or one call to a checked staff helper. */
export function staffGateWith(
  expr: string | null,
  functions: readonly FnText[],
  policies: readonly PolicyInfo[] = [],
): boolean {
  if (staffOnlyGate(expr)) return true;
  const e = (expr ?? "").trim();
  const m = /^\(?\s*(select\s+)?([\w.]+)\s*\(\s*(auth\.uid\(\)\s*)?\)\s*(as\s+\w+\s*)?\)?$/i.exec(
    e,
  );
  const name = m?.[2]?.split(".").pop();
  const g = name ? functions.find((x) => x.name === name) : undefined;
  return !!g && staffHelper(g, policies);
}

/**
 * The function's first step refuses everyone but staff: `if not is_admin() then raise …` (or
 * `has_role(auth.uid(), 'admin')`, or an EXISTS check on a roles table), with nothing written
 * before it. A helper it calls must be a yes/no function that only reads a roles table.
 */
export function refusesNonStaff(
  body: string,
  functions: readonly { name: string; returns: string; source: string }[],
  policies: readonly PolicyInfo[] = [],
): boolean {
  const start = /\bbegin\b/i.exec(body);
  if (!start) return false;
  const after = body.slice(start.index + 5);
  const m =
    /^\s*if\s+not\s+([^;]*?)\s+then\s+raise\b(?!\s+(notice|warning|info|log|debug)\b)/is.exec(
      after,
    );
  const cond = m?.[1];
  if (!cond) return false;
  const gate = cond.trim().replace(/^\((.*)\)$/s, "$1");
  // A known staff gate, or a single call to a helper (checked below) handed nothing or the caller.
  const singleCall =
    /^\(?\s*(select\s+)?[\w.]+\s*\(\s*(auth\.uid\(\)\s*(,\s*'[^']*'(::[\w.]+)?\s*)?)?\)\s*\)?$/i.test(
      gate,
    );
  if (!staffOnlyGate(gate) && !singleCall) return false;
  // A role named in the check must be a staff role, not one every member has.
  const roles = [...gate.matchAll(/'([^']*)'/g)].map((r) => r[1] ?? "");
  if (roles.some((r) => !STAFF_ROLE.test(r))) return false;
  const calls = [...gate.matchAll(/([\w.]+)\s*\(/g)]
    .map((c) => (c[1] ?? "").split(".").pop() ?? "")
    .filter((n) => !/^(auth|exists|select|coalesce)$/i.test(n) && n !== "uid" && n !== "jwt");
  return calls.every((name) => {
    const g = functions.find((x) => x.name === name);
    return !!g && staffHelper(g, policies);
  });
}

/** Tables a function body reads from (FROM and JOIN targets in the public schema). */
function tablesRead(body: string): string[] {
  return [
    ...new Set(
      [...body.matchAll(/\b(?:from|join)\s+(?:public\.)?"?([a-z_][\w]*)"?/gi)].map((m) =>
        (m[1] ?? "").toLowerCase(),
      ),
    ),
  ];
}

/**
 * Every table the body reads can be read in full by every role that can call the function: its
 * rule for reading says `true` for that role (or row security is off) and the role may select.
 */
async function onlyReadsOpenTables(
  schema: Schema,
  body: string,
  callers: { anon: boolean; authenticated: boolean },
): Promise<boolean> {
  const roles = [
    ...(callers.anon ? ["anon"] : []),
    ...(callers.authenticated ? ["authenticated"] : []),
  ];
  const tables = tablesRead(body);
  if (!tables.length || !roles.length) return false;
  // A comma list of tables (`from a, b`) hides every table after the first from tablesRead.
  if (
    /\bfrom\s+(?:public\.)?"?\w+"?(?:\s+(?:as\s+)?(?!where\b|join\b|left\b|inner\b)\w+)?\s*,/i.test(
      body,
    )
  )
    return false;
  for (const name of tables) {
    const t = schema.tables.find((x) => x.schema === "public" && x.name === name);
    if (!t) return false;
    for (const role of roles) {
      // Only a severity downgrade hangs on this: if it can't be answered, keep the stronger one.
      const readable = await schema.tablePrivilege(role, name, "SELECT").catch(() => false);
      if (!readable) return false;
      if (!t.rls) continue;
      const open = schema.policies.some(
        (p) =>
          p.schema === "public" &&
          p.table === name &&
          p.permissive &&
          (p.cmd === "SELECT" || p.cmd === "ALL") &&
          (p.roles.includes(role) || p.roles.includes("public")) &&
          norm(p.qual) === "true",
      );
      // A restrictive rule (published rows only) hides rows the function would still read.
      const restricted = schema.policies.some(
        (p) =>
          p.schema === "public" &&
          p.table === name &&
          !p.permissive &&
          (p.cmd === "SELECT" || p.cmd === "ALL") &&
          (p.roles.includes(role) || p.roles.includes("public")),
      );
      if (!open || restricted) return false;
    }
  }
  return true;
}

const CALLER_ID = String.raw`\(?\s*(?:select\s+)?auth\.uid\(\)\s*\)?`;
const CALLER_EMAIL = String.raw`\(?\s*(?:select\s+)?auth\.(?:jwt\(\)\s*->>\s*'email'|email\(\))\s*\)?`;

/**
 * One condition that is exactly "this row is the caller's": `[table.]owner = auth.uid()` or
 * `[table.]email_column = the login email`, either way round, on a column of the table written.
 */
export function callerCondition(text: string, t: TableInfo, owners: readonly string[]): boolean {
  const c = stripOuter(text.trim());
  const col = String.raw`(?:(?:public\.)?"?${t.name}"?\.)?"?(\w+)"?`;
  const id =
    new RegExp(`^${col}\\s*=\\s*${CALLER_ID}$`, "i").exec(c) ??
    new RegExp(`^${CALLER_ID}\\s*=\\s*${col}$`, "i").exec(c);
  if (id) return owners.includes((id[1] ?? "").toLowerCase());
  const email =
    new RegExp(`^${col}\\s*=\\s*${CALLER_EMAIL}$`, "i").exec(c) ??
    new RegExp(`^${CALLER_EMAIL}\\s*=\\s*${col}$`, "i").exec(c);
  const name = (email?.[1] ?? "").toLowerCase();
  return /email/.test(name) && t.columns.some((x) => x.name.toLowerCase() === name);
}

/** Where a top-level keyword starts in a statement (outside brackets and quotes), or -1. */
function topLevelIndex(st: string, word: string): number {
  let depth = 0;
  let quote = false;
  const re = new RegExp(`^${word}\\b`, "i");
  for (let i = 0; i < st.length; i++) {
    const ch = st[i];
    if (ch === "'") quote = !quote;
    if (quote) continue;
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (depth === 0 && /\W/.test(st[i - 1] ?? " ") && re.test(st.slice(i))) return i;
  }
  return -1;
}

/** A list split at its top-level commas (outside brackets and quotes). */
function splitCommas(t: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = false;
  let start = 0;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === "'") quote = !quote;
    if (quote) continue;
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      out.push(t.slice(start, i));
      start = i + 1;
    }
  }
  out.push(t.slice(start));
  return out;
}

/** Tables that grant powers: writing your own row into them makes you staff. */
const POWER_TABLE = /admin|role|staff|member|permission|moderator|owner/i;

/**
 * Every write in the body is an insert, update or delete pinned to the caller, and none of them
 * can raise the caller's powers:
 * - updates and deletes have a top-level WHERE with an AND part whose every OR branch is exactly
 *   "this row is the caller's" on the table written, and updates change no owner or protected
 *   column;
 * - inserts list their columns, put auth.uid() (or the login email) into an owner (or email)
 *   column, set no protected column, read no other table, and don't write to a roles table.
 * Any other write word (truncate, perform, grant, create, ...) or a shape this doesn't read
 * (`delete … using`, `update … from`, `on conflict … do update`) means it isn't low.
 */
function writesBoundToCaller(
  schema: Schema,
  body: string,
  isProtected: (table: string, col: string) => boolean,
): boolean {
  const words = [
    ...body.matchAll(
      /\b(insert|update|delete|truncate|merge|execute|perform|copy|create|alter|drop|grant|revoke|call)\b/gi,
    ),
  ];
  if (!words.length) return false;
  for (const w of words) {
    const word = (w[1] ?? "").toLowerCase();
    if (!["insert", "update", "delete"].includes(word)) return false;
    const st = body
      .slice(w.index, body.indexOf(";", w.index) === -1 ? undefined : body.indexOf(";", w.index))
      .trim();
    const target =
      /^(?:insert\s+into|update|delete\s+from)\s+(?:only\s+)?(?:public\.)?"?(\w+)"?/i.exec(st)?.[1];
    const t = target
      ? schema.tables.find((x) => x.schema === "public" && x.name === target)
      : undefined;
    if (!t) return false;
    const owners = [
      ...ownerColumns(t),
      ...t.primaryKey.filter((k) =>
        t.foreignKeys.some((fk) => fk.refTable === "users" && fk.columns.includes(k)),
      ),
    ].map((c) => c.toLowerCase());
    if (word === "insert") {
      if (POWER_TABLE.test(t.name) || /\bselect\b|\bon\s+conflict\b/i.test(st)) return false;
      const m =
        /^insert\s+into\s+[\w."]+\s*\(([^()]*)\)\s*values\s*\(([\s\S]*)\)\s*(returning\b[\s\S]*)?$/i.exec(
          st,
        );
      if (!m) return false;
      const cols = (m[1] ?? "").split(",").map((x) => x.trim().replace(/"/g, "").toLowerCase());
      const vals = splitCommas(m[2] ?? "");
      if (cols.length !== vals.length || cols.some((c) => isProtected(t.name, c))) return false;
      const pinned = cols.some((c, i) => {
        const v = stripOuter((vals[i] ?? "").trim());
        return (
          (owners.includes(c) && new RegExp(`^${CALLER_ID}$`, "i").test(v)) ||
          (/email/.test(c) && new RegExp(`^${CALLER_EMAIL}$`, "i").test(v))
        );
      });
      if (!pinned) return false;
      continue;
    }
    if (/^delete\b/i.test(st) && topLevelIndex(st, "using") !== -1) return false;
    const whereAt = topLevelIndex(st, "where");
    if (whereAt === -1) return false;
    if (word === "update") {
      const setAt = topLevelIndex(st, "set");
      if (setAt === -1 || topLevelIndex(st, "from") !== -1) return false;
      const assigned = splitCommas(st.slice(setAt + 3, whereAt)).map((a) =>
        (/^\s*"?(\w+)"?\s*=/.exec(a)?.[1] ?? "*").toLowerCase(),
      );
      if (assigned.some((c) => c === "*" || owners.includes(c) || isProtected(t.name, c)))
        return false;
    }
    const where = st.slice(whereAt + 5).replace(/\breturning\b[\s\S]*$/i, "");
    const bound = splitTop(where, "AND").some((part) =>
      splitTop(stripOuter(part.trim()), "OR").every((branch) => callerCondition(branch, t, owners)),
    );
    if (!bound) return false;
  }
  return true;
}

export const data05: Check = {
  id: "DATA-05",
  async run(ctx) {
    const schema = await ctx.schema();
    if (!schema) return [];
    const c = copyFor("DATA-05");
    const out: Finding[] = [];
    const listed = ctx.profile.protectedColumns;
    const isProtected = (table: string, col: string) =>
      PROTECTED_COLUMNS.has(col) || listed.includes(`${table}.${col}`);
    const sensitiveNames = publicTables(schema)
      .filter((t) => isSensitive(ctx, t))
      .map((t) => t.name);
    const touchesSensitive = (src: string) =>
      sensitiveNames.some((n) => new RegExp(`\\b${n}\\b`).test(src));
    // Yes/no helpers whose migration didn't apply (their tables were made in the dashboard): read
    // from the migration text instead, and checked by the same rules.
    const unapplied = helpersInMigrations(
      ctx.discovered.supabase.migrations.map((m) => ctx.text(m) ?? ""),
    ).filter((h) => !schema.functions.some((g) => g.name === h.name));

    for (const f of schema.functions.filter(
      (x) =>
        x.securityDefiner &&
        (x.executableBy.anon || x.executableBy.authenticated) &&
        // Trigger functions can't be called directly: Postgres runs them only as triggers.
        !/^(trigger|event_trigger)$/i.test(x.returns.trim()),
    )) {
      // Filters by the caller directly, or through another approved helper that does.
      const callerHelpers = schema.functions.filter(
        (g) =>
          g.name !== f.name &&
          ctx.profile.intentionalDefinerFunctions.includes(g.name) &&
          /auth\.uid\(\)/.test(g.source),
      );
      const filtersCaller =
        /auth\.uid\(\)/.test(f.source) ||
        callerHelpers.some((g) => new RegExp(`\\b${g.name}\\s*\\(`).test(f.source));
      const fixedPath = f.config.some((c2) => /^search_path=(""|''|)$/.test(c2.replace(/\s/g, "")));
      if (filtersCaller && fixedPath && ctx.profile.intentionalDefinerFunctions.includes(f.name))
        continue;
      const st = locateStatement(
        schema.statements,
        new RegExp(`create\\s+(or\\s+replace\\s+)?function\\s+${sqlName(f.name)}\\s*\\(`, "i"),
      );
      const body = f.source.replace(/--[^\n]*|\/\*[^]*?\*\//g, "");
      const writes =
        /\b(insert|update|delete|truncate|merge|execute|perform|copy|create|alter|drop|grant|revoke)\b/i.test(
          body,
        );
      // A read-only role check of the kind Supabase documents for use inside rules: it takes a user
      // ID (and a role) or nothing, reads a roles or members table, and answers yes or no (or the
      // role). It can reveal little more than that. A yes/no function over free text (an invite
      // code, an email) is an oracle visitors can guess with, so it doesn't count.
      const args = f.args.trim() ? f.args.split(",").map((a) => a.trim()) : [];
      const roleAnswer =
        f.volatility !== "v" &&
        !writes &&
        /^(boolean|bool|[\w.]*role[\w.]*)$/i.test(f.returns.trim()) &&
        args.length <= 2 &&
        (args.length === 0 || /\buuid$/i.test(args[0] ?? "")) &&
        (args.length < 2 || /role|text|character varying/i.test(args[1] ?? "")) &&
        /\bfrom\s+([\w."]*\.)?"?\w*(role|admin|member|permission|staff)\w*/i.test(body);
      // Limited to the caller: it refuses anyone else (`if p_user <> auth.uid() then raise`), or,
      // for a read-only function, its WHERE filters on the caller. Assignments (`v := auth.uid()`,
      // `set updated_by = auth.uid()`) prove nothing, and a function that runs dynamic SQL never counts.
      const noAssign = body.replace(/:=\s*\(?\s*(select\s+)?auth\.uid\(\)/gi, ":= x");
      const refusesOthers =
        /\bif\b[^;]*?((<>|!=|is\s+distinct\s+from)\s*\(?\s*(select\s+)?auth\.uid\(\)|auth\.uid\(\)\s*(<>|!=|is\s+distinct\s+from))[^;]*?\bthen\s+raise\b(?!\s+(notice|warning|info|log|debug)\b)/is.test(
          noAssign,
        );
      // Or it loads the caller's own row first and stops if there isn't one.
      const loadsOwnOrStops =
        /\bwhere\b[^;]*?[\w.]+\s*(?<![<>!:])=\s*\(?\s*(select\s+)?auth\.uid\(\)[^;]*;\s*if\s+not\s+found\s+then\s+raise\b(?!\s+(notice|warning|info|log|debug)\b)/is.test(
          noAssign,
        );
      const readsOnlyOwn =
        !writes &&
        /\bwhere\b[^;]*?[\w.]+\s*(?<![<>!:])=\s*\(?\s*(select\s+)?auth\.uid\(\)/is.test(noAssign);
      const callerOnly =
        !/\bexecute\b/i.test(body) && (refusesOthers || loadsOwnOrStops || readsOnlyOwn);
      // Or it starts by refusing anyone who isn't staff (`if not is_admin() then raise`), before
      // doing anything else, through a role check that only reads a roles table.
      const staffOnly =
        !/\bexecute\b/i.test(body) &&
        refusesNonStaff(body, [...schema.functions, ...unapplied], schema.policies);
      // A read-only yes/no answer about a user ID (has this user finished onboarding?): it reveals
      // one fact per ID and takes no free text, so it can't be used to search.
      // Stable or immutable, calling no other function (a call could write), and not answering
      // questions about a sensitive table for visitors (has_positive_test(uuid) is a leak).
      const callsOther = [...body.matchAll(/\b([a-z_][\w.]*)\s*\(/gi)].some(
        (m) =>
          !/^(exists|count|coalesce|array_length|cardinality|lower|upper|btrim|trim|length|now|nullif|greatest|least|auth\.uid|auth\.role|select|in|not|and|or|values|jsonb?_\w+|to_jsonb?)$/i.test(
            m[1] ?? "",
          ),
      );
      const yesNoAboutUser =
        f.volatility !== "v" &&
        !callsOther &&
        !(f.executableBy.anon && touchesSensitive(f.source)) &&
        !writes &&
        !/\bexecute\b/i.test(body) &&
        /^(boolean|bool)$/i.test(f.returns.trim()) &&
        args.length > 0 &&
        args.every((a) => /\buuid(\s+default\b.*)?$/i.test(a));
      // A yes/no helper that only reads tables everyone who can call it can already read in full:
      // it reveals nothing the rules hide.
      const readsOnlyReadable =
        !writes &&
        !/\bexecute\b/i.test(body) &&
        !callsOther &&
        /^(boolean|bool)$/i.test(f.returns.trim()) &&
        (await onlyReadsOpenTables(schema, body, f.executableBy));
      // Every write is pinned to the caller on an owner column (auth.uid()) or an email column
      // (the login email), and it returns no rows.
      const writesOnlyOwn =
        writes &&
        !/\bexecute\b/i.test(body) &&
        // A function that returns something may only return what it learnt from its own write
        // (no reads at all); one that returns nothing can't leak through its answer.
        (/^void$/i.test(f.returns.trim()) ||
          (/^(boolean|bool|integer|int|int4|bigint|int8)$/i.test(f.returns.trim()) &&
            !/\b(select|exists)\b/i.test(body))) &&
        writesBoundToCaller(schema, body, isProtected);
      const low =
        roleAnswer ||
        callerOnly ||
        staffOnly ||
        yesNoAboutUser ||
        readsOnlyReadable ||
        writesOnlyOwn;
      const raise = !low && f.executableBy.anon && touchesSensitive(f.source);
      out.push(
        makeFinding(ctx, {
          checkId: "DATA-05",
          pack: PACK,
          tracks: ["TT-02"],
          ...where(st, ctx),
          anchor: `function:${f.name}(${f.args})`,
          title: c.says(""),
          question: DATA_ASK.definer(f.name, f.executableBy.anon),
          explanation: c.explain(
            DATA_EXPLAIN.definer(f.name, f.executableBy.anon, fixedPath, filtersCaller),
          ),
          evidence: firstLine(st, `function ${f.name}`),
          ...(raise
            ? {
                severity: "critical" as const,
                severityReason: DATA_SEVERITY.definerCritical,
              }
            : low
              ? {
                  severity: "low" as const,
                  severityReason: roleAnswer
                    ? DATA_SEVERITY.definerRoleAnswer
                    : callerOnly || writesOnlyOwn
                      ? DATA_SEVERITY.definerCallerOnly
                      : staffOnly
                        ? DATA_SEVERITY.definerStaffOnly
                        : readsOnlyReadable
                          ? DATA_SEVERITY.definerReadsOpen
                          : DATA_SEVERITY.definerYesNo,
                }
              : {}),
          exposure: f.executableBy.anon ? "public" : "authenticated",
          touches: touchesSensitive(f.source) ? ["personal-data"] : [],
        }),
      );
    }
    const rlsTables = new Set(
      publicTables(schema)
        .filter((t) => t.rls)
        .map((t) => t.name),
    );
    for (const v of schema.views) {
      if (v.securityInvoker && !v.materialized) continue;
      const over = [...rlsTables].filter((n) => new RegExp(`\\b${n}\\b`).test(v.definition));
      if (!over.length) continue;
      if (
        !(await schema.tablePrivilege("anon", v.name, "SELECT")) &&
        !(await schema.tablePrivilege("authenticated", v.name, "SELECT"))
      )
        continue;
      const st = locateStatement(
        schema.statements,
        new RegExp(
          `create\\s+(or\\s+replace\\s+)?(materialized\\s+)?view\\s+${sqlName(v.name)}`,
          "i",
        ),
      );
      const anonView = await schema.tablePrivilege("anon", v.name, "SELECT");
      out.push(
        makeFinding(ctx, {
          checkId: "DATA-05",
          pack: PACK,
          tracks: ["TT-02"],
          ...where(st, ctx),
          anchor: `view:${v.name}`,
          title: c.says(""),
          question: DATA_ASK.view(v.name, anonView, over),
          explanation: c.explain(DATA_EXPLAIN.view(v.name, v.materialized, over)),
          evidence: firstLine(st, `view ${v.name}`),
          exposure: anonView ? "public" : "authenticated",
          ...(anonView && over.some((n) => sensitiveNames.includes(n))
            ? { severity: "critical" as const, severityReason: DATA_SEVERITY.viewCritical }
            : {}),
          touches: over.some((n) => sensitiveNames.includes(n)) ? ["personal-data"] : [],
        }),
      );
    }
    return askOwner(out, schema);
  },
};

// ---------- DATA-06 ----------

const TENANT =
  /^(tenant_id|org_id|organization_id|organisation_id|team_id|workspace_id|company_id|account_id)$/;
const SEARCH_OPS = new Set([
  "ilike",
  "like",
  "gte",
  "gt",
  "lte",
  "lt",
  "range",
  "textSearch",
  "or",
  "filter",
  "match",
]);

export const data06: Check = {
  id: "DATA-06",
  async run(ctx) {
    const schema = await ctx.schema();
    if (!schema) return [];
    const c = copyFor("DATA-06");
    const code = ctx.code();
    const searched = new Set<string>();
    for (const [path, sf] of code.files) {
      for (const ch of supabaseChains(path, sf))
        if (ch.kind === "table" && ch.target && ch.ops.some((o) => SEARCH_OPS.has(o.name)))
          searched.add(ch.target);
    }
    const out: Finding[] = [];
    for (const t of publicTables(schema).filter((x) => x.rls)) {
      const tenant = t.columns.map((col) => col.name).find((n) => TENANT.test(n));
      const listed = ctx.profile.multiTenantTables.includes(t.name);
      if (
        !tenant ||
        (!listed &&
          !schema.policies.some((p) => p.table === t.name && (p.qual ?? "").includes(tenant)))
      )
        continue;
      if (!searched.has(t.name)) continue;
      const policies = schema.policies.filter(
        (p) => p.schema === "public" && p.table === t.name && p.cmd !== "INSERT",
      );
      // A correlated join: the policy's subquery refers back to the outer row ("team_notes.team_id").
      const correlated = policies.filter(
        (p) =>
          /\b(EXISTS|IN)\s*\(\s*SELECT/i.test(p.qual ?? "") &&
          new RegExp(`\\b${t.name}\\.${tenant}\\b`).test(p.qual ?? ""),
      );
      if (!correlated.length) continue;
      const leading = schema.indexes.some((ix) => ix.table === t.name && ix.columns[0] === tenant);
      if (leading) continue;
      const st = correlated[0]
        ? policyStatement(schema, correlated[0])
        : tableStatement(schema, t.name);
      out.push(
        makeFinding(ctx, {
          checkId: "DATA-06",
          pack: PACK,
          tracks: ["TT-07"],
          ...where(st, ctx),
          anchor: `table:${t.name}`,
          subject: t.name,
          title: c.says(""),
          explanation: c.explain(t.name),
          evidence: firstLine(st, `${t.name} policy`),
          confidence: "likely",
          exposure: "authenticated",
          touches: isSensitive(ctx, t) ? ["personal-data"] : [],
        }),
      );
    }
    return askOwner(out, schema);
  },
};

// ---------- DATA-07 ----------

/**
 * Realtime is open when there's no rule on realtime.messages, or when any permissive rule lets
 * every signed-in user receive (select) or send (insert) without checking the topic.
 */
function realtimeOpen(policies: readonly PolicyInfo[], only?: "read"): boolean {
  if (!policies.length) return true;
  const open = (e: string | null) => e !== null && (norm(e) === "true" || loginOnly(e));
  return policies.some(
    (p) =>
      p.permissive &&
      (((p.cmd === "SELECT" || p.cmd === "ALL") && open(p.qual)) ||
        (only !== "read" &&
          (p.cmd === "INSERT" || p.cmd === "ALL") &&
          open(p.withCheck ?? (p.cmd === "ALL" ? p.qual : null)))),
  );
}

const ID_TOPIC =
  /^(room|chat|game|user|doc|document|channel|thread|conversation|match|lobby|board|team|org)[:._-]/i;

function topicMatches(pattern: string, topic: string): boolean {
  const re = new RegExp(
    `^${pattern
      .split("*")
      .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*")}$`,
  );
  return re.test(topic);
}

/** `supabase.channel(…).on("postgres_changes", …)…`, with no broadcast, presence, send or track. */
function onlyDatabaseChanges(channelCall: CallExpression): boolean {
  const kinds: string[] = [];
  let node: Node = channelCall;
  for (;;) {
    const access = node.getParent();
    if (!access || !Node.isPropertyAccessExpression(access)) break;
    const next = access.getParent();
    if (!next || !Node.isCallExpression(next)) break;
    const name = access.getName();
    if (name === "send" || name === "track") return false;
    if (name === "on") {
      const first = next.getArguments()[0];
      kinds.push(
        first && (Node.isStringLiteral(first) || Node.isNoSubstitutionTemplateLiteral(first))
          ? first.getLiteralValue()
          : "?",
      );
    }
    node = next;
  }
  if (!kinds.length || !kinds.every((k) => k === "postgres_changes")) return false;
  // Options that set up presence or broadcast, or the channel kept in a variable and used for
  // presence or broadcast anywhere in the file, make it a Broadcast or Presence channel after all.
  const opts = channelCall.getArguments()[1]?.getText() ?? "";
  if (/presence|broadcast/i.test(opts)) return false;
  const decl = channelCall.getFirstAncestorByKind(SyntaxKind.VariableDeclaration);
  const assign = channelCall.getFirstAncestorByKind(SyntaxKind.BinaryExpression);
  const name =
    decl?.getName() ??
    (assign?.getOperatorToken().getText() === "=" ? assign.getLeft().getText() : undefined);
  if (name) {
    const text = channelCall.getSourceFile().getFullText();
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (
      new RegExp(
        `${esc}\\s*(\\?\\.|\\.)\\s*(send|track|untrack|presenceState)\\s*\\(|${esc}\\s*(\\?\\.|\\.)\\s*on\\(\\s*["'\`](broadcast|presence)`,
      ).test(text)
    )
      return false;
  }
  return true;
}

export const data07: Check = {
  id: "DATA-07",
  async run(ctx) {
    const code = ctx.code();
    const schema = await ctx.schema();
    const c = copyFor("DATA-07");
    const out: Finding[] = [];
    const messagePolicies =
      schema?.policies.filter((p) => p.schema === "realtime" && p.table === "messages") ?? [];
    for (const [path, sf] of code.files) {
      for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
        const callee = call.getExpression();
        if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== "channel") continue;
        // Supabase clients only: supabase.channel(…), client.channel(…), createClient().channel(…).
        if (
          !/supabase|client|realtime|db|sb\b/i.test(callee.getExpression().getText()) &&
          !code.packageImports.get(path)?.has("@supabase/supabase-js") &&
          !code.packageImports.get(path)?.has("@supabase/ssr")
        )
          continue;
        const [topicArg, opts] = call.getArguments();
        if (!topicArg) continue;
        // The topic as written: a literal, or a template's fixed start ("room:" in `room:${id}`).
        const topicText =
          Node.isStringLiteral(topicArg) || Node.isNoSubstitutionTemplateLiteral(topicArg)
            ? topicArg.getLiteralValue()
            : Node.isTemplateExpression(topicArg)
              ? `${topicArg.getHead().getLiteralText()}*`
              : null;
        if (topicText === null) continue;
        const declaredPublic = ctx.profile.publicChannels.some(
          (pc) =>
            topicMatches(pc.topic, topicText) ||
            topicMatches(pc.topic, topicText.replace(/\*$/, "x")),
        );
        if (declaredPublic) continue;
        // A channel that only listens for database changes (postgres_changes) isn't a Broadcast or
        // Presence channel: each change reaches a subscriber only if the table's own rules let them
        // read that row, which DATA-01 and DATA-02 check. Only a chain Himaya can see counts.
        if (onlyDatabaseChanges(call)) continue;
        const isPrivate = !!opts && /private\s*:\s*true/.test(opts.getText());
        const fromId = Node.isTemplateExpression(topicArg) && ID_TOPIC.test(topicText);
        let problem: string | null = null;
        if (!isPrivate && (fromId || ID_TOPIC.test(topicText))) problem = DATA_EXPLAIN.channelOpen;
        else if (isPrivate && realtimeOpen(messagePolicies)) {
          problem = DATA_EXPLAIN.channelNoRule;
        }
        if (!problem) continue;
        const line = call.getStartLineNumber();
        out.push(
          makeFinding(ctx, {
            checkId: "DATA-07",
            pack: PACK,
            tracks: ["TT-02"],
            file: path,
            line,
            anchor: `channel:${topicText}`,
            title: c.says(
              /chat|room|conversation|thread/i.test(topicText)
                ? "chats"
                : /game|match|lobby/i.test(topicText)
                  ? "games"
                  : "rooms",
            ),
            explanation: c.explain(DATA_EXPLAIN.channel(topicText.replace(/\*$/, "…"), problem)),
            evidence: (ctx.text(path) ?? "").split("\n")[line - 1] ?? "",
            exposure: "authenticated",
            touches: ["personal-data"],
            humanStep: c.humanStep?.("") ?? "",
          }),
        );
      }
    }
    // Triggers on sensitive tables that broadcast row changes to a channel no rule guards.
    if (schema) {
      const unguarded = realtimeOpen(messagePolicies, "read");
      for (const tr of schema.triggers.filter((x) => x.schema === "public")) {
        const fn = schema.functions.find((f) => f.name === tr.functionName);
        const t = schema.tables.find((x) => x.schema === "public" && x.name === tr.table);
        if (
          !fn ||
          !t ||
          !/realtime\.(broadcast_changes|send)\s*\(/i.test(fn.source) ||
          !isSensitive(ctx, t) ||
          !unguarded
        )
          continue;
        const st = locateStatement(
          schema.statements,
          new RegExp(`create\\s+(or\\s+replace\\s+)?trigger\\s+"?${tr.name}"?`, "i"),
        );
        out.push(
          makeFinding(ctx, {
            checkId: "DATA-07",
            pack: PACK,
            tracks: ["TT-02"],
            ...where(st, ctx),
            anchor: `trigger:${tr.table}:${tr.name}`,
            subject: tr.table,
            title: c.says("updates"),
            explanation: c.explain(DATA_EXPLAIN.broadcastTrigger(tr.table, fn.name)),
            evidence: firstLine(st, `trigger ${tr.name} on ${tr.table}`),
            exposure: "authenticated",
            touches: ["personal-data"],
            humanStep: c.humanStep?.("") ?? "",
          }),
        );
      }
    }
    return schema ? askOwner(out, schema) : out;
  },
};

export const DATA_CHECKS: Check[] = [data01, data02, data03, data04, data05, data06, data07];
