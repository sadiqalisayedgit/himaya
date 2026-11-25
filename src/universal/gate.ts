/**
 * The universal gate (docs/UNIVERSAL.md steps 4 to 6). Pass or fail comes only from exit codes and
 * the failure marker in a test's own output, never from anything an agent says.
 *
 * - A lead is "Confirmed by running" only if its reproduction fails three times out of three on
 *   the unchanged code, each time showing its failure marker.
 * - A fix is accepted only if, on a copy with the fix applied, the reproduction passes, every
 *   variant that really failed on the unchanged code passes, and the project's own tests still pass.
 */
import type { Fix, Lead, Reproduction, TestFile, Variant } from "./schemas.js";
import { clearRepro, createWorkspace, overlay, placeTest, type Workspace } from "./workspace.js";
import { baseEnv, run, testArgv, type RunEnv, type RunResult } from "./runner.js";
import { fixScopeProblems, roleProblems } from "./roles.js";
import { BudgetTracker } from "./budget.js";
import { sha256 } from "../engine/hash.js";
import { newHostsInFix } from "./egress.js";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Label = "Deep-checked" | "Confirmed by running" | "Unconfirmed lead";

export const CONSISTENCY_RUNS = 3;

export type GateOptions = {
  /** The project's own test command (argument list), or null if it has none. */
  suite: string[] | null;
  env?: RunEnv;
  timeoutMs?: number;
  budget: BudgetTracker;
  /** Safety checks before any agent-written file runs (M2c: hosts, settings). Returns problems. */
  preflight?: (file: TestFile) => string[];
};

export type AttemptResult = {
  attempt: number;
  agent: string;
  accepted: boolean;
  reason: string;
  reproPassed: boolean;
  variants: { file: string; agent: string; attackOnOriginal: boolean; passedAfterFix: boolean }[];
  suitePassed: boolean | null;
};

export type LeadResult = {
  lead: Lead;
  label: Label;
  /** For unconfirmed or rejected leads: why, in plain words. */
  reason: string;
  fixed: boolean;
  resultLine: string | null;
  confirmRuns: RunResult[];
  attempts: AttemptResult[];
  /** Hashes of every agent-written file the engine ran, so later edits can be detected. */
  hashes: Record<string, string>;
};

async function runTest(ws: Workspace, t: TestFile, opts: GateOptions): Promise<RunResult> {
  const placed = placeTest(ws, t.file, t.content);
  try {
    return await run(
      testArgv(t.framework, placed.rel),
      ws.dir,
      baseEnv(ws.dir, opts.env),
      opts.timeoutMs,
    );
  } finally {
    placed.remove();
  }
}

/** Failed as a test failure for the stated reason: non-zero exit, no timeout, marker in output. */
function failedForReason(r: RunResult, marker: string): boolean {
  return r.exitCode !== null && r.exitCode !== 0 && !r.timedOut && r.output.includes(marker);
}

function passed(r: RunResult): boolean {
  return r.exitCode === 0 && !r.timedOut;
}

async function runSuite(ws: Workspace, opts: GateOptions): Promise<RunResult | null> {
  if (!opts.suite) return null;
  clearRepro(ws);
  return run(opts.suite, ws.dir, baseEnv(ws.dir, opts.env), opts.timeoutMs ?? 120_000);
}

