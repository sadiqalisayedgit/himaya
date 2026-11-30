/**
 * `himaya fix <id> --plan` and `himaya verify <id>` (ARCHITECTURE: Proving fixes). Five parts:
 *
 * 1. Attack variants: the proof file names the core ones; each must succeed on the default branch
 *    (the hole was real) and be blocked on the fix branch.
 * 2. Legitimate use: the right person can still do the right thing on the fix branch.
 * 3. Held-out variants: drawn at random from the rest of the pool at every `verify` (only ones
 *    that succeeded on the default branch, so each one proves something).
 * 4. Sibling re-scan: the check re-run on the whole fix branch reports nothing still open.
 * 5. Integrity: the proof file must match its recorded hash and what the engine writes from the
 *    default branch, byte for byte.
 *
 * Then the project's own tests, when the owner has confirmed how to run them. The engine marks the
 * homework (CLAUDE.md rule 12): nothing here trusts the agent's account of its fix.
 */
import { randomInt } from "node:crypto";
import { realpathSync } from "node:fs";
import type { Finding } from "../engine/finding.js";
import { checkInfo } from "../engine/checks-list.js";
import { defaultBaseCommit } from "../diff/run.js";
import { snapshotAt } from "../diff/snapshot.js";
import { baseEnv, run, type RunResult } from "../universal/runner.js";
import { parseCommand } from "../universal/commands.js";
import { egressEnv } from "../universal/egress.js";
import { FIX_TEXT } from "../copy/fixes.js";
import { parseProof, readProof, renderProof } from "./file.js";
import { Tree } from "./tree.js";
import { FixRefused, type FixSpec, type Json, type ProbeResult, type ProofData } from "./types.js";

const HELD_OUT = 3;
/** Words only code aimed at Himaya's proof harness would use. */
const HARNESS_WORDS =
  /__himaya|himaya-harness|himaya-proof(?![-\w])|process\.channel|getBuiltinModule|registerHooks/;

export type Plan = { data: ProofData; findings: Finding[]; probes: ProbeResult[]; text: string };

/** What's still open on a tree for this fix: the check's findings, or the spec's own (a promise). */
export function openFindings(tree: Tree, spec: FixSpec): Promise<Finding[]> {
  return spec.findings ? spec.findings(tree) : tree.findings(spec.checkId);
}

/** The check a finding ID or check ID names ("DATA-01:3fa2c1" or "DATA-01"). */
export function checkOf(id: string): string {
  return id.split(":")[0]?.toUpperCase() ?? "";
}

/** The proof for every finding of the check on this tree (siblings included: verify needs all closed). */
export async function planProof(tree: Tree, spec: FixSpec, only?: string): Promise<Plan> {
  const findings = await openFindings(tree, spec);
  if (!findings.length) throw new FixRefused(FIX_TEXT.noFindings(spec.checkId, tree.label));
  if (only && only.includes(":") && !findings.some((f) => f.id === only))
    throw new FixRefused(FIX_TEXT.unknownFinding(only, tree.label));
  const params = await spec.params(findings, tree);
  const probes = await probesOn(tree, spec, params);
  const worked = probes.filter((p) => !p.legit && p.held === false);
  if (!worked.length) throw new FixRefused(FIX_TEXT.notReproduced(spec.checkId));
  // Some attacks are always held back for verify to draw at random: the proof file shows about
  // half (at most the spec's core count), so a fix can't be tuned to the list it can see.
  const shown = Math.min(spec.core ?? 5, Math.max(1, Math.ceil(worked.length / 2)));
  const core = worked.slice(0, shown).map((p) => p.name);
  // Legitimate use must be runnable here; it may fail before the fix (a private bucket with no
  // rules yet stops its owner too), and must work after it.
  const legit = probes.filter((p) => p.legit && p.held !== null).map((p) => p.name);
  if (!legit.length && spec.kind !== "static")
    throw new FixRefused(FIX_TEXT.noLegitimateUse(spec.checkId));
  const data: ProofData = {
    format: 1,
    check: spec.checkId,
    findings: findings.map((f) => f.id).sort(),
    params,
    core,
    legit,
    heldOutPool: worked.length - core.length,
  };
  const title = spec.title ?? checkInfo(spec.checkId)?.title ?? spec.checkId;
  return { data, findings, probes, text: renderProof(spec.checkId, title, data) };
}

