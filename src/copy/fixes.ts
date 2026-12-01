/**
 * Wording for `himaya fix` and `himaya verify` (ARCHITECTURE: Proving fixes). Results say which
 * attacks a fix passed, never "proved" or "secure" (CLAUDE.md rule 8).
 */

const n = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

export const FIX_TEXT = {
  defaultBranch: "the default branch",
  fixBranch: "this branch",
  noFindings: (check: string, where: string) =>
    `${check} reports nothing on ${where}, so there's nothing to fix or prove.`,
  untracked: (file: string) =>
    `${file} isn't in git (it's ignored, or was never added), so no branch or proof can change it. If it belongs in the project, add it with \`git add\` and run this again; if it shouldn't be there at all, deal with it by hand as the finding says (and replace any secret that was in it). Then run \`himaya scan\` again.`,
  unknownFinding: (id: string, where: string) =>
    `There's no finding ${id} on ${where}. Run \`himaya scan\` for the current IDs.`,
  notReproduced: (check: string) =>
    `Himaya couldn't make any of ${check}'s attack tests succeed here, so it can't prove a fix. The finding may be a false alarm: say so with an ignore and a reason, or fix it by hand.`,
  noLegitimateUse: (check: string) =>
    `Himaya couldn't run any legitimate-use test for ${check} here (the right person couldn't act even before the fix), so a fix that blocks everyone couldn't be told apart. Check the seed and role settings in himaya.md.`,
  unknownCheck: (id: string) =>
    `${id} isn't a check Himaya can fix. Run \`himaya catalog\` to see them.`,
  noProof: (check: string) =>
    `There's no proof for ${check} on this branch. Run \`himaya fix ${check} --plan\` first, and commit the proof file with the fix.`,
  proofChanged: (check: string) =>
    `The proof file for ${check} changed since Himaya wrote it, so verify refuses. Proofs are the engine's homework, not the fixer's: run \`himaya fix ${check} --plan\` again on a branch fresh from the default branch. Put extra tests in the .extra.test.ts file instead.`,
  proofMismatch: (check: string) =>
    `The proof file for ${check} isn't the one Himaya writes from the default branch, so verify refuses. Run \`himaya fix ${check} --plan\` on a branch fresh from the default branch and commit that file unchanged.`,
  noDefaultBranch:
    "verify needs git history with a default branch (main or master) to test the attacks before the fix.",
  coreDidntWork: (name: string) =>
    `The attack "${name}" didn't succeed on the default branch, so this proof can't show the fix closed anything.`,
  notBlocked: (name: string, detail: string | null) =>
    `Not blocked: ${name}${detail ? ` (${detail})` : ""}.`,
  heldOutNotBlocked: (name: string, detail: string | null) =>
    `Not blocked (held-out variant): ${name}${detail ? ` (${detail})` : ""}.`,
  legitFailed: (name: string, detail: string | null) =>
    `Legitimate use broke: ${name}${detail ? ` (${detail})` : ""}. A fix that blocks everyone doesn't pass.`,
  regressed: (name: string) =>
    `This held before the fix and doesn't now: ${name}. A promise holds only when every case does.`,
  stillOpen: (file: string, line: number) =>
    `The same problem is still open at ${file}:${line} (related path).`,
  ownTestsFailed: "The project's own tests failed on this branch.",
  resultLine: (r: {
    blocked: number;
    attacks: number;
    core: number;
    heldOut: number;
    legit: number;
    legitTotal: number;
    open: number;
    ownTests: boolean | null;
  }) =>
    [
      `Passed ${r.blocked} of ${n(r.attacks, "attack test", "attack tests")} (${r.core} core, ${r.heldOut} held-out)`,
      r.legitTotal
        ? `${r.legit} of ${n(r.legitTotal, "legitimate-use check", "legitimate-use checks")} passed`
        : "no legitimate-use check for this kind of fix",
      `${n(r.open, "related path", "related paths")} still open`,
      ...(r.ownTests === null
        ? []
        : [r.ownTests ? "the project's own tests passed" : "the project's own tests failed"]),
    ].join(" · "),
  touchesHarness: (file: string) =>
    `${file} on this branch refers to the workings of Himaya's test harness, so verify refuses: a fix changes the app, never the test.`,
  tooManyFiles:
    "This project has more files than Himaya copies for the before-the-fix run (3,000), so verify can't test the default branch whole. Verify fixes on a smaller checkout.",
  togetherNeedsTwo: "verify --together needs at least two branches, separated by commas.",
  togetherConflict: (n: number) =>
    `The branches don't merge cleanly (${n} file${n === 1 ? "" : "s"} in conflict), so they can't be verified together. Fix them one after another instead.`,
  togetherFailed: (key: string, why: string) => `Together, ${key} no longer passes: ${why}`,
  togetherNewFixNow: (title: string, where: string) =>
    `Together, the branches add a Fix now problem the default branch doesn't have: ${title} (${where}).`,
  togetherPromise: (id: string) => `Together, the branches break the promise ${id}.`,
  togetherWider: (sentence: string) => `Together, the branches widen access: ${sentence}`,
  togetherHeading: (branches: readonly string[]) =>
    `VERIFY TOGETHER · ${branches.join(" + ")} (merged in a temporary copy; your branches are unchanged)`,
  togetherScan: (line: string, changes: number) =>
    `${line} · ${changes} access change${changes === 1 ? "" : "s"} against the default branch (run himaya diff on the merge for details)`,
  togetherPassed: "verify --together: passed. Each fix still becomes its own pull request.",
  togetherFailedLine: (n: number) =>
    `verify --together: failed (${n} problem${n === 1 ? "" : "s"}).`,
  verifyPassed: "verify: passed.",
  verifyFailed: (count: number) => `verify: failed (${n(count, "problem", "problems")}).`,
  planHeading: (check: string, title: string) => `FIX PLAN · ${check} · ${title}`,
  planFindings: (count: number) =>
    `Covers ${n(count, "finding", "findings")} (every place this check fires, so no related path stays open):`,
  planProof: (path: string) =>
    `Proof written to ${path} (its hash is in .himaya/proofs.json). Commit it with the fix, unchanged.`,
  planCore: "Attack tests that must be blocked after the fix:",
  planLegit: "Legitimate use that must still work:",
  planHeldOut: (count: number) =>
    count
      ? `verify also runs up to 3 held-out variants, picked at random from ${count} more the engine keeps back.`
      : "This check has only one attack Himaya can reproduce here, so there's nothing to hold back.",
  planNext: (id: string) =>
    `Make the fix on a himaya/ branch, then run \`himaya verify ${id}\`. \`himaya fix ${id} --patch\` writes Himaya's own fix as a patch file when it has one.`,
  patchWritten: (path: string) =>
    `Patch written to ${path}. Review it, apply it on a himaya/ branch with \`git apply ${path}\`, then run verify. Himaya never edits your code itself.`,
  noPatch: (check: string) =>
    `Himaya can't write the ${check} fix automatically for this project. Follow the plan's steps by hand, then run verify.`,
  humanSteps: "You need to do this yourself:",
  heldBack: (path: string) =>
    `Change ${path} by hand: the change touches a line holding a secret value, and Himaya never copies a secret into a patch file. The change, with values masked:`,
  usage:
    "Usage: himaya fix <finding-id | check-id | PROMISE:<id>> [folder] --plan | --patch\n       himaya verify <finding-id | check-id | PROMISE:<id> | SHIELD:<advisory>> [folder]\n       himaya verify --together <branch>,<branch> [folder]\n",
} as const;
