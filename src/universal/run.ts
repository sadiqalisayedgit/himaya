/**
 * One universal run (docs/UNIVERSAL.md): reads the agents' files from a run folder, validates them,
 * runs the gate, and reports every result with its label. The folder layout is:
 *
 *   leads/*.json           { "leads": [...] }        written by hunters
 *   reproductions/*.json   one reproduction each     written by the prover
 *   fixes/*.json           one fix attempt each      written by the fixer
 *   variants/*.json        one variant each          written by the adversary
 */
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createTextReader, walkProject } from "../engine/files.js";
import { loadProfile } from "../engine/profile.js";
import { parseJson } from "../engine/configs.js";
import {
  parseFix,
  parseLeads,
  parseTestFile,
  type Fix,
  type Lead,
  type Reproduction,
  type Variant,
} from "./schemas.js";
import { gateLeads, type LeadResult, type GateOptions } from "./gate.js";
import { BudgetTracker, readBudget, type Budget } from "./budget.js";
import { parseCommand, detectCommands, showCommand } from "./commands.js";
import { MANIFEST_FILE, readManifest, type Manifest } from "./manifests.js";
import type { RunResult } from "./runner.js";
import { egressEnv, egressProblems } from "./egress.js";
import { checkSettings, ENV_TEST_GUIDANCE } from "./settings.js";
import { scan } from "../engine/scan.js";

const MAX_INPUT_BYTES = 300_000;

export type RunInputs = {
  leads: Lead[];
  reproductions: Reproduction[];
  fixes: Fix[];
  variants: Variant[];
  rejected: { file: string; problems: string[] }[];
};

function readJsonFiles(dir: string): { file: string; value: unknown }[] {
  if (!existsSync(dir)) return [];
  const out: { file: string; value: unknown }[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (!name.endsWith(".json")) continue;
    const st = lstatSync(p);
    if (!st.isFile() || st.size > MAX_INPUT_BYTES) {
      out.push({ file: name, value: Symbol.for("too-large") });
      continue;
    }
    const files = walkProject(dir).files.filter((f) => f.path === name);
    const text = files[0] ? createTextReader()(files[0]) : null;
    const parsed = text === null ? null : parseJson(text);
    out.push({ file: name, value: parsed?.ok ? parsed.value : Symbol.for("bad-json") });
  }
  return out;
}

export function loadRunInputs(runDir: string): RunInputs {
  const inputs: RunInputs = { leads: [], reproductions: [], fixes: [], variants: [], rejected: [] };
  const reject = (file: string, problems: string[]) => inputs.rejected.push({ file, problems });
  for (const { file, value } of readJsonFiles(join(runDir, "leads"))) {
    if (typeof value === "symbol") reject(`leads/${file}`, ["not readable JSON under 300 KB"]);
    else {
      const r = parseLeads(value);
      if (r.ok) inputs.leads.push(...r.value);
      else reject(`leads/${file}`, r.problems);
    }
  }
  for (const [folder, kind] of [
    ["reproductions", "reproduction"],
    ["variants", "variant"],
  ] as const) {
    for (const { file, value } of readJsonFiles(join(runDir, folder))) {
      const r = typeof value === "symbol" ? null : parseTestFile(value, kind);
      if (r?.ok) (kind === "reproduction" ? inputs.reproductions : inputs.variants).push(r.value);
      else reject(`${folder}/${file}`, r ? r.problems : ["not readable JSON under 300 KB"]);
    }
  }
  for (const { file, value } of readJsonFiles(join(runDir, "fixes"))) {
    const r = typeof value === "symbol" ? null : parseFix(value);
    if (r?.ok) inputs.fixes.push(r.value);
    else reject(`fixes/${file}`, r ? r.problems : ["not readable JSON under 300 KB"]);
  }
  // One reproduction per lead: a second one for the same lead is refused, not silently merged.
  const seen = new Set<string>();
  inputs.reproductions = inputs.reproductions.filter((r) => {
    if (seen.has(r.lead)) {
      reject(`reproductions (lead ${r.lead})`, ["more than one reproduction for the same lead"]);
      return false;
    }
    seen.add(r.lead);
    return true;
  });
  const reproNames = new Set(inputs.reproductions.map((r) => r.file));
  inputs.variants = inputs.variants.filter((v) => {
    if (reproNames.has(v.file)) {
      reject(`variants (lead ${v.lead})`, ["a variant may not replace the reproduction's file"]);
      return false;
    }
    return true;
  });
  const leadIds = new Set(inputs.leads.map((l) => l.id));
  for (const list of [inputs.reproductions, inputs.fixes, inputs.variants] as {
    lead: string;
  }[][]) {
    for (const item of list.filter((x) => !leadIds.has(x.lead)))
      reject(`(lead ${item.lead})`, ["refers to a lead that doesn't exist"]);
  }
  return inputs;
}

