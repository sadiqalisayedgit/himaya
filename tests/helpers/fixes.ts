/**
 * End-to-end fix tests (ROADMAP M9): on a temporary committed copy of a fixture, plan the proof,
 * write Himaya's patch, apply it with `git apply` on a himaya/ branch, commit, and verify. Each
 * call starts from a clean main, so one copy serves every check in a test file.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import { FIX_SPECS } from "../../src/fixes/registry.js";
import { unifiedPatch } from "../../src/fixes/diff.js";
import { planProof, verifyFix, type VerifyOutcome } from "../../src/proofs/engine.js";
import { writeProof } from "../../src/proofs/file.js";
import { Tree } from "../../src/proofs/tree.js";
import type { FixPatch, FixSpec } from "../../src/proofs/types.js";
import { scratchDir } from "./fixture.js";

export const git = (dir: string, ...args: string[]) =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();

export function spec(check: string): FixSpec {
  const s = FIX_SPECS.get(check);
  if (!s) throw new Error(`no fix spec for ${check}`);
  return s;
}

/** Back to a clean main, then a fresh himaya/ branch for this check. */
export function freshBranch(dir: string, check: string): void {
  git(dir, "checkout", "-q", "-f", "main");
  git(dir, "clean", "-qfdx", "-e", "node_modules");
  git(dir, "checkout", "-q", "-B", `himaya/fix-${check.toLowerCase()}`, "main");
}

/** `fix --plan` and `fix --patch`, in process: the proof is written, the patch returned. */
export async function planAndPatch(dir: string, check: string): Promise<FixPatch> {
  const tree = new Tree(dir, "this branch");
  try {
    const s = spec(check);
    const plan = await planProof(tree, s);
    writeProof(dir, check, plan.text);
    const patch = await s.patch(plan.findings, tree);
    if (!patch) throw new Error(`Himaya wrote no patch for ${check}`);
    return patch;
  } finally {
    await tree.dispose();
  }
}

/** Applies a patch exactly as an owner would: `git apply` on the branch, then a commit. */
export function applyAndCommit(dir: string, patch: FixPatch, message: string): void {
  const file = join(scratchDir("himaya-patch-"), "fix.patch");
  writeFileSync(file, unifiedPatch(patch.edits));
  git(dir, "apply", file);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", message);
}

/** The whole loop for one check; returns verify's outcome. */
export async function fixEndToEnd(
  dir: string,
  check: string,
  change?: (patch: FixPatch) => FixPatch,
): Promise<VerifyOutcome> {
  freshBranch(dir, check);
  const patch = await planAndPatch(dir, check);
  applyAndCommit(dir, change ? change(patch) : patch, `fix ${check}`);
  return verifyFix(dir, check, spec(check));
}

/** Verify passed, every attack blocked, legitimate use kept, nothing related still open. */
export function expectPassed(r: VerifyOutcome): void {
  expect(r.problems).toEqual([]);
  expect(r.passed).toBe(true);
  expect(r.stillOpen).toEqual([]);
  expect(r.core.length).toBeGreaterThan(0);
  expect(r.line).toMatch(/^Passed (\d+) of \1 attack tests? .* · 0 related paths still open/);
}
