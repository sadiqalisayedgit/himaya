/** Plain-English sentences for stopgap shields (docs/ARCHITECTURE.md: Stopgap shields). */
export const SHIELD_TEXT = {
  unknown: (id: string) =>
    `Himaya has no shield definition called ${id} (himaya shield list shows those for your packages).`,
  hostOnly: (id: string, steps: readonly string[]) =>
    `${id} can't be blocked from inside the app, so Himaya won't write a shield that wouldn't hold. Until you upgrade: ${steps.join(" ")}`,
  notNext: "Shields are written for Next.js apps; this isn't one.",
  notTypescript: "Shields are written in TypeScript, and this app doesn't use it.",
  notAffected: (pkg: string, id: string) =>
    `The installed ${pkg} isn't in the range ${id} affects, so there's nothing to shield.`,
  already: (id: string) => `A shield for ${id} is already active (himaya shield list).`,
  notActive: (id: string) => `There's no active shield for ${id} (himaya shield list).`,
  noRoute: (route: string) =>
    `The app has no route handler for ${route}, so the shield has nothing to guard.`,
  noTarget: (file: string, kind: "middleware" | "route") =>
    kind === "middleware"
      ? `Himaya can't find the exported middleware function in ${file}. Add these two lines first in it yourself: const himayaShield = shieldResponse(request); if (himayaShield) return himayaShield; (import shieldResponse from himaya/shields).`
      : `Himaya can't find the exported request handlers (GET, POST and so on, with a function body) in ${file}, so it won't guess where the shield goes.`,
  none: "No shields are active, or .himaya/shields-record.json isn't valid.",
  didntLoad: "Himaya's shield code didn't load.",
  caseUnchanged: (file: string) => `${file} is exactly what Himaya wrote`,
  caseTemplate:
    "himaya/shields.ts matches Himaya's matcher and the definitions in himaya/shields.json",
  caseSuite: (id: string) => `the engine's test suite for ${id} is unchanged`,
  caseDefinition: (id: string) => `Himaya has a shield definition for ${id}`,
  caseCopyAll: "himaya/shields.json lists exactly Himaya's definitions of the active shields",
  caseNotSkippable: (id: string) =>
    `the app's Next.js version can't skip middleware, so ${id} can hold there`,
  matcherUnreadable:
    "the middleware's matcher isn't a list Himaya can read, or has has/missing conditions",
  middlewareSkippable: (versions: readonly string[]) =>
    `This app's Next.js (${versions.join(", ")}) lets a request skip middleware (GHSA-f82v-jwr5-mffw), so a shield in middleware couldn't hold. Upgrade Next.js first.`,
  editedSince: (file: string) =>
    `${file} changed since Himaya wrote it, so Himaya won't replace or delete it. Remove the two lines marked // himaya-shield by hand, then run the removal again.`,
  caseFirst: (id: string, file: string) => `${id} runs first in ${file}, before any other logic`,
  caseCovered: (id: string) => `the middleware runs for every path ${id} guards`,
  caseBlocked: (id: string, n: number, status: number) =>
    `${n} request${n === 1 ? "" : "s"} with the shape ${id} refuses get the app's normal ${status}`,
  caseEvent: (id: string) => `each block of ${id} is recorded as a shield.block security event`,
  caseLegitimate: (n: number) =>
    `${n} ordinary request${n === 1 ? "" : "s"} to the app's routes pass`,
  caseLookalike: (n: number) => `${n} request${n === 1 ? "" : "s"} that only look similar pass`,
  noLongerNeeded: "This shield is no longer needed.",
  noLongerNeededWhy: (id: string, pkg: string, fixed: string) =>
    `${pkg} is now at ${fixed} or later, so the stopgap for ${id} has done its job. Remove it with himaya shield remove ${id}.`,
  temporary: (pkg: string, days: number) =>
    `Shields are temporary: this one has been in place for ${days} days. Upgrade ${pkg}.`,
  active: (date: string) => `A stopgap shield for it has been active since ${date}.`,
  changed: (id: string) =>
    `A stopgap shield for it was added, but its files were changed after Himaya wrote them, so Himaya doesn't count it: run \`himaya shield test ${id}\` and review the change.`,
} as const;

/** The shield commands' messages. */
export const SHIELD_CLI = {
  needYes:
    "Himaya changes your app only after a yes. Run this in a terminal, or add --yes once the owner agrees.\n",
  summary: (passed: number, total: number) =>
    passed === total
      ? `Passed ${total} of ${total} shield tests.\n`
      : `Passed ${passed} of ${total} shield tests.\n`,
  row: (r: { advisory: string; package: string; state: string; days?: number; fixed: string }) =>
    r.state === "active"
      ? `${r.advisory} · active for ${r.days ?? 0} days · remove once ${r.package} is at ${r.fixed} or later`
      : r.state === "no-longer-needed"
        ? `${r.advisory} · no longer needed (${r.package} is upgraded): himaya shield remove ${r.advisory}`
        : r.state === "host-only"
          ? `${r.advisory} · affects your ${r.package}, but can't be blocked inside the app: see the DEPS-02 finding for the steps`
          : `${r.advisory} · available for your ${r.package} until you upgrade to ${r.fixed}: himaya shield add ${r.advisory}`,
  noneFound: "No shields are active, and none are available for the packages you use.\n",
  plan: (id: string, pkg: string, fixed: string, files: readonly string[]) =>
    [
      `Himaya will add a stopgap shield for ${id} on a new branch, never on main:`,
      ...files.map((f) => `  · ${f}`),
      `It refuses only the request shape this advisory needs and lets everything else through. It is temporary: upgrade ${pkg} to ${fixed} as soon as you can.`,
      "",
    ].join("\n"),
  ask: "Add it? (y/N) ",
  notAdded: "Shield not added.\n",
  added: (branch: string, pkg: string, fixed: string) =>
    `Added the shield on the branch ${branch}. Check it with: himaya shield test. Then open a pull request, and plan the upgrade of ${pkg} to ${fixed}.\n`,
  removePlan: (id: string) =>
    `Himaya will remove the shield for ${id.toUpperCase()} on a new branch, never on main.\n`,
  askRemove: "Remove it? (y/N) ",
  notRemoved: "Shield not removed.\n",
  removed: (branch: string) =>
    `Removed the shield on the branch ${branch}. Open a pull request for it.\n`,
  verifyLater:
    "Only verify SHIELD:<advisory> works in this version; verifying fixes arrives with Himaya's fix suites.\n",
  commitAdd: (id: string, pkg: string, fixed: string) =>
    `Add a stopgap shield for ${id} until ${pkg} ${fixed}`,
  commitRemove: (id: string) => `Remove the stopgap shield for ${id.toUpperCase()}`,
  usage:
    "Usage: himaya shield list|test [folder] | add <advisory> [folder] [--yes] | remove <advisory> [folder] [--yes]\n",
} as const;
