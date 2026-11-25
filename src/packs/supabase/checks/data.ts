/**
 * DATA-01 to DATA-07 (docs/CHECKS.md), read from the schema PGlite built from the migrations.
 * Every rule asks Postgres itself; nothing here parses SQL text to decide a finding.
 */
import { SyntaxKind, Node } from "ts-morph";
import type { Check } from "../../../engine/packs.js";
import type { ScanContext } from "../../../engine/context.js";
import type { Finding } from "../../../engine/finding.js";
import type { PolicyInfo, Schema, TableInfo } from "../../../engine/schema.js";
import { locateStatement, sqlName } from "../../../engine/schema.js";
import { makeFinding } from "../../../engine/make-finding.js";
import { supabaseChains } from "../../../engine/code.js";
import { copyFor } from "../../../copy/checks.js";
import {
  firstLine,
  isSensitive,
  loginOnly,
  norm,
  ownerColumns,
  pinsOwner,
  policyStatement,
  tableStatement,
  visitorRoles,
  where,
} from "../sql.js";

const PACK = "supabase";
const publicTables = (s: Schema) => s.tables.filter((t) => t.schema === "public");

function readable(table: string): string {
  return table.replace(/_/g, " ");
}

// ---------- DATA-01 ----------

export const data01: Check = {
  id: "DATA-01",
  async run(ctx) {
    const schema = await ctx.schema();
    if (!schema) return [];
    const c = copyFor("DATA-01");
    return publicTables(schema)
      .filter((t) => !t.rls)
      .map((t) => {
        const st = tableStatement(schema, t.name);
        const userColumns = t.columns.some((col) =>
          /^(user_id|email|phone|address)$/.test(col.name),
        );
        const declaredPublic = ctx.profile.publicTables.includes(t.name) && !userColumns;
        const sensitive = isSensitive(ctx, t);
        return makeFinding(ctx, {
          checkId: "DATA-01",
          pack: PACK,
          tracks: ["TT-02"],
          ...where(st, ctx),
          anchor: `table:${t.name}`,
          title: c.says(
            sensitive
              ? `every row of ${readable(t.name)}`
              : `and change the ${readable(t.name)} table`,
          ),
          explanation: c.explain(t.name),
          evidence: firstLine(st, `create table ${t.name}`),
          ...(declaredPublic
            ? {
                severity: "low" as const,
                severityReason: "Listed as a public table with no user-specific columns.",
              }
            : {}),
          exposure: "public",
          touches: sensitive ? ["personal-data"] : [],
        });
      });
  },
};

// ---------- DATA-02 ----------

type Reason = { rule: number; says: string; why: string; critical?: boolean };

function policyReasons(ctx: ScanContext, t: TableInfo, p: PolicyInfo): Reason[] {
  const reasons: Reason[] = [];
  const sensitive = isSensitive(ctx, t);
  const owners = ownerColumns(t);
  const name = readable(t.name);
  const visitors = visitorRoles(p);
  const writes = p.cmd !== "SELECT";
  const qualTrue = norm(p.qual) === "true";
  const checkTrue = norm(p.withCheck) === "true";

  const excusedSelect =
    p.cmd === "SELECT" &&
    (ctx.profile.publicTables.includes(t.name) ||
      (ctx.profile.sharedTables.includes(t.name) && !visitors));
  const publicWrite = p.cmd === "INSERT" && ctx.profile.publicWriteTables.includes(t.name);

  // Rule 1: everyone allowed.
  // For inserts the open part is the write check; for everything else it's which rows can be reached.
  const everyRow = p.cmd === "INSERT" ? checkTrue : qualTrue || (p.cmd === "ALL" && checkTrue);
  if (everyRow && !excusedSelect) {
    if (publicWrite) {
      reasons.push({
        rule: 1,
        says: `Anyone can add rows to ${name}.`,
        why: `This is meant to be public (a form), but nothing limits how often: add a rate limit (see HARD-02).`,
      });
    } else {
      const who = visitors ? "Anyone" : "Any logged-in user";
      const verb =
        p.cmd === "SELECT"
          ? "see"
          : p.cmd === "INSERT"
            ? "add to"
            : p.cmd === "DELETE"
              ? "delete"
              : "change";
      reasons.push({
        rule: 1,
        says: `${who} can ${verb} ${p.cmd === "ALL" ? "anything in" : "every row of"} ${name}.`,
        why: `The rule "${p.name}" on ${t.name} allows every row (${qualTrue ? "using (true)" : "with check (true)"}).`,
        critical: visitors && writes && sensitive,
      });
    }
  }
  // Rule 2: no role named, on a sensitive table.
  if (sensitive && p.roles.includes("public") && !reasons.some((r) => r.rule === 1)) {
    reasons.push({
      rule: 2,
      says: `A rule on ${name} also applies to visitors who aren't logged in.`,
      why: `The rule "${p.name}" names no role, so it applies to everyone, including visitors.`,
    });
  }
  // Rule 3: only checks that someone is logged in, on a sensitive table.
  if (
    sensitive &&
    !ctx.profile.sharedTables.includes(t.name) &&
    p.roles.includes("authenticated") &&
    !visitors &&
    loginOnly(p.qual) &&
    !qualTrue
  ) {
    reasons.push({
      rule: 3,
      says: `Any logged-in customer can see ${p.cmd === "SELECT" ? "every" : "and change every"} ${name} row.`,
      why: `The rule "${p.name}" only checks that someone is logged in, not that the row is theirs.`,
    });
  }
  // Rule 4: an owner's update can hand the row to someone else (the row is the owner's when
  // reached, but the changed row isn't checked to still be theirs).
  if (
    (p.cmd === "UPDATE" || p.cmd === "ALL") &&
    owners.length &&
    !reasons.some((r) => r.rule === 1) &&
    pinsOwner(p.qual, owners)
  ) {
    const effectiveCheck = p.withCheck ?? p.qual;
    if (!pinsOwner(effectiveCheck, owners)) {
      reasons.push({
        rule: 4,
        says: `A customer can move their ${name} into someone else's account.`,
        why: `The rule "${p.name}" doesn't check the changed row still belongs to the user (${p.withCheck === null ? "no write check" : `with check (${norm(p.withCheck)})`}).`,
      });
    }
  }
  // Rule 5: rules based on data users can edit.
  if (/user_metadata|raw_user_meta_data/.test(`${p.qual ?? ""} ${p.withCheck ?? ""}`)) {
    reasons.push({
      rule: 5,
      says: `Anyone can give themselves access to ${name}.`,
      why: `The rule "${p.name}" trusts user_metadata, which every user can change themselves.`,
    });
  }
  return reasons;
}