/** Checks every lead against the unchanged project and, where confirmed, its fix attempts. */
export async function gateLeads(
  projectRoot: string,
  leads: readonly Lead[],
  repros: readonly Reproduction[],
  fixes: readonly Fix[],
  variants: readonly Variant[],
  opts: GateOptions,
): Promise<{ results: LeadResult[]; baseSuite: RunResult | null }> {
  const base = createWorkspace(projectRoot, "base");
  const results: LeadResult[] = [];
  try {
    const baseSuite = await runSuite(base, opts);
    const suiteWasPassing = baseSuite === null ? null : passed(baseSuite);

    for (const lead of leads) {
      const repro = repros.find((r) => r.lead === lead.id);
      const leadFixes = fixes
        .filter((f) => f.lead === lead.id)
        .sort((a, b) => a.attempt - b.attempt);
      const leadVariants = variants.filter((v) => v.lead === lead.id);
      const result: LeadResult = {
        lead,
        label: "Unconfirmed lead",
        reason: "",
        fixed: false,
        resultLine: null,
        confirmRuns: [],
        attempts: [],
        hashes: {},
      };
      results.push(result);

      if (!opts.budget.timeLeft()) {
        result.reason = `Not checked: ${opts.budget.stopped ?? "budget reached"}.`;
        continue;
      }
      const roles = roleProblems(lead, repro, leadFixes, leadVariants);
      if (roles.length) {
        result.reason = `Not checked: roles weren't kept apart (${roles.join("; ")}).`;
        continue;
      }
      const agents = [
        lead.agent,
        repro?.agent,
        ...leadFixes.map((f) => f.agent),
        ...leadVariants.map((v) => v.agent),
      ];
      if (!agents.every((a) => a === undefined || opts.budget.useAgent(a))) {
        result.reason = `Not checked: ${opts.budget.stopped ?? "agent limit reached"}.`;
        continue;
      }
      if (!repro) {
        result.reason = "No reproduction was written for this lead.";
        continue;
      }
      const reproProblems = opts.preflight?.(repro) ?? [];
      if (reproProblems.length) {
        result.reason = `The reproduction was refused before it ran: ${reproProblems.join("; ")}.`;
        continue;
      }
      result.hashes[`reproduction:${repro.file}`] = sha256(repro.content);

      // Step 4: reproduce, three times, on the unchanged code.
      for (let i = 0; i < CONSISTENCY_RUNS; i++)
        result.confirmRuns.push(await runTest(base, repro, opts));
      const failures = result.confirmRuns.filter((r) =>
        failedForReason(r, repro.failureMarker),
      ).length;
      if (failures !== CONSISTENCY_RUNS) {
        result.reason =
          failures === 0 && result.confirmRuns.every(passed)
            ? "Its reproduction passed on the unchanged code, so the problem didn't show."
            : failures === 0
              ? "Its reproduction failed for a different reason than the one it states."
              : `Its reproduction failed only ${failures} of ${CONSISTENCY_RUNS} times.`;
        continue;
      }
      result.label = "Confirmed by running";

      // Which variants are real attacks on the original? (Run once each on the unchanged code.)
      const attackOnOriginal = new Map<string, boolean>();
      for (const v of leadVariants) {
        const vp = opts.preflight?.(v) ?? [];
        if (vp.length) {
          attackOnOriginal.set(v.file, false);
          continue;
        }
        result.hashes[`variant:${v.file}`] = sha256(v.content);
        attackOnOriginal.set(
          v.file,
          failedForReason(await runTest(base, v, opts), v.failureMarker),
        );
      }

      // Steps 5 and 6: each fix attempt, judged on its own fresh copy.
      for (const fix of leadFixes.slice(0, opts.budget.budget.rounds)) {
        const attempt: AttemptResult = {
          attempt: fix.attempt,
          agent: fix.agent,
          accepted: false,
          reason: "",
          reproPassed: false,
          variants: [],
          suitePassed: null,
        };
        result.attempts.push(attempt);
        const scope = [
          ...fixScopeProblems(fix),
          ...fix.files.flatMap((f) => {
            const beforePath = join(projectRoot, f.path);
            const before =
              existsSync(beforePath) && lstatSync(beforePath).isFile()
                ? readFileSync(beforePath, "utf8")
                : "";
            return newHostsInFix(before, f.content).map((p) => `the fix ${p} in ${f.path}`);
          }),
        ];
        if (scope.length) {
          attempt.reason = `Refused: ${scope.join("; ")}.`;
          continue;
        }
        for (const f of fix.files) result.hashes[`fix${fix.attempt}:${f.path}`] = sha256(f.content);
        const ws = createWorkspace(projectRoot, "fix");
        try {
          overlay(ws, fix.files);
          attempt.reproPassed = passed(await runTest(ws, repro, opts));
          for (const v of leadVariants) {
            const attack = attackOnOriginal.get(v.file) ?? false;
            // Every variant must pass after the fix. One that passed on the original but fails now
            // means the fix opened a new way in.
            const after = passed(await runTest(ws, v, opts));
            attempt.variants.push({
              file: v.file,
              agent: v.agent,
              attackOnOriginal: attack,
              passedAfterFix: after,
            });
          }
          const suite = await runSuite(ws, opts);
          attempt.suitePassed = suite === null ? null : passed(suite);
        } finally {
          ws.dispose();
        }
        const stillOpen = attempt.variants.filter((v) => v.attackOnOriginal && !v.passedAfterFix);
        const newlyOpen = attempt.variants.filter((v) => !v.attackOnOriginal && !v.passedAfterFix);
        if (!attempt.reproPassed) attempt.reason = "The reproduction still fails with this fix.";
        else if (stillOpen.length)
          attempt.reason = `An attack variant still gets through: ${stillOpen.map((v) => v.file).join(", ")}.`;
        else if (newlyOpen.length)
          attempt.reason = `The fix opened a new way in: ${newlyOpen.map((v) => v.file).join(", ")} passed on the original code but fails with the fix.`;
        else if (suiteWasPassing && attempt.suitePassed === false)
          attempt.reason = "The project's own tests fail with this fix: legitimate use broke.";
        else {
          attempt.accepted = true;
          attempt.reason = "Accepted.";
        }
        if (attempt.accepted) {
          const attacks = attempt.variants.filter((v) => v.attackOnOriginal).length;
          result.fixed = true;
          result.resultLine =
            `Passed ${attacks + 1} of ${attacks + 1} attack tests (1 reproduction, ${attacks} variant${attacks === 1 ? "" : "s"} from a separate agent)` +
            (attempt.suitePassed === null
              ? " · no project tests to check legitimate use"
              : suiteWasPassing
                ? " · project tests pass"
                : " · project tests were already failing before the fix");
          break;
        }
      }
      if (!result.fixed) {
        result.reason = leadFixes.length
          ? "Couldn't fix safely within the allowed rounds."
          : "No fix was proposed yet.";
      }
    }
    return { results, baseSuite };
  } finally {
    base.dispose();
  }
}
