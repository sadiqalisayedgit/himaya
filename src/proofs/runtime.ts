/**
 * `himaya/proof`: what the proof files Himaya writes into a project import, so the owner's own test
 * runner keeps checking each fix after it merges (ARCHITECTURE: Proving fixes). Each named case is
 * run by the engine on the project as it is (the folder the tests run in): an attack must be
 * refused, legitimate use must work. The proof file only names cases; the engine decides them.
 */
import { isRecord } from "../engine/configs.js";
import { FIX_SPECS } from "../fixes/registry.js";
import { checkOf } from "./engine.js";
import { isPromiseKey, promiseIdOf, promiseSpec } from "./promise.js";
import { Tree } from "./tree.js";
import type { FixSpec, Json, ProbeResult } from "./types.js";

let held: { root: string; tree: Tree; runs: Map<string, Promise<ProbeResult[]>> } | null = null;

function treeFor(root: string) {
  if (held?.root === root) return held;
  const old = held;
  held = { root, tree: new Tree(root, "this project"), runs: new Map() };
  if (old) void old.tree.dispose();
  return held;
}

process.once("beforeExit", () => {
  const h = held;
  held = null;
  if (h) void h.tree.dispose();
});

/** Whether the named case holds on the project: true when refused (attack) or working (legitimate use). */
export async function proofCase(
  proof: unknown,
  name: string,
  root = process.cwd(),
): Promise<boolean> {
  if (!isRecord(proof) || typeof proof.check !== "string")
    throw new Error("This isn't a Himaya proof.");
  const check = proof.check;
  const spec: FixSpec | undefined = isPromiseKey(check)
    ? promiseSpec(promiseIdOf(check))
    : FIX_SPECS.get(checkOf(check));
  if (!spec) throw new Error(`Himaya has no check ${check}.`);
  const params = (proof.params ?? null) as Json;
  const h = treeFor(root);
  const key = `${check}:${JSON.stringify(params)}`;
  let run = h.runs.get(key);
  if (!run) {
    run = spec.probes(h.tree, params);
    h.runs.set(key, run);
  }
  const found = (await run).find((p) => p.name === name);
  if (!found) throw new Error(`The case "${name}" couldn't be run on this project.`);
  return found.held === true;
}
