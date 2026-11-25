/**
 * Checks the owner's promises during a scan (docs/PROMISES.md) and merges broken ones into the
 * findings that share their cause. Scans never run project code: database promises run in PGlite,
 * code promises reuse the static detectors.
 */
import type { ScanContext } from "../engine/context.js";
import type { Exposure, Finding } from "../engine/finding.js";
import type { Schema } from "../engine/schema.js";
import { untrusted } from "../engine/finding.js";
import { CODE_KINDS, DATABASE_KINDS, parsePromises, type PromiseSpec } from "./schema.js";
import { readBack } from "./readback.js";
import { checkDatabasePromise } from "./db.js";
import { checkCodePromise } from "./code.js";

export type PromiseStatus = "kept" | "broken" | "cant-check" | "not-yet";

export type PromiseResult = {
  id: string;
  kind: PromiseSpec["kind"];
  status: PromiseStatus;
  cases: number;
  readBack: string;
  firstFailure?: string;
  reason?: string;
  exposure?: Exposure;
  /** Table or bucket, for merging and ranking. */
  subject?: string;
  /** Findings this broken promise was merged into (finding IDs). */
  mergedInto: string[];
  /** How long the promise's check took, in milliseconds. */
  ms: number;
};

/** Which check family shares a cause with each promise kind (PROMISES.md: merging). */
function sameCause(p: PromiseSpec, f: Finding): boolean {
  if (DATABASE_KINDS.has(p.kind)) {
    const subject = "table" in p ? p.table : "bucket" in p ? p.bucket : null;
    return f.checkId.startsWith("DATA-") && f.subject !== undefined && f.subject === subject;
  }
  if (p.kind === "no-secrets-in-browser") return f.checkId === "SEC-01" || f.checkId === "SEC-03";
  if (p.kind === "server-price") return f.checkId === "PAY-01";
  if (p.kind === "admin-only-action") return f.checkId === "ACCESS-02";
  if (p.kind === "ai-asks-first") return f.checkId === "AI-03" || f.checkId === "AI-05";
  return false;
}

/** Tables, columns and buckets a promise names must exist; unknown names are errors, not guesses. */
function unknownNames(p: PromiseSpec, schema: Schema | null): string[] {
  if (!DATABASE_KINDS.has(p.kind)) return [];
  if (!schema) return ["there are no migrations to check it against"];
  const problems: string[] = [];
  const table = (name: string) =>
    schema.tables.find((t) => t.schema === "public" && t.name === name);
  const column = (t: string, c: string) => {
    const info = table(t);
    if (!info) problems.push(`there's no table "${t}"`);
    else if (!info.columns.some((x) => x.name === c))
      problems.push(`there's no column "${t}.${c}"`);
  };
  if ("table" in p) {
    if (!table(p.table)) problems.push(`there's no table "${p.table}"`);
    else {
      if ("owner" in p && typeof p.owner === "string") column(p.table, p.owner);
      if ("owner" in p && typeof p.owner === "object") {
        column(p.table, p.owner.column);
        if (p.owner.via) column(p.owner.via.table, p.owner.via.column);
      }
      if (p.kind === "parties-only")
        for (const x of p.parties) {
          column(p.table, x.column);
          if (x.via) column(x.via.table, x.via.column);
        }
      if (p.kind === "role-only-column") column(p.table, p.column);
      if (p.kind === "audience") column(p.table, p.visibility);
      if (p.kind === "subscribers-only") column(p.entitlement.table, p.status.column);
    }
  }
  if (p.kind === "hidden-columns") for (const c of p.columns) column(c.table, c.column);
  if (p.kind === "own-files" && !schema.buckets.some((b) => b.id === p.bucket))
    problems.push(`there's no storage bucket "${p.bucket}"`);
  return problems;
}