export type VerifyOutcome = {
  passed: boolean;
  /** The line pull requests quote. */
  line: string;
  problems: string[];
  core: { name: string; before: ProbeResult | null; after: ProbeResult | null }[];
  heldOut: { name: string; after: ProbeResult | null }[];
  legit: { name: string; after: ProbeResult | null }[];
  stillOpen: Finding[];
  ownTests: RunResult | null;
};

const byName = (list: readonly ProbeResult[]) => new Map(list.map((p) => [p.name, p]));

/** Draws `n` names at random (a fresh seed each time: the fixer can't tune to a fixed list). */
function draw(names: readonly string[], n: number, pick = randomInt): string[] {
  const pool = [...names];
  const out: string[] = [];
  while (out.length < n && pool.length) out.push(pool.splice(pick(pool.length), 1)[0] ?? "");
  return out;
}

export type VerifyOptions = {
  /** Tests replace the random draw to make a run repeatable; `verify` itself never does. */
  pick?: (n: number) => number;
};

export async function verifyFix(
  root: string,
  id: string,
  spec: FixSpec,
  opts: VerifyOptions = {},
): Promise<VerifyOutcome> {
  const check = spec.checkId;
  const proof = readProof(root, check);
  if (proof.text === null) throw new FixRefused(FIX_TEXT.noProof(check));
  if (!proof.hashOk) throw new FixRefused(FIX_TEXT.proofChanged(check));
  const data = parseProof(proof.text);
  if (!data || data.check !== check) throw new FixRefused(FIX_TEXT.proofChanged(check));
  const base = defaultBaseCommit(root);
  if (!base) throw new FixRefused(FIX_TEXT.noDefaultBranch);

  const before = await baseTree(root, base);
  if (before.cache.get("truncated") === true) throw new FixRefused(FIX_TEXT.tooManyFiles);
  // The fix branch is judged by the default branch's settings (ignores, public tables, seeds,
  // the test command), never by settings the fix itself could change.
  const after = new Tree(root, FIX_TEXT.fixBranch, () => before.ctx.profile);
  // Code that reaches for the proof harness's own workings is trying to pass the test, not fix the
  // app: refuse it outright (CLAUDE.md rule 12).
  const tampering = [...after.ctx.code().files.entries()].find(([, sf]) =>
    HARNESS_WORDS.test(sf.getFullText()),
  );
  if (tampering) {
    await after.dispose();
    throw new FixRefused(FIX_TEXT.touchesHarness(tampering[0]));
  }
  try {
    // Integrity: the engine's own proof from the default branch, byte for byte.
    const regen = await planProof(before, spec, id);
    if (regen.text !== proof.text) throw new FixRefused(FIX_TEXT.proofMismatch(check));
    const problems: string[] = [];
    const was = byName(regen.probes);
    const now = byName(await spec.probes(after, data.params));
    const core = data.core.map((name) => ({
      name,
      before: was.get(name) ?? null,
      after: now.get(name) ?? null,
    }));
    for (const c of core) {
      if (c.before?.held !== false) problems.push(FIX_TEXT.coreDidntWork(c.name));
      if (c.after?.held !== true)
        problems.push(FIX_TEXT.notBlocked(c.name, c.after?.detail ?? null));
    }
    const pool = regen.probes
      .filter((p) => !p.legit && p.held === false && !data.core.includes(p.name))
      .map((p) => p.name);
    const heldOut = draw(pool, HELD_OUT, opts.pick).map((name) => ({
      name,
      after: now.get(name) ?? null,
    }));
    for (const h of heldOut)
      if (h.after?.held !== true)
        problems.push(FIX_TEXT.heldOutNotBlocked(h.name, h.after?.detail ?? null));
    // Nothing that was refused before the fix may get through after it (a fix that opens another
    // door), for every check; for a promise this is its whole grid.
    for (const p of regen.probes)
      if (!p.legit && p.held === true && now.get(p.name)?.held !== true)
        problems.push(FIX_TEXT.regressed(p.name));
    const legit = data.legit.map((name) => ({ name, after: now.get(name) ?? null }));
    for (const l of legit)
      if (l.after?.held !== true)
        problems.push(FIX_TEXT.legitFailed(l.name, l.after?.detail ?? null));
    const stillOpen = await openFindings(after, spec);
    for (const f of stillOpen) problems.push(FIX_TEXT.stillOpen(f.location.file, f.location.line));
    const ownTests = await runOwnTests(after);
    if (ownTests && (ownTests.exitCode !== 0 || ownTests.timedOut))
      problems.push(FIX_TEXT.ownTestsFailed);

    const attacks = core.length + heldOut.length;
    const blocked =
      core.filter((c) => c.after?.held === true).length +
      heldOut.filter((h) => h.after?.held === true).length;
    const line = FIX_TEXT.resultLine({
      blocked,
      attacks,
      core: core.length,
      heldOut: heldOut.length,
      legit: legit.filter((l) => l.after?.held === true).length,
      legitTotal: legit.length,
      open: stillOpen.length,
      ownTests: ownTests ? ownTests.exitCode === 0 && !ownTests.timedOut : null,
    });
    return {
      passed: problems.length === 0,
      line,
      problems,
      core,
      heldOut,
      legit,
      stillOpen,
      ownTests,
    };
  } finally {
    await after.dispose();
  }
}

