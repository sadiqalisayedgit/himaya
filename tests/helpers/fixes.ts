/**
 * End-to-end fix tests (ROADMAP M9): on a temporary committed copy of a fixture, plan the proof,
 * write Himaya's patch, apply it with `git apply` on a himaya/ branch, commit, and verify. Each
 * call starts from a clean main, so one copy serves every check in a test file.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect } from "vitest";
import { FIX_SPECS } from "../../src/fixes/registry.js";
import { isPromiseKey, promiseIdOf, promiseSpec } from "../../src/proofs/promise.js";
import { unifiedPatch, type FileEdit } from "../../src/fixes/diff.js";
import { holdBackSecrets } from "../../src/fixes/secrets.js";
import {
  defaultTreeFor,
  planProof,
  verifyFix,
  type VerifyOutcome,
} from "../../src/proofs/engine.js";
import { writeProof } from "../../src/proofs/file.js";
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
  if (isPromiseKey(check)) return promiseSpec(promiseIdOf(check));
  const s = FIX_SPECS.get(check);
  if (!s) throw new Error(`no fix spec for ${check}`);
  return s;
}

/** Back to a clean main, then a fresh himaya/ branch for this check. */
export function freshBranch(dir: string, check: string): void {
  git(dir, "checkout", "-q", "-f", "main");
  git(dir, "clean", "-qfdx", "-e", "node_modules");
  git(
    dir,
    "checkout",
    "-q",
    "-B",
    `himaya/fix-${check.toLowerCase().replace(/[^a-z0-9-]/g, "-")}`,
    "main",
  );
}

/** `fix --plan` and `fix --patch`, in process: the proof is written, the patch returned. */
export async function planAndPatch(dir: string, check: string): Promise<FixPatch> {
  // The branch is fresh from main here, so the default branch's tree (kept between runs) is the
  // same project: plan and patch on it, as `fix --plan` does.
  const tree = await defaultTreeFor(dir);
  if (!tree) throw new Error("no default branch");
  const s = spec(check);
  const plan = await planProof(tree, s);
  writeProof(dir, check, plan.text);
  const patch = await s.patch(plan.findings, tree);
  if (!patch) throw new Error(`Himaya wrote no patch for ${check}`);
  return patch;
}

/** Writes edits straight to the tree: the owner making a held-back change by hand. */
export function byHand(dir: string, edits: readonly FileEdit[]): void {
  for (const e of edits) {
    const abs = join(dir, e.path);
    if (e.after === null) rmSync(abs, { force: true });
    else {
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, e.after);
    }
  }
}

/**
 * Applies a patch exactly as an owner would: `git apply` on the branch, the held-back edits by
 * hand, any other human step, then a commit.
 */
export function applyAndCommit(
  dir: string,
  patch: FixPatch,
  message: string,
  human?: (dir: string) => void,
): void {
  const split = holdBackSecrets(patch.edits);
  const file = join(scratchDir("himaya-patch-"), "fix.patch");
  const text = unifiedPatch(split.patch);
  writeFileSync(file, text);
  if (text) git(dir, "apply", file);
  byHand(dir, split.heldBack);
  human?.(dir);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", message);
}

/** The whole loop for one check; returns verify's outcome. */
export async function fixEndToEnd(
  dir: string,
  check: string,
  opts: { change?: (patch: FixPatch) => FixPatch; human?: (dir: string) => void } = {},
): Promise<VerifyOutcome> {
  freshBranch(dir, check);
  const patch = await planAndPatch(dir, check);
  applyAndCommit(dir, opts.change ? opts.change(patch) : patch, `fix ${check}`, opts.human);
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
