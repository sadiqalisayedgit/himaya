/**
 * `himaya fix <id> --plan | --patch` and `himaya verify <id>` (ARCHITECTURE: Proving fixes).
 * `fix --plan` writes the engine's proof file; `fix --patch` writes a patch file under
 * .himaya/patches/ and never edits the project's code (CLAUDE.md rule 3).
 */
import { existsSync, lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Args } from "./args.js";
import { stripControl } from "../engine/text.js";
import { maskSecrets } from "../engine/mask.js";
import { checkInfo } from "../engine/checks-list.js";
import { FIX_SPECS } from "../fixes/registry.js";
import { unifiedPatch } from "../fixes/diff.js";
import { holdBackSecrets, maskedChange } from "../fixes/secrets.js";
import { checkOf, defaultTreeFor, openFindings, planProof, verifyFix } from "../proofs/engine.js";
import { writeProof, proofPath } from "../proofs/file.js";
import { Tree } from "../proofs/tree.js";
import { FixRefused, type FixSpec } from "../proofs/types.js";
import { trackedFiles } from "../engine/git.js";
import { FIX_TEXT } from "../copy/fixes.js";
import { isPromiseKey, promiseIdOf, promiseSpec } from "../proofs/promise.js";
import { verifyTogether } from "../proofs/together.js";

const out = (s: string) => process.stdout.write(s);
const clean = (s: string) => maskSecrets(stripControl(s));

function specFor(id: string): FixSpec {
  if (isPromiseKey(id)) return promiseSpec(promiseIdOf(id));
  const spec = FIX_SPECS.get(checkOf(id));
  if (!spec) throw new FixRefused(FIX_TEXT.unknownCheck(clean(id)));
  return spec;
}

export const PATCH_DIR = ".himaya/patches";

/**
 * A finding in a file git doesn't track (ignored, or never added) can't be fixed on a branch or
 * proved against the default branch: say so, with the owner's step, instead of "no such finding".
 */
async function refuseUntracked(tree: Tree, spec: FixSpec, id: string): Promise<void> {
  if (!id.includes(":") || spec.findings) return;
  const here = (await tree.findings(spec.checkId)).find((f) => f.id === id);
  const tracked = trackedFiles(tree.dir);
  if (here && tracked && !tracked.has(here.location.file))
    throw new FixRefused(FIX_TEXT.untracked(clean(here.location.file)));
}

export async function fixCommand(args: Args): Promise<number> {
  const [id, folder = "."] = args.positionals;
  const plan = args.flags.has("plan");
  const patch = args.flags.has("patch");
  if (!id || plan === patch) {
    process.stderr.write(FIX_TEXT.usage);
    return 2;
  }
  const root = resolve(folder);
  const tree = new Tree(root, FIX_TEXT.fixBranch);
  try {
    const spec = specFor(id);
    const title = spec.title ?? checkInfo(spec.checkId)?.title ?? spec.checkId;
    await refuseUntracked(tree, spec, id);
    if (plan) {
      const p = await planProof((await defaultTreeFor(root)) ?? tree, spec, id);
      const written = writeProof(root, spec.checkId, p.text);
      out(
        [
          FIX_TEXT.planHeading(spec.checkId, title),
          "",
          ...spec.steps.map((s, i) => `${i + 1}. ${s}`),
          "",
          FIX_TEXT.planFindings(p.findings.length),
          ...p.findings.map(
            (f) => `- ${clean(f.id)} at ${clean(f.location.file)}:${f.location.line}`,
          ),
          "",
          FIX_TEXT.planProof(written[0] ?? proofPath(spec.checkId)),
          FIX_TEXT.planCore,
          ...p.data.core.map((c) => `- ${clean(c)}`),
          ...(p.data.legit.length
            ? [FIX_TEXT.planLegit, ...p.data.legit.map((c) => `- ${clean(c)}`)]
            : []),
          FIX_TEXT.planHeldOut(p.data.heldOutPool),
          "",
          FIX_TEXT.planNext(spec.checkId),
          "",
        ].join("\n"),
      );
      return 0;
    }
    // Planned on the default branch, like the proof, so the patch and the proof cover the same findings.
    const from = (await defaultTreeFor(root)) ?? tree;
    const findings = await openFindings(from, spec);
    if (!findings.length) throw new FixRefused(FIX_TEXT.noFindings(spec.checkId, from.label));
    const result = await spec.patch(findings, from);
    if (!result) {
      out(
        `${FIX_TEXT.noPatch(spec.checkId)}\n${spec.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}\n`,
      );
      return 1;
    }
    const rel = `${PATCH_DIR}/${spec.checkId.replace(/:/g, "-")}.patch`;
    const abs = join(root, rel);
    if (existsSync(abs) && lstatSync(abs).isSymbolicLink())
      throw new FixRefused(`Refusing to write through a link: ${rel}`);
    mkdirSync(dirname(abs), { recursive: true });
    const split = holdBackSecrets(result.edits, from.ctx.knownSecrets);
    writeFileSync(abs, unifiedPatch(split.patch));
    out(
      [
        FIX_TEXT.patchWritten(rel),
        ...split.heldBack.flatMap((e) => [
          "",
          FIX_TEXT.heldBack(clean(e.path)),
          maskedChange(e, from.ctx.knownSecrets).trimEnd(),
        ]),
        ...(result.humanSteps.length
          ? ["", FIX_TEXT.humanSteps, ...result.humanSteps.map((h) => `- ${h}`)]
          : []),
        "",
      ].join("\n"),
    );
    return 0;
  } catch (e) {
    if (e instanceof FixRefused) {
      process.stderr.write(`${clean(e.message)}\n`);
      return 1;
    }
    throw e;
  } finally {
    await tree.dispose();
  }
}

