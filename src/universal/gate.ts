/**
 * The universal gate (docs/UNIVERSAL.md steps 4 to 6). Pass or fail comes only from exit codes and
 * the failure marker in a test's own output, never from anything an agent says.
 *
 * - A lead is "Confirmed by running" only if its reproduction fails three times out of three on
 *   the unchanged code, each time showing its failure marker.
 * - A fix is accepted only if, on a copy with the fix applied, the reproduction passes, every
 *   variant that really failed on the unchanged code passes, and the project's own tests still pass.
 */
import type { Fix, Framework, Lead, Reproduction, TestFile, Variant } from "./schemas.js";
import { clearRepro, createWorkspace, overlay, placeTest, type Workspace } from "./workspace.js";
import { baseEnv, run, testArgv, type RunEnv, type RunResult } from "./runner.js";
import { fixContentProblems, fixScopeProblems, roleProblems, shadowProblems } from "./roles.js";
import { BudgetTracker } from "./budget.js";
import { pooled } from "../engine/pool.js";
import { sha256 } from "../engine/hash.js";
import { newHostsInFix } from "./egress.js";
import { startApp } from "./serve.js";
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
  /** The owner-confirmed command that starts the app, for request-style reproductions. */
  app?: string[];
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
  /** Variants refused before they ran (for example, they named an outside host). */
  refusedVariants: { file: string; reason: string }[];
};

async function runTest(ws: Workspace, t: TestFile, opts: GateOptions): Promise<RunResult> {
  if (!opts.budget.timeLeft())
    throw new BudgetExceeded(opts.budget.stopped ?? "time limit reached");
  const placed = placeTest(ws, t.file, t.content);
  // Request-style reproductions get the app started from this same copy, on 127.0.0.1 only.
  const app = opts.app ? await startApp(opts.app, ws.dir, baseEnv(ws.dir, opts.env)) : null;
  try {
    return await run(
      testArgv(t.framework, placed.rel),
      ws.dir,
      baseEnv(ws.dir, { ...opts.env, ...(app ? { HIMAYA_APP_URL: app.url } : {}) }),
      opts.timeoutMs,
    );
  } finally {
    app?.stop();
    placed.remove();
  }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The messages of unittest's assertion failures. Only inside a "FAIL:" report (never what a test
 * printed while it ran), after its traceback, from "AssertionError:" to the end of that message:
 * the next separator line, or a blank line before a chained traceback. Comparing tuples or lists
 * puts the message below the diff, so the whole message counts; the source lines echoed above
 * it (Python 3.11+) never do.
 */
export function unittestMessages(o: string): string[] {
  const out: string[] = [];
  for (const section of o.split(/^={20,}$/m)) {
    if (!/^\s*FAIL: /.test(section)) continue;
    const tb = section.indexOf("Traceback (most recent call last):");
    if (tb === -1) continue;
    const rest = section.slice(tb);
    const at = rest.search(/^AssertionError: /m);
    if (at === -1) continue;
    const msg = rest.slice(at);
    const end = msg.search(/^-{20,}$|\n\n(?=During handling|The above exception|Traceback)/m);
    out.push(end === -1 ? msg : msg.slice(0, end));
  }
  return out;
}

/**
 * Failed as a real test failure for the stated reason: the framework reports at least one failed
 * assertion, and the marker is in that assertion's message (printing the marker and exiting
 * doesn't count).
 */
export function failedForReason(r: RunResult, marker: string, framework: Framework): boolean {
  if (r.exitCode === null || r.exitCode === 0 || r.timedOut) return false;
  const m = escapeRe(marker);
  const o = r.output;
  switch (framework) {
    case "unittest":
      return (
        /^FAILED \((?:[^)]*, )?failures=[1-9]/m.test(o) &&
        unittestMessages(o).some((b) => b.includes(marker))
      );
    case "pytest":
      return /\b[1-9]\d* failed\b/.test(o) && new RegExp(`^E +.*${m}`, "m").test(o);
    case "node:test": {
      // TAP puts long messages on the next line ("error: |-"); join them before matching.
      const flat = o.replace(/error: \|-?\n\s+/g, "error: ");
      return /^# fail [1-9]/m.test(o) && new RegExp(`^ +error: ['"]?.*${m}`, "m").test(flat);
    }
    case "vitest":
    case "jest":
      // The runner's own count of failed tests, and the marker on an assertion's error line.
      return (
        /\bTests?:?\s+[1-9]\d* failed\b|\b[1-9]\d* failed\b/.test(o) &&
        new RegExp(`(AssertionError|Error|expected)[^\\n]*${m}`).test(o)
      );
    case "go":
      // go test marks each failed test with "--- FAIL"; the marker is in its t.Error output.
      return /^\s*--- FAIL: /m.test(o) && new RegExp(`^\\s+\\S+\\.go:\\d+: .*${m}`, "m").test(o);
    default:
      return false;
  }
}

