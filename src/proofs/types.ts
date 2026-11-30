/**
 * Fixes and engine-owned proofs (ARCHITECTURE: Proving fixes). A check's fix spec says how to read
 * its findings into proof parameters, which probes (attack variants and legitimate-use checks) the
 * engine runs on a copy of the project, and, where Himaya can write it, the patch.
 *
 * A probe is the engine's own test: "user B can read user A's order". `held` is true when the
 * attack was blocked (or, for a legitimate-use probe, when the right person could still act), false
 * when it wasn't, and null when Himaya couldn't run it. Probes never carry exploit payloads: they
 * are requests and database actions against the owner's own code, in memory, with mocked clients.
 */
import type { Finding } from "../engine/finding.js";
import type { FileEdit } from "../fixes/diff.js";
import type { Tree } from "./tree.js";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type ProbeResult = {
  name: string;
  legit: boolean;
  held: boolean | null;
  /** Why it didn't hold, or why it couldn't run (plain English, no secrets). */
  detail?: string;
};

export type FixPatch = {
  edits: FileEdit[];
  /** What only the owner can do (rotate a key, run the package manager). */
  humanSteps: string[];
};

export type ProofKind = "database" | "code" | "static";

export type FixSpec = {
  checkId: string;
  kind: ProofKind;
  /** How many attack variants the proof file shows (the rest are the held-out pool). Default 5. */
  core?: number;
  /** The proof's parameters, read from the check's findings on the default branch. */
  params(findings: readonly Finding[], tree: Tree): Promise<Json>;
  /** Every probe for these parameters on this tree, in a stable order. */
  probes(tree: Tree, params: Json): Promise<ProbeResult[]>;
  /** The fix as file edits, or null when Himaya can't write it for this project (steps only). */
  patch(findings: readonly Finding[], tree: Tree): Promise<FixPatch | null>;
  /** Plain-English steps for the fix (the agent's plan). */
  steps: readonly string[];
  /** What's open on a tree, when it isn't the check's own findings (a broken promise). */
  findings?(tree: Tree): Promise<Finding[]>;
  /** The proof file's title, when the check catalogue doesn't have one. */
  title?: string;
  /** Every attack case must hold after the fix, not only the ones that worked before (promises). */
  everyCase?: boolean;
};

/** The data a proof file carries (also what `verify` regenerates and compares). */
export type ProofData = {
  format: 1;
  check: string;
  /** The findings this proof is for (on the default branch). */
  findings: string[];
  params: Json;
  /** Attack variants shown in the file; each must succeed before the fix and be blocked after. */
  core: string[];
  legit: string[];
  /** How many held-out variants the engine keeps back (never named in the file). */
  heldOutPool: number;
};

export class FixRefused extends Error {}
