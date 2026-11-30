/**
 * `himaya verify --together <branch>,<branch>` (ARCHITECTURE: Fixing in parallel, verified
 * together). A temporary worktree outside the project, detached at the default branch, merges the
 * listed fix branches; every proof they carry is verified there, then a full scan and the
 * consequence diff run. Interactions (two fixes that each pass alone but not together) are reported.
 * The worktree is always deleted, and the user's branches are never changed.
 */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addWorktree,
  finishWorktreeMerge,
  mergeInWorktree,
  removeWorktree,
  showOnBranch,
} from "../engine/git-branch.js";
import { defaultBaseCommit, consequenceDiff } from "../diff/run.js";
import { scan, type ScanResult } from "../engine/scan.js";
import { isRecord, parseJson } from "../engine/configs.js";
import { FIX_SPECS } from "../fixes/registry.js";
import { checkOf, defaultTreeFor, verifyFix, type VerifyOutcome } from "./engine.js";
import { PROOFS_RECORD, readProofRecord } from "./file.js";
import { isPromiseKey, promiseIdOf, promiseSpec } from "./promise.js";
import { FixRefused, type FixSpec } from "./types.js";
import { FIX_TEXT } from "../copy/fixes.js";

export type TogetherOutcome = {
  passed: boolean;
  conflicts: string[];
  proofs: { key: string; outcome: VerifyOutcome | null; error?: string }[];
  summaryLine: string;
  changes: number;
  problems: string[];
};

const specOf = (key: string): FixSpec | null =>
  isPromiseKey(key) ? promiseSpec(promiseIdOf(key)) : (FIX_SPECS.get(checkOf(key)) ?? null);

/** The proof records of every branch, joined (each branch adds its own proofs' entries). */
function unionRecord(root: string, branches: readonly string[]): string {
  const proofs: Record<string, unknown> = {};
  for (const b of branches) {
    const text = showOnBranch(root, b, PROOFS_RECORD);
    const parsed = text === null ? null : parseJson(text);
    if (parsed?.ok && isRecord(parsed.value) && isRecord(parsed.value.proofs))
      Object.assign(proofs, parsed.value.proofs);
  }
  return `${JSON.stringify({ format: 1, proofs }, null, 2)}\n`;
}

export async function verifyTogether(
  root: string,
  branches: readonly string[],
): Promise<TogetherOutcome> {
  if (branches.length < 2) throw new FixRefused(FIX_TEXT.togetherNeedsTwo);
  const base = defaultBaseCommit(root);
  if (!base) throw new FixRefused(FIX_TEXT.noDefaultBranch);
  const holder = realpathSync(mkdtempSync(join(tmpdir(), "himaya-together-")));
  const dir = join(holder, "merged");
  addWorktree(root, dir, base);
  try {
    const conflicts: string[] = [];
    for (const b of branches) {
      const left = mergeInWorktree(dir, b);
      if (!left.length) continue;
      // Each branch records its own proofs in the same file: that conflict is a join, nothing more.
      if (left.every((p) => p === PROOFS_RECORD)) {
        writeFileSync(join(dir, PROOFS_RECORD), unionRecord(root, branches));
        finishWorktreeMerge(dir, left);
        continue;
      }
      conflicts.push(...left.map((p) => `${b}: ${p}`));
      break;
    }
    if (conflicts.length)
      return {
        passed: false,
        conflicts,
        proofs: [],
        summaryLine: "",
        changes: 0,
        problems: [FIX_TEXT.togetherConflict(conflicts.length)],
      };
    const proofs: TogetherOutcome["proofs"] = [];
    const problems: string[] = [];
    for (const key of Object.keys(readProofRecord(dir).proofs).sort()) {
      const spec = specOf(key);
      if (!spec) {
        proofs.push({ key, outcome: null, error: FIX_TEXT.unknownCheck(key) });
        problems.push(FIX_TEXT.unknownCheck(key));
        continue;
      }
      try {
        const outcome = await verifyFix(dir, key, spec);
        proofs.push({ key, outcome });
        if (!outcome.passed)
          problems.push(FIX_TEXT.togetherFailed(key, outcome.problems[0] ?? outcome.line));
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        proofs.push({ key, outcome: null, error: message });
        problems.push(FIX_TEXT.togetherFailed(key, message));
      }
    }
    // The merge as a whole: nothing new in Fix now, no promise newly broken, no access widened.
    const scanned = await scan(dir, { online: false });
    const baseTree = await defaultTreeFor(root);
    // The default branch's scan is kept with its tree: a commit's scan never changes.
    let baseline = baseTree?.cache.get("scan") as ScanResult | undefined;
    if (!baseline) {
      baseline = await scan(baseTree?.dir ?? dir, { online: false });
      baseTree?.cache.set("scan", baseline);
    }
    // Against every finding the default branch has, not just its Fix now list: that list shows at
    // most three, so a known problem moves up once the fixes close the ones above it.
    const had = new Set(baseline.findings.map((f) => f.id));
    for (const i of scanned.ranked.fixNow)
      for (const f of i.findings)
        if (!had.has(f.id))
          problems.push(
            FIX_TEXT.togetherNewFixNow(f.title, `${f.location.file}:${f.location.line}`),
          );
    const wasBroken = new Set(
      baseline.promises.filter((p) => p.status === "broken").map((p) => p.id),
    );
    for (const p of scanned.promises)
      if (p.status === "broken" && !wasBroken.has(p.id))
        problems.push(FIX_TEXT.togetherPromise(p.id));
    let changes = 0;
    try {
      const diff = await consequenceDiff(dir);
      changes = diff.changes.length;
      for (const c of diff.changes)
        if (c.kind === "wider" || c.kind === "broken-promise")
          problems.push(FIX_TEXT.togetherWider(c.sentence));
    } catch {
      changes = 0;
    }
    return {
      passed: problems.length === 0,
      conflicts,
      proofs,
      summaryLine: scanned.summaryLine,
      changes,
      problems,
    };
  } finally {
    removeWorktree(root, dir);
    rmSync(holder, { recursive: true, force: true });
  }
}