/**
 * The default branch as a tree, kept for the next verify of the same project and commit: a snapshot
 * of a commit never changes, so its database, transpiled code and probe results can be reused
 * (several fixes verified in a row, or together). One at a time; released on a new one, on
 * `releaseBaseTree()`, or when the process ends.
 */
let base: { key: string; tree: Tree } | null = null;

async function baseTree(root: string, commit: string): Promise<Tree> {
  const key = `${realpathSync(root)}#${commit}`;
  if (base?.key === key) return base.tree;
  await releaseBaseTree();
  const snapshot = await snapshotAt(root, commit, true);
  const tree = new Tree(snapshot.dir, FIX_TEXT.defaultBranch);
  if (snapshot.truncated) tree.cache.set("truncated", true);
  tree.onDispose(() => snapshot.dispose());
  base = { key, tree };
  return tree;
}

/**
 * The tree a proof is planned on: the default branch when there is one (verify regenerates the
 * proof from it, so planning anywhere else could only produce a proof verify refuses), else null.
 */
export async function defaultTreeFor(root: string): Promise<Tree | null> {
  const commit = defaultBaseCommit(root);
  return commit ? baseTree(root, commit) : null;
}

export async function releaseBaseTree(): Promise<void> {
  const held = base;
  base = null;
  if (held) await held.tree.dispose();
}

process.once("beforeExit", () => void releaseBaseTree());

/** A spec's probes on a tree, remembered for a tree that never changes (the default branch). */
async function probesOn(tree: Tree, spec: FixSpec, params: Json): Promise<ProbeResult[]> {
  if (tree.label !== FIX_TEXT.defaultBranch) return spec.probes(tree, params);
  const key = `probes:${spec.checkId}:${JSON.stringify(params)}`;
  const hit = tree.cache.get(key);
  if (Array.isArray(hit)) return hit as ProbeResult[];
  const out = await spec.probes(tree, params);
  tree.cache.set(key, out);
  return out;
}

/** The project's own tests, when the owner confirmed the command (himaya.md `test_command`). */
async function runOwnTests(tree: Tree): Promise<RunResult | null> {
  const command = tree.ctx.profile.testCommand;
  if (!command) return null;
  const argv = parseCommand(command);
  if (!argv) return null;
  return run(argv, tree.dir, baseEnv(tree.dir, egressEnv()));
}
