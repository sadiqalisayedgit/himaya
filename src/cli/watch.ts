/** `himaya watch add | list | status | test | remove` (pattern alerts). */
import { createInterface } from "node:readline/promises";
import type { Args } from "./args.js";
import { GitRefused } from "../engine/git-branch.js";
import {
  commitWatch,
  commitWatchRemoval,
  planWatch,
  simulateWatch,
  testWatch,
  watchList,
  watchStatus,
  WatchRefused,
} from "../watch/manager.js";
import { WATCH_CLI } from "../copy/watch.js";

const out = (s: string) => process.stdout.write(s);

async function yes(args: Args, question: string): Promise<boolean> {
  if (args.flags.has("yes")) return true;
  if (!process.stdin.isTTY) {
    process.stderr.write(WATCH_CLI.needYes);
    return false;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(question)).trim();
  rl.close();
  return /^y(es)?$/i.test(answer);
}

export async function watchCommand(args: Args): Promise<number> {
  const [sub, folder = "."] = args.positionals;
  try {
    if (sub === "status") {
      out(watchStatus(folder).join("\n") + "\n");
      return 0;
    }
    if (sub === "list") {
      out(watchList(folder).join("\n") + "\n");
      return 0;
    }
    if (sub === "simulate") {
      const r = await simulateWatch(folder);
      out(
        [
          WATCH_CLI.simulateHeader,
          "",
          WATCH_CLI.simulateSummary(r.summary, r.duringLearning.length),
          "",
          WATCH_CLI.simulateAlerts(r.reads, r.minutes, r.alerts),
          "",
        ].join("\n"),
      );
      return 0;
    }
    if (sub === "test") {
      const cases = await testWatch(folder);
      for (const c of cases)
        out(`${c.passed ? "✓" : "✗"} ${c.name}${c.detail && !c.passed ? ` (${c.detail})` : ""}\n`);
      const failed = cases.filter((c) => !c.passed).length;
      out(WATCH_CLI.summary(cases.length - failed, cases.length));
      return failed ? 1 : 0;
    }
    if (sub === "add") {
      const plan = await planWatch(folder);
      const pts = plan.record.points;
      out(
        WATCH_CLI.plan(
          Object.keys(plan.contents),
          pts.filter((p) => !p.skipped).length,
          pts.filter((p) => p.skipped).length,
        ),
      );
      if (!(await yes(args, WATCH_CLI.ask))) {
        out(WATCH_CLI.notAdded);
        return args.flags.has("yes") || process.stdin.isTTY ? 0 : 1;
      }
      out(WATCH_CLI.added(commitWatch(folder, plan).branch));
      return 0;
    }
    if (sub === "remove") {
      if (!(await yes(args, WATCH_CLI.askRemove)))
        return args.flags.has("yes") || process.stdin.isTTY ? 0 : 1;
      out(WATCH_CLI.removed(commitWatchRemoval(folder).branch));
      return 0;
    }
  } catch (e) {
    if (e instanceof WatchRefused || e instanceof GitRefused) {
      process.stderr.write(`${e.message}\n`);
      return 1;
    }
    throw e;
  }
  process.stderr.write(WATCH_CLI.usage);
  return 1;
}