export async function checkPromises(
  ctx: ScanContext,
  findings: Finding[],
): Promise<{ results: PromiseResult[]; items: Finding[]; errors: string[] }> {
  const { promises, errors } = parsePromises(ctx.profile.promises);
  const results: PromiseResult[] = [];
  const items: Finding[] = [];
  if (!promises.length) return { results, items, errors };
  const schema = promises.some((p) => DATABASE_KINDS.has(p.kind)) ? await ctx.schema() : null;
  const profileText = ctx.text("himaya.md") ?? "";
  const lineOf = (id: string) =>
    profileText.split("\n").findIndex((l) => new RegExp(`id:\\s*["']?${id}["']?\\s*$`).test(l)) +
      1 || 1;

  for (const p of promises) {
    const started = Date.now();
    const base = {
      id: p.id,
      kind: p.kind,
      readBack: readBack(p),
      mergedInto: [] as string[],
      ms: 0,
    };
    if (p.kind === "unchecked") {
      results.push({
        ...base,
        status: "not-yet",
        cases: 0,
        reason: `Not checkable by Himaya yet (${p.reason}): review this yourself.`,
      });
      continue;
    }
    const unknown = unknownNames(p, schema);
    if (unknown.length) {
      results.push({ ...base, status: "cant-check", cases: 0, reason: unknown.join("; ") });
      continue;
    }
    let result: PromiseResult;
    if (DATABASE_KINDS.has(p.kind) && schema) {
      const grid = await checkDatabasePromise(schema, ctx.profile, p);
      const subject = "table" in p ? p.table : "bucket" in p ? p.bucket : undefined;
      result = {
        ...base,
        status: grid.status,
        cases: grid.cases,
        ...(grid.firstFailure ? { firstFailure: grid.firstFailure } : {}),
        ...(grid.reason ? { reason: grid.reason } : {}),
        ...(grid.status === "broken"
          ? { exposure: grid.visitorCanBreak ? ("public" as const) : ("authenticated" as const) }
          : {}),
        ...(subject ? { subject } : {}),
      };
    } else if (CODE_KINDS.has(p.kind)) {
      const r = await checkCodePromise(ctx, p);
      result =
        r.status === "not-yet"
          ? { ...base, status: "not-yet", cases: 0, reason: r.reason }
          : r.status === "broken"
            ? {
                ...base,
                status: "broken",
                cases: r.cases,
                firstFailure: r.firstFailure,
                exposure: "public",
              }
            : { ...base, status: "kept", cases: r.cases };
    } else {
      result = {
        ...base,
        status: "cant-check",
        cases: 0,
        reason: "Himaya couldn't check this promise.",
      };
    }

    result.ms = Date.now() - started;
    if (result.status === "broken") {
      const matches = findings.filter((f) => sameCause(p, f));
      for (const f of matches) {
        f.breaksPromises = [...(f.breaksPromises ?? []), p.id];
        result.mergedInto.push(f.id);
      }
      if (!matches.length) {
        // A mistake no check names: its own item, ranked as critical (PROMISES.md).
        items.push({
          id: `PROMISE:${p.id}`,
          checkId: `PROMISE:${p.id}`,
          pack: "promises",
          tracks: DATABASE_KINDS.has(p.kind)
            ? ["TT-02"]
            : p.kind === "ai-asks-first"
              ? ["TT-05"]
              : ["TT-02"],
          title: `Broken promise ${p.id}: ${result.firstFailure ?? "a case failed"}.`,
          severity: "critical",
          confidence: "certain",
          exposure: result.exposure ?? "authenticated",
          touches:
            result.subject && ctx.profile.publicTables.includes(result.subject)
              ? []
              : ["personal-data"],
          location: { file: "himaya.md", line: lineOf(p.id) },
          evidence: untrusted(`promise ${p.id} (${p.kind})`),
          explanation: `Himaya checked: ${result.readBack} It tried ${result.cases} cases, and this one failed: ${result.firstFailure ?? ""}.`,
          fix: { available: true },
          breaksPromises: [p.id],
          ...(result.subject ? { subject: result.subject } : {}),
        });
      }
    }
    results.push(result);
  }
  return { results, items, errors };
}

export function promiseSummary(results: readonly PromiseResult[]): string {
  if (!results.length) return "";
  const n = (s: PromiseStatus) => results.filter((r) => r.status === s).length;
  const parts = [`${n("kept")} promise${n("kept") === 1 ? "" : "s"} kept`, `${n("broken")} broken`];
  if (n("cant-check")) parts.push(`${n("cant-check")} can't check`);
  if (n("not-yet")) parts.push(`${n("not-yet")} not checkable yet`);
  return parts.join(" · ");
}