export type RunReport = {
  root: string;
  summaryLine: string;
  /** Findings from deep-mode checks on the same project (null when they weren't run). */
  deepChecked: number | null;
  results: LeadResult[];
  rejected: RunInputs["rejected"];
  suite: { argv: string[] | null; confirmed: boolean; baseline: RunResult | null };
  budget: Budget & { agentsUsed: number; minutes: number; stopped: string | null };
};

export type RunOptions = {
  /** Use a detected test command even though the owner hasn't confirmed one in himaya.md. */
  acceptDetected?: boolean;
  timeoutMs?: number;
  preflight?: GateOptions["preflight"];
  env?: GateOptions["env"];
  /** Start the app (owner-confirmed `run:` command) for request-style reproductions. */
  serve?: boolean;
  /** Also run deep-mode checks, so all three labels are reported together (default true). */
  deep?: boolean;
};

export class RunRefused extends Error {}

async function deepCount(root: string): Promise<number> {
  const r = await scan(root, { online: false });
  return r.ranked.fixNow.length + r.ranked.nextUp.length + r.ranked.later.length;
}

export function suiteCommand(
  root: string,
  acceptDetected: boolean,
): { argv: string[] | null; confirmed: boolean } {
  const { files } = walkProject(root);
  const read = createTextReader();
  const profile = loadProfile(files, read);
  if (profile.testCommand) {
    const argv = parseCommand(profile.testCommand);
    if (!argv)
      throw new RunRefused(
        "The test command in himaya.md contains shell characters, so Himaya won't run it.",
      );
    return { argv, confirmed: true };
  }
  const own = files.filter((f) => !f.gitignored);
  const manifests = own
    .filter((f) => MANIFEST_FILE.test(f.path))
    .map((f) => readManifest(f, read))
    .filter((m): m is Manifest => m !== null);
  const detected = detectCommands(own, manifests, read).test[0];
  if (!detected) return { argv: null, confirmed: false };
  if (!acceptDetected) {
    throw new RunRefused(
      `Confirm the test command first: run \`himaya map --save --test "${showCommand(detected.argv)}"\` after checking it is how you run this project's tests.`,
    );
  }
  return { argv: detected.argv, confirmed: false };
}

/** The fixed summary line, with all three labels, never mixed (CLAUDE.md product rule 5). */
export function universalSummary(
  results: readonly LeadResult[],
  deepChecked: number | null = null,
): string {
  const confirmed = results.filter((r) => r.label === "Confirmed by running");
  const fixed = confirmed.filter((r) => r.fixed).length;
  const leads = results.filter((r) => r.label === "Unconfirmed lead").length;
  const deep = deepChecked === null ? "" : `${deepChecked} deep-checked · `;
  return `Himaya engine (universal): ${deep}${confirmed.length} confirmed by running (${fixed} fixed) · ${leads} unconfirmed lead${leads === 1 ? "" : "s"}`;
}