/**
 * Passed: exit 0, and the framework reports at least one test that ran and passed (not skipped).
 * For node:test, a file whose process exits before its tests run is reported as one passing "test"
 * named after the file; that never counts. Code a fix adds runs inside the test's own process, so
 * this check, the refusal of fixes that name the runner (roles.ts) and the separate variants are
 * layers, not a sandbox: docs/UNIVERSAL.md states the limit.
 */
export function testPassed(r: RunResult, framework: Framework, file = ""): boolean {
  if (r.exitCode !== 0 || r.timedOut) return false;
  const o = r.output;
  switch (framework) {
    case "unittest": {
      const ran = Number(/^Ran (\d+) tests?/m.exec(o)?.[1] ?? 0);
      const skipped = Number(/skipped=(\d+)/.exec(o)?.[1] ?? 0);
      return ran > skipped && /^OK\b/m.test(o);
    }
    case "node:test": {
      const base = file.split("/").pop() ?? "";
      const real = [...o.matchAll(/^\s*ok \d+ - (.+?)\s*$/gm)].filter(
        (m) => (m[1] ?? "") !== base && !(m[1] ?? "").endsWith(`/${base}`),
      );
      return real.length > 0 && !/^\s*not ok \d+/m.test(o) && /^# fail 0$/m.test(o);
    }
    case "pytest":
      return /\b[1-9]\d* passed\b/.test(o) && !/\b\d+ failed\b/.test(o);
    default:
      return true;
  }
}

/** For whole-suite runs, where only the exit code is known. */
function passed(r: RunResult): boolean {
  return r.exitCode === 0 && !r.timedOut;
}

class BudgetExceeded extends Error {}

async function runSuite(ws: Workspace, opts: GateOptions): Promise<RunResult | null> {
  if (!opts.suite) return null;
  clearRepro(ws);
  return run(opts.suite, ws.dir, baseEnv(ws.dir, opts.env), opts.timeoutMs ?? 120_000);
}

export const MAX_VARIANTS_PER_LEAD = 10;

/** Checks every lead against the unchanged project and, where confirmed, its fix attempts. */
export async function gateLeads(
  projectRoot: string,
  leads: readonly Lead[],
  repros: readonly Reproduction[],
  fixes: readonly Fix[],
  variants: readonly Variant[],
  opts: GateOptions,
): Promise<{ results: LeadResult[]; baseSuite: RunResult | null }> {
  const suiteWs = createWorkspace(projectRoot, "suite");
  let baseSuite: RunResult | null;
  try {
    baseSuite = await runSuite(suiteWs, opts);
  } finally {
    suiteWs.dispose();
  }
  const suiteWasPassing = baseSuite === null ? null : passed(baseSuite);

  // Leads are checked up to three at a time: each has its own fresh copies of the project, and
  // the budget is taken in lead order because every check starts in that order.
  const results: LeadResult[] = leads.map((lead) => ({
    lead,
    label: "Unconfirmed lead",
    reason: "",
    fixed: false,
    resultLine: null,
    confirmRuns: [],
    attempts: [],
    hashes: {},
    refusedVariants: [],
  }));
  // Leads that start the app run one at a time: each app gets a port, and the readiness check
  // must only ever see its own lead's app. A lead's unexpected error is raised after the others
  // finish, so no lead is left running.
  let failure: unknown = null;
  await pooled(
    results.map((result) => async () => {
      try {
        await gateOne(
          projectRoot,
          result.lead,
          repros,
          fixes,
          variants,
          opts,
          result,
          suiteWasPassing,
        );
      } catch (e) {
        if (e instanceof BudgetExceeded) result.reason = `Stopped: ${e.message}.`;
        else failure ??= e;
      }
    }),
    opts.app ? 1 : 3,
  );
  if (failure) throw failure instanceof Error ? failure : new Error("A lead check failed.");
  return { results, baseSuite };
}

