/** `himaya tripwire add | list | test` and the minimal `himaya threats` view (until M8). */
import { createInterface } from "node:readline/promises";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { flagString, type Args } from "./args.js";
import {
  assertClean,
  commitFiles,
  GitRefused,
  ignoredByGit,
  startBranch,
} from "../engine/git-branch.js";
import {
  DEFAULT_LURE_NAME,
  TripwireRefused,
  listTripwires,
  planTripwires,
  assertInside,
  readRecord,
  testTripwires,
  writeTripwires,
} from "../tripwires/manager.js";

import { readWatchRecord } from "../watch/manager.js";

const BRANCH = "himaya/tripwires";

async function yes(args: Args, question: string): Promise<boolean> {
  if (args.flags.has("yes")) return true;
  if (!process.stdin.isTTY) {
    process.stderr.write(
      "Himaya adds tripwires only after a yes. Run this in a terminal, or add --yes once the owner agrees.\n",
    );
    return false;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(question)).trim();
  rl.close();
  return /^y(es)?$/i.test(answer);
}

export async function tripwireCommand(args: Args): Promise<number> {
  const [sub, folder = "."] = args.positionals;
  const out = (s: string) => process.stdout.write(s);
  try {
    if (sub === "list") {
      out(listTripwires(folder).join("\n") + "\n");
      return 0;
    }
    if (sub === "test") {
      const cases = await testTripwires(folder);
      for (const c of cases)
        out(`${c.passed ? "✓" : "✗"} ${c.name}${c.detail && !c.passed ? ` (${c.detail})` : ""}\n`);
      const failed = cases.filter((c) => !c.passed).length;
      out(
        failed
          ? `${failed} of ${cases.length} tripwire tests failed.\n`
          : `Passed ${cases.length} of ${cases.length} tripwire tests.\n`,
      );
      return failed ? 1 : 0;
    }
    if (sub === "add") {
      const plan = planTripwires(folder, flagString(args, "lure") ?? DEFAULT_LURE_NAME);
      out(
        [
          "Himaya will add tripwires on a new branch (himaya/tripwires), never on main:",
          ...plan.decoys.map((d) => `  · decoy path ${d.path} (your app doesn't use it)`),
          plan.layout
            ? `  · a lure key ${plan.lureName} in the page (it grants nothing)`
            : `  · a lure key ${plan.lureName} (grants nothing); Himaya can't place it in your page, so you'll add <HimayaLure /> to your root layout yourself`,
          "  · middleware that only watches: every request continues unchanged",
          "A hit alerts you through HIMAYA_ALERT_WEBHOOK (your own Slack or Discord webhook). Tripwires detect probing; they don't block it.",
          "",
        ].join("\n"),
      );
      if (!args.flags.has("yes") && !process.stdin.isTTY) {
        process.stderr.write(
          "Himaya adds tripwires only after a yes. Run this in a terminal, or add --yes once the owner agrees.\n",
        );
        return 1;
      }
      if (!(await yes(args, "Add them? (y/N) "))) {
        out("Tripwires not added.\n");
        return 0;
      }
      // Every check before anything is written: a refusal leaves the project exactly as it was.
      assertClean(folder);
      if (!ignoredByGit(folder, ".env.local"))
        throw new TripwireRefused(
          ".env.local isn't ignored by git, so Himaya won't write the lure value there. Add it to .gitignore first.",
        );
      assertInside(folder, ".env.local");
      startBranch(folder, BRANCH);
      const written = writeTripwires(folder, plan);
      const envPath = join(folder, ".env.local");
      const env = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
      if (!new RegExp(`^${plan.lureName}=`, "m").test(env))
        appendFileSync(
          envPath,
          `${env && !env.endsWith("\n") ? "\n" : ""}${plan.lureName}=${written.lureValue}\n`,
        );
      commitFiles(folder, written.files, "Add Himaya tripwires (observe only)");
      out(
        [
          `Added tripwires on the branch ${BRANCH}: ${written.files.join(", ")}.`,
          ...(written.record.layout
            ? []
            : [
                "The lure isn't in your pages yet: add <HimayaLure /> (from himaya/Lure) inside <body> in your root layout.",
              ]),
          `The lure value is in .env.local (not committed). Before deploying, add ${plan.lureName} with that value, and HIMAYA_ALERT_WEBHOOK, in your hosting settings.`,
          "Check them with: himaya tripwire test. Then open a pull request for the branch.",
          "",
        ].join("\n"),
      );
      return 0;
    }
  } catch (e) {
    if (e instanceof TripwireRefused || e instanceof GitRefused) {
      process.stderr.write(`${e.message}\n`);
      return 1;
    }
    throw e;
  }
  process.stderr.write("Usage: himaya tripwire add|list|test [folder] [--yes] [--lure NAME]\n");
  return 1;
}

/**
 * `himaya threats`, minimal until the full threat-track report (ROADMAP M8): the detection layers
 * only. Tripwires are detection, never defence, so they never make a track "Defended".
 */
export async function threatsCommand(args: Args): Promise<number> {
  const folder = args.positionals[0] ?? ".";
  const r = readRecord(folder);
  let layer = "Tripwires: none set";
  if (r) {
    const cases = await testTripwires(folder);
    const n = r.decoys.length + r.lures.length;
    layer = `Tripwires: ${n} set, ${cases.every((c) => c.passed) ? "tested" : "test failing"}`;
  }
  const watch = readWatchRecord(folder) ? "Pattern alerts: added" : "Pattern alerts: not added";
  process.stdout.write(
    [
      "Threat tracks (the full report with Defended / At risk arrives in a later version):",
      `TT-02 Plain-language attack frameworks · detection layer: ${layer}; ${watch} (detection, not defence)`,
      `TT-03 AI feature abuse · detection layer: ${watch} (detection, not defence)`,
      `TT-06 Brute force at machine speed · detection layer: ${layer}; ${watch} (detection, not defence)`,
      "",
    ].join("\n"),
  );
  return 0;
}