export const data02: Check = {
  id: "DATA-02",
  async run(ctx) {
    const schema = await ctx.schema();
    if (!schema) return [];
    const c = copyFor("DATA-02");
    const tables = new Map(publicTables(schema).map((t) => [t.name, t] as const));
    const out: Finding[] = [];
    for (const p of schema.policies.filter((x) => x.schema === "public")) {
      const t = tables.get(p.table);
      if (!t || !t.rls) continue;
      const reasons = policyReasons(ctx, t, p);
      const first = reasons[0];
      if (!first) continue;
      const st = policyStatement(schema, p);
      const publicWrite =
        first.rule === 1 && p.cmd === "INSERT" && ctx.profile.publicWriteTables.includes(t.name);
      out.push(
        makeFinding(ctx, {
          checkId: "DATA-02",
          pack: PACK,
          tracks: ["TT-02"],
          ...where(st, ctx),
          anchor: `policy:${p.table}:${p.name}`,
          title: c.says(first.says),
          explanation: c.explain(reasons.map((r) => r.why).join(" ")),
          evidence: firstLine(st, `policy "${p.name}" on ${p.table}`),
          ...(publicWrite
            ? {
                severity: "medium" as const,
                severityReason:
                  "A public form table: the risk is abuse, so rate limiting matters most.",
              }
            : reasons.some((r) => r.critical)
              ? {
                  severity: "critical" as const,
                  severityReason: "Visitors can change a sensitive table.",
                }
              : {}),
          exposure: visitorRoles(p) ? "public" : "authenticated",
          touches: isSensitive(ctx, t) ? ["personal-data"] : [],
        }),
      );
    }
    return out;
  },
};

// ---------- DATA-03 ----------

const PRIVATE_BUCKET =
  /invoice|receipt|document|docs|kyc|(^|[-_])ids?([-_]|$)|identity|passport|private|user|upload|scan|medical|report|contract|statement|payslip|attachment/i;
const PUBLIC_BUCKET =
  /^(products?|public|images?|assets|banners?|static|media|marketing|logos?|thumbnails?)$/i;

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
    return schema.buckets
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
          title: c.says(readable(b.id)),
          explanation: c.explain(b.id),
          evidence: firstLine(st, `bucket ${b.id} (public)`),
          exposure: "public",
          touches: ["personal-data"],
        });
      });
  },
};

// ---------- DATA-04 ----------