export async function universalRun(
  projectRoot: string,
  runDir: string,
  opts: RunOptions = {},
): Promise<RunReport> {
  const root = resolve(projectRoot);
  // Never production: stop before anything runs if the settings look live.
  const settings = checkSettings(root);
  if (settings.problems.length) {
    const lines = settings.problems.map((p) => `- ${p.file}: ${p.name} looks like ${p.why}`);
    throw new RunRefused(
      `Himaya won't run this project with these settings:\n${lines.join("\n")}\n${ENV_TEST_GUIDANCE}`,
    );
  }
  const inputs = loadRunInputs(resolve(runDir));
  const suite = suiteCommand(root, opts.acceptDetected ?? false);
  const { files } = walkProject(root);
  const profile = loadProfile(files, createTextReader());
  const budget = new BudgetTracker(readBudget(profile.budget));
  let appArgv: string[] | null = null;
  if (opts.serve) {
    const confirmed = profile.runCommand ? parseCommand(profile.runCommand) : null;
    if (!confirmed)
      throw new RunRefused(
        'To start the app, confirm its start command first: `himaya map --save --run "<command>"`.',
      );
    appArgv = confirmed;
  }
  // Deep mode runs alongside; its findings keep their own label (Deep-checked).
  const deepChecked = opts.deep === false ? null : await deepCount(root);
  const { results, baseSuite } = await gateLeads(
    root,
    inputs.leads,
    inputs.reproductions,
    inputs.fixes,
    inputs.variants,
    {
      suite: suite.argv,
      ...(appArgv ? { app: appArgv } : {}),
      budget,
      ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
      // Every agent-written test is checked for outside hosts before it runs.
      preflight: (t) => [...egressProblems(t.content), ...(opts.preflight?.(t) ?? [])],
      // Test settings first, then the proxies that refuse outside connections (they always win).
      env: { ...settings.testEnv, ...(opts.env ?? {}), ...egressEnv() },
    },
  );
  return {
    root,
    summaryLine: universalSummary(results, deepChecked),
    deepChecked,
    results,
    rejected: inputs.rejected,
    suite: { ...suite, baseline: baseSuite },
    budget: {
      ...budget.budget,
      agentsUsed: budget.agents.size,
      minutes: budget.elapsedMinutes(),
      stopped: budget.stopped,
    },
  };
}

export function runToText(r: RunReport): string {
  const out: string[] = [r.summaryLine, ""];
  const confirmed = r.results.filter((x) => x.label === "Confirmed by running");
  if (confirmed.length) {
    out.push("CONFIRMED BY RUNNING");
    for (const x of confirmed) {
      out.push(`- ${x.lead.claim} (${x.lead.file}:${x.lead.line})`);
      out.push(x.fixed ? `  Fixed: ${x.resultLine ?? ""}` : `  Not fixed yet: ${x.reason}`);
      if (x.refusedVariants.length)
        out.push(
          `  ${x.refusedVariants.length} variant(s) refused before running: ${x.refusedVariants.map((v) => `${v.file} (${v.reason})`).join("; ")}`,
        );
      for (const a of x.attempts.filter((a) => !a.accepted))
        out.push(`  Fix attempt ${a.attempt} rejected: ${a.reason}`);
    }
    out.push("");
  }
  const allLeads = r.results.filter((x) => x.label === "Unconfirmed lead");
  const leads = allLeads.slice(0, 5);
  if (leads.length) {
    out.push("UNCONFIRMED LEADS (not findings: Himaya couldn't reproduce them)");
    for (const x of leads)
      out.push(`- ${x.lead.claim} (${x.lead.file}:${x.lead.line}) · ${x.reason}`);
    if (allLeads.length > leads.length)
      out.push(`- and ${allLeads.length - leads.length} more (see --json)`);
    out.push("");
  }
  if (r.rejected.length) {
    out.push(`REFUSED AGENT FILES (${r.rejected.length})`);
    for (const x of r.rejected) out.push(`- ${x.file}: ${x.problems.join("; ")}`);
    out.push("");
  }
  out.push(
    `Project tests: ${r.suite.argv ? `${showCommand(r.suite.argv)}${r.suite.confirmed ? "" : " (detected, not confirmed by the owner)"}` : "none found"}` +
      (r.suite.baseline
        ? r.suite.baseline.exitCode === 0
          ? " · passing before any fix"
          : " · already failing before any fix"
        : ""),
  );
  out.push(
    `Cost: ${r.budget.agentsUsed} agents, ${r.budget.minutes} minutes${r.budget.stopped ? ` · stopped: ${r.budget.stopped}` : ""}`,
  );
  out.push("Runs happened in temporary copies of the project; your files weren't changed.");
  out.push("", r.summaryLine);
  return out.join("\n") + "\n";
}