async function verifyTogetherCommand(args: Args): Promise<number> {
  const list = args.flags.get("together");
  const branches = (typeof list === "string" ? list : "")
    .split(",")
    .map((b) => b.trim())
    .filter(Boolean);
  const folder = resolve(args.positionals[0] ?? ".");
  try {
    const r = await verifyTogether(folder, branches);
    out(
      [
        FIX_TEXT.togetherHeading(branches.map(clean)),
        ...r.conflicts.map((c) => `- ${clean(c)}`),
        ...r.proofs.map(
          (p) =>
            `${p.outcome?.passed ? "✓" : "✗"} ${clean(p.key)}: ${clean(p.outcome?.line ?? p.error ?? "")}`,
        ),
        ...(r.summaryLine ? [FIX_TEXT.togetherScan(r.summaryLine, r.changes)] : []),
        ...r.problems.map((p) => `- ${clean(p)}`),
        r.passed ? FIX_TEXT.togetherPassed : FIX_TEXT.togetherFailedLine(r.problems.length),
        "",
      ].join("\n"),
    );
    return r.passed ? 0 : 1;
  } catch (e) {
    if (e instanceof FixRefused) {
      process.stderr.write(`${clean(e.message)}\n`);
      return 1;
    }
    throw e;
  }
}

export async function verifyFindingCommand(args: Args): Promise<number> {
  if (args.flags.has("together")) return verifyTogetherCommand(args);
  const [id, folder = "."] = args.positionals;
  if (!id) {
    process.stderr.write(FIX_TEXT.usage);
    return 2;
  }
  try {
    const spec = specFor(id);
    const r = await verifyFix(resolve(folder), id, spec);
    const show = (ok: boolean | undefined, name: string) => `${ok ? "✓" : "✗"} ${clean(name)}`;
    out(
      [
        ...r.core.map((c) => show(c.after?.held === true && c.before?.held === false, c.name)),
        ...r.heldOut.map((h) => `${show(h.after?.held === true, h.name)} (held-out)`),
        ...r.legit.map((l) => `${show(l.after?.held === true, l.name)} (legitimate use)`),
        "",
        ...r.problems.map((p) => `- ${clean(p)}`),
        r.line,
        r.passed ? FIX_TEXT.verifyPassed : FIX_TEXT.verifyFailed(r.problems.length),
        "",
      ].join("\n"),
    );
    return r.passed ? 0 : 1;
  } catch (e) {
    if (e instanceof FixRefused) {
      process.stderr.write(`${clean(e.message)}\n`);
      return 1;
    }
    throw e;
  }
}