async function gateOne(
  projectRoot: string,
  lead: Lead,
  repros: readonly Reproduction[],
  fixes: readonly Fix[],
  variants: readonly Variant[],
  opts: GateOptions,
  result: LeadResult,
  suiteWasPassing: boolean | null,
): Promise<void> {
  const repro = repros.find((r) => r.lead === lead.id);
  const leadFixes = fixes.filter((f) => f.lead === lead.id).sort((a, b) => a.attempt - b.attempt);
  const allVariants = variants
    .filter((v) => v.lead === lead.id)
    .sort((a, b) => a.file.localeCompare(b.file));

  if (!opts.budget.timeLeft()) {
    result.reason = `Not checked: ${opts.budget.stopped ?? "budget reached"}.`;
    return;
  }
  const roles = roleProblems(lead, repro, leadFixes, allVariants);
  if (roles.length) {
    result.reason = `Not checked: roles weren't kept apart (${roles.join("; ")}).`;
    return;
  }
  const agents = [
    lead.agent,
    repro?.agent,
    ...leadFixes.map((f) => f.agent),
    ...allVariants.map((v) => v.agent),
  ];
  if (!agents.every((a) => a === undefined || opts.budget.useAgent(a))) {
    result.reason = `Not checked: ${opts.budget.stopped ?? "agent limit reached"}.`;
    return;
  }
  if (!repro) {
    result.reason = "No reproduction was written for this lead.";
    return;
  }
  const reproProblems = opts.preflight?.(repro) ?? [];
  if (reproProblems.length) {
    result.reason = `The reproduction was refused before it ran: ${reproProblems.join("; ")}.`;
    return;
  }
  result.hashes[`reproduction:${repro.file}`] = sha256(repro.content);

  // A fresh copy of the unchanged project for this lead, so one lead's tests can't change another's.
  const base = createWorkspace(projectRoot, "base");
  const runnable: Variant[] = [];
  const attackOnOriginal = new Map<string, boolean>();
  try {
    // Step 4: reproduce, three times, on the unchanged code.
    for (let i = 0; i < CONSISTENCY_RUNS; i++)
      result.confirmRuns.push(await runTest(base, repro, opts));
    const failures = result.confirmRuns.filter((r) =>
      failedForReason(r, repro.failureMarker, repro.framework),
    ).length;
    if (failures !== CONSISTENCY_RUNS) {
      result.reason =
        failures === 0 &&
        result.confirmRuns.every((r) => testPassed(r, repro.framework, repro.file))
          ? "Its reproduction passed on the unchanged code, so the problem didn't show."
          : failures === 0
            ? "Its reproduction failed for a different reason than the one it states."
            : `Its reproduction failed only ${failures} of ${CONSISTENCY_RUNS} times.`;
      return;
    }
    result.label = "Confirmed by running";

    // Refused or surplus variants never run anywhere: not on the original, not on any fix.
    for (const [i, v] of allVariants.entries()) {
      const problems =
        i >= MAX_VARIANTS_PER_LEAD
          ? [`more than ${MAX_VARIANTS_PER_LEAD} variants for one lead`]
          : (opts.preflight?.(v) ?? []);
      if (problems.length) {
        result.refusedVariants.push({ file: v.file, reason: problems.join("; ") });
        continue;
      }
      runnable.push(v);
      result.hashes[`variant:${v.file}`] = sha256(v.content);
      attackOnOriginal.set(
        v.file,
        failedForReason(await runTest(base, v, opts), v.failureMarker, v.framework),
      );
    }
  } finally {
    base.dispose();
  }

  // Steps 5 and 6: each fix attempt, judged on its own fresh copy.
  for (const [i, fix] of leadFixes.entries()) {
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
    if (i >= opts.budget.budget.rounds) {
      attempt.reason = `Not checked: the round limit (${opts.budget.budget.rounds}) was reached.`;
      continue;
    }
    const scope = [
      ...fixScopeProblems(fix),
      ...fixContentProblems(fix),
      ...shadowProblems(fix, (p) => existsSync(join(projectRoot, p))),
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
      try {
        overlay(ws, fix.files);
      } catch (e) {
        attempt.reason = `Refused: ${e instanceof Error ? e.message : "the fix couldn't be applied"}.`;
        continue;
      }
      attempt.reproPassed = testPassed(await runTest(ws, repro, opts), repro.framework, repro.file);
      for (const v of runnable) {
        // Every variant must pass after the fix. One that passed on the original but fails now
        // means the fix opened a new way in.
        const after = testPassed(await runTest(ws, v, opts), v.framework, v.file);
        attempt.variants.push({
          file: v.file,
          agent: v.agent,
          attackOnOriginal: attackOnOriginal.get(v.file) ?? false,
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
      const attacks = attempt.variants.filter((v) => v.attackOnOriginal).length;
      result.fixed = true;
      result.resultLine =
        `Passed ${attacks + 1} of ${attacks + 1} attack tests (1 reproduction, ${attacks} variant${attacks === 1 ? "" : "s"} from a separate agent)` +
        (attempt.suitePassed === null
          ? " · no project tests, so legitimate use wasn't checked"
          : suiteWasPassing
            ? " · project tests pass"
            : " · project tests were already failing, so legitimate use wasn't checked");
      break;
    }
  }
  if (!result.fixed)
    result.reason = leadFixes.length
      ? "Couldn't fix safely within the allowed rounds."
      : "No fix was proposed yet.";
}
