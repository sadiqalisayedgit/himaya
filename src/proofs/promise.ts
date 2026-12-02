/**
 * Promise proofs (ROADMAP M9): `fix PROMISE:<id> --plan` writes the promise's case grid as an
 * engine-owned proof; `verify PROMISE:<id>` requires the broken cases to fail on the default branch
 * and every case to hold on the fix branch, with the owner's own access still working. The engine
 * checks only the promise's kind and parameters, never its English sentence (CLAUDE.md rule 5).
 */
import type { Finding } from "../engine/finding.js";
import { untrusted } from "../engine/finding.js";
import { isRecord } from "../engine/configs.js";
import type { PolicyInfo } from "../engine/schema.js";
import { promiseCases } from "../promises/db.js";
import { DATABASE_KINDS, parsePromises, type PromiseSpec } from "../promises/schema.js";
import { q } from "../promises/world.js";
import { newMigration, ownerSql } from "./db.js";
import type { Tree } from "./tree.js";
import type { FixSpec, Json, ProbeResult } from "./types.js";
import { PROMISE_FIX } from "../copy/fix-steps.js";

function isJson(v: unknown): v is Json {
  if (v === null || ["boolean", "number", "string"].includes(typeof v)) return true;
  if (Array.isArray(v)) return v.every(isJson);
  return isRecord(v) && Object.values(v).every(isJson);
}

/** The promise's entry in this tree's himaya.md, as written, and as the engine reads it. */
function promiseIn(tree: Tree, id: string): { raw: Json; spec: PromiseSpec } | null {
  const raw = tree.ctx.profile.promises.find((p) => isRecord(p) && p.id === id);
  if (!raw || !isJson(raw)) return null;
  const spec = parsePromises([raw]).promises[0];
  return spec ? { raw, spec } : null;
}

async function cases(tree: Tree, spec: PromiseSpec): Promise<ProbeResult[]> {
  if (!DATABASE_KINDS.has(spec.kind)) return [];
  const schema = await tree.schema();
  if (!schema) return [];
  return (await promiseCases(schema, tree.ctx.profile, spec)).map((c) => ({
    // Legitimate-use cases are written as what went wrong ("a user couldn't read…"): name the right.
    name: c.legit ? c.says.replace(/\bcouldn't\b/, "can still") : c.says,
    legit: c.legit,
    held: c.held,
    ...(c.detail ? { detail: c.detail } : {}),
  }));
}

/** Which commands a failing case is about ("could read" → SELECT…). */
function commandOf(says: string): PolicyInfo["cmd"][] {
  if (/could (read|open|list|see)/.test(says)) return ["SELECT"];
  if (/could (change|hand|replace)/.test(says)) return ["UPDATE"];
  if (/could delete/.test(says)) return ["DELETE"];
  if (/could (add|upload)/.test(says)) return ["INSERT"];
  return [];
}

export function promiseSpec(id: string): FixSpec {
  const key = `PROMISE:${id}`;
  return {
    checkId: key,
    kind: "database",
    title: `Promise ${id}`,
    steps: PROMISE_FIX.steps,
    async findings(tree) {
      const p = promiseIn(tree, id);
      if (!p) return [];
      const broken = (await cases(tree, p.spec)).some((c) => !c.legit && c.held === false);
      if (!broken) return [];
      const line =
        (tree.text("himaya.md") ?? "").split("\n").findIndex((l) => l.includes(`id: ${id}`)) + 1;
      const f: Finding = {
        id: key,
        checkId: key,
        pack: "promises",
        tracks: [p.spec.kind === "ai-asks-first" ? "TT-05" : "TT-02"],
        title: `Broken promise ${id}`,
        severity: "critical",
        confidence: "certain",
        exposure: "authenticated",
        touches: ["personal-data"],
        location: { file: "himaya.md", line: Math.max(line, 1) },
        evidence: untrusted(`promise ${id} (${p.spec.kind})`),
        explanation: PROMISE_FIX.broken(id),
        basis:
          p.spec.kind === "admin-only-action" || p.spec.kind === "ai-asks-first"
            ? "code"
            : "database",
        fix: { available: true },
      };
      return [f];
    },
    params(_findings, tree) {
      const p = promiseIn(tree, id);
      return Promise.resolve(p ? { promise: p.raw } : null);
    },
    probes(tree, params) {
      const raw = isRecord(params) ? params.promise : null;
      const spec = raw === undefined || raw === null ? undefined : parsePromises([raw]).promises[0];
      return spec ? cases(tree, spec) : Promise.resolve([]);
    },
    async patch(_findings, tree) {
      const p = promiseIn(tree, id);
      if (!p || p.spec.kind !== "own-rows") return null;
      const schema = await tree.schema();
      if (!schema) return null;
      const spec = p.spec;
      const failing = new Set(
        (await cases(tree, spec))
          .filter((c) => !c.legit && c.held === false)
          .flatMap((c) => commandOf(c.name)),
      );
      const own = ownerSql(spec.table, spec.owner);
      const lines = [PROMISE_FIX.header(id)];
      for (const pol of schema.policies.filter(
        (x) => x.schema === "public" && x.table === spec.table && x.permissive,
      )) {
        const covers = pol.cmd === "ALL" ? [...failing] : [pol.cmd].filter((c) => failing.has(c));
        if (!covers.length) continue;
        const roles =
          pol.roles.includes("public") || pol.roles.includes("anon")
            ? ["authenticated"]
            : pol.roles;
        lines.push(
          "",
          `drop policy ${q(pol.name)} on public.${q(spec.table)};`,
          `create policy ${q(pol.name)} on public.${q(spec.table)} for ${pol.cmd.toLowerCase()} to ${roles.join(", ")}${pol.cmd === "INSERT" ? "" : ` using (${own})`}${pol.cmd === "SELECT" || pol.cmd === "DELETE" ? "" : ` with check (${own})`};`,
        );
      }
      if (lines.length === 1) return null;
      return { edits: [newMigration(tree, `promise-${id}`, lines)], humanSteps: [] };
    },
  };
}

export const isPromiseKey = (id: string) => /^PROMISE:/i.test(id);
export const promiseIdOf = (id: string) => id.replace(/^PROMISE:/i, "");