const PROTECTED = new Set([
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

export const data04: Check = {
  id: "DATA-04",
  async run(ctx) {
    const schema = await ctx.schema();
    if (!schema) return [];
    const c = copyFor("DATA-04");
    const out: Finding[] = [];
    const listed = ctx.profile.protectedColumns.map((pc) => pc.split(".")) as [string, string][];
    for (const t of publicTables(schema).filter((x) => x.rls)) {
      const cols = t.columns
        .map((col) => col.name)
        .filter(
          (col) => PROTECTED.has(col) || listed.some(([tt, cc]) => tt === t.name && cc === col),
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
      const ownerUpdates = schema.policies.filter(
        (p) =>
          p.schema === "public" &&
          p.table === t.name &&
          (p.cmd === "UPDATE" || p.cmd === "ALL") &&
          (p.roles.includes("authenticated") || p.roles.includes("public")) &&
          (pinsOwner(p.qual, owners) || norm(p.qual) === "true"),
      );
      if (!ownerUpdates.length) continue;
      const triggers = schema.triggers.filter(
        (tr) => tr.table === t.name && /BEFORE UPDATE/i.test(tr.definition),
      );
      const guarded = (col: string) =>
        triggers.some((tr) =>
          schema.functions.find((f) => f.name === tr.functionName)?.source.includes(col),
        ) || ownerUpdates.every((p) => new RegExp(`\\b${col}\\b`).test(p.withCheck ?? ""));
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
          title: open.some((col) => /admin|role|staff/.test(col))
            ? c.says("")
            : `Any customer can change their own ${open.join(", ")}.`,
          explanation: c.explain(
            `Users can update their own ${t.name} row, and nothing stops them changing ${open.join(", ")}.`,
          ),
          evidence: firstLine(st, `${t.name}: ${open.join(", ")}`),
          exposure: "authenticated",
          touches: money ? ["auth", "payments"] : ["auth"],
        }),
      );
    }
    return out;
  },
};

// ---------- DATA-05 ----------

export const data05: Check = {
  id: "DATA-05",
  async run(ctx) {
    const schema = await ctx.schema();
    if (!schema) return [];
    const c = copyFor("DATA-05");
    const out: Finding[] = [];
    const sensitiveNames = publicTables(schema)
      .filter((t) => isSensitive(ctx, t))
      .map((t) => t.name);
    const touchesSensitive = (src: string) =>
      sensitiveNames.some((n) => new RegExp(`\\b${n}\\b`).test(src));

    for (const f of schema.functions.filter(
      (x) => x.securityDefiner && (x.executableBy.anon || x.executableBy.authenticated),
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
      const raise = f.executableBy.anon && touchesSensitive(f.source);
      out.push(
        makeFinding(ctx, {
          checkId: "DATA-05",
          pack: PACK,
          tracks: ["TT-02"],
          ...where(st, ctx),
          anchor: `function:${f.name}(${f.args})`,
          title: c.says(""),
          explanation: c.explain(
            `The function ${f.name}() runs with its owner's rights (security definer), ${f.executableBy.anon ? "anyone" : "any logged-in user"} can call it${fixedPath ? "" : ", its search path isn't fixed"}${filtersCaller ? "" : ", and it doesn't limit results to the caller"}.`,
          ),
          evidence: firstLine(st, `function ${f.name}`),
          ...(raise
            ? {
                severity: "critical" as const,
                severityReason: "Visitors can call it, and it reads or writes a sensitive table.",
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
      out.push(
        makeFinding(ctx, {
          checkId: "DATA-05",
          pack: PACK,
          tracks: ["TT-02"],
          ...where(st, ctx),
          anchor: `view:${v.name}`,
          title: c.says(""),
          explanation: c.explain(
            `The ${v.materialized ? "materialized view" : "view"} ${v.name} reads ${over.join(", ")} with its owner's rights, so row security on ${over.length === 1 ? "that table" : "those tables"} doesn't apply.`,
          ),
          evidence: firstLine(st, `view ${v.name}`),
          exposure: (await schema.tablePrivilege("anon", v.name, "SELECT"))
            ? "public"
            : "authenticated",
          touches: over.some((n) => sensitiveNames.includes(n)) ? ["personal-data"] : [],
        }),
      );
    }
    return out;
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
          title: c.says(""),
          explanation: c.explain(t.name),
          evidence: firstLine(st, `${t.name} policy`),
          confidence: "likely",
          exposure: "authenticated",
          touches: isSensitive(ctx, t) ? ["personal-data"] : [],
        }),
      );
    }
    return out;
  },
};

// ---------- DATA-07 ----------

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
        const isPrivate = !!opts && /private\s*:\s*true/.test(opts.getText());
        const fromId = Node.isTemplateExpression(topicArg) && ID_TOPIC.test(topicText);
        let problem: string | null = null;
        if (!isPrivate && (fromId || ID_TOPIC.test(topicText)))
          problem = "opened without private: true";
        else if (
          isPrivate &&
          (!messagePolicies.length ||
            messagePolicies.every((p) => norm(p.qual) === "true" || loginOnly(p.qual)))
        ) {
          problem = "private, but no rule on realtime.messages checks who may join";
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
            explanation: c.explain(
              `The live channel "${topicText.replace(/\*$/, "…")}" is ${problem}.`,
            ),
            evidence: (ctx.text(path) ?? "").split("\n")[line - 1] ?? "",
            exposure: "authenticated",
            touches: ["personal-data"],
            humanStep: c.humanStep?.("") ?? "",
          }),
        );
      }
    }
    return out;
  },
};

export const DATA_CHECKS: Check[] = [data01, data02, data03, data04, data05, data06, data07];
