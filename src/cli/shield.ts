/** `himaya shield list | add | test | remove` and `himaya verify SHIELD:<advisory>` (until M9's verify). */
import { createInterface } from "node:readline/promises";
import type { Args } from "./args.js";
import { GitRefused } from "../engine/git-branch.js";
import { shippedShields } from "../data/shields.js";
import {
  commitRemoval,
  commitShield,
  planShield,
  shieldStatus,
  ShieldRefused,
  testShields,
  type TestCase,
} from "../shields/manager.js";
import { SHIELD_CLI } from "../copy/shields.js";

const out = (s: string) => process.stdout.write(s);

async function yes(args: Args, question: string): Promise<boolean> {
  if (args.flags.has("yes")) return true;
  if (!process.stdin.isTTY) {
    process.stderr.write(SHIELD_CLI.needYes);
    return false;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(question)).trim();
  rl.close();
  return /^y(es)?$/i.test(answer);
}

function printCases(cases: readonly TestCase[]): number {
  for (const c of cases)
    out(`${c.passed ? "✓" : "✗"} ${c.name}${c.detail && !c.passed ? ` (${c.detail})` : ""}\n`);
  const failed = cases.filter((c) => !c.passed).length;
  out(SHIELD_CLI.summary(cases.length - failed, cases.length));
  return failed ? 1 : 0;
}

export async function shieldCommand(args: Args): Promise<number> {
  const [sub, a, b] = args.positionals;
  const defs = shippedShields();
  try {
    if (sub === "list") {
      const rows = await shieldStatus(a ?? ".", defs);
      out(
        rows.length ? rows.map((r) => SHIELD_CLI.row(r)).join("\n") + "\n" : SHIELD_CLI.noneFound,
      );
      return 0;
    }
    if (sub === "test") return printCases(await testShields(a ?? ".", defs));
    if (sub === "add" && a) {
      const folder = b ?? ".";
      const plan = await planShield(folder, a, defs);
      out(
        SHIELD_CLI.plan(
          plan.def.advisory,
          plan.def.package,
          plan.def.fixed,
          Object.keys(plan.contents),
        ),
      );
      if (!(await yes(args, SHIELD_CLI.ask))) {
        out(SHIELD_CLI.notAdded);
        return args.flags.has("yes") || process.stdin.isTTY ? 0 : 1;
      }
      const { branch } = commitShield(folder, plan);
      out(SHIELD_CLI.added(branch, plan.def.package, plan.def.fixed));
      return 0;
    }
    if (sub === "remove" && a) {
      const folder = b ?? ".";
      out(SHIELD_CLI.removePlan(a));
      if (!(await yes(args, SHIELD_CLI.askRemove))) {
        out(SHIELD_CLI.notRemoved);
        return args.flags.has("yes") || process.stdin.isTTY ? 0 : 1;
      }
      const { branch } = commitRemoval(folder, a, defs);
      out(SHIELD_CLI.removed(branch));
      return 0;
    }
  } catch (e) {
    if (e instanceof ShieldRefused || e instanceof GitRefused) {
      process.stderr.write(`${e.message}\n`);
      return 1;
    }
    throw e;
  }
  process.stderr.write(SHIELD_CLI.usage);
  return 1;
}

export async function verifyCommand(args: Args): Promise<number> {
  if (args.flags.has("together")) {
    const { verifyFindingCommand } = await import("./fix.js");
    return verifyFindingCommand(args);
  }
  const [id, folder = "."] = args.positionals;
  const m = /^SHIELD:(.+)$/i.exec(id ?? "");
  if (!m?.[1]) {
    const { verifyFindingCommand } = await import("./fix.js");
    return verifyFindingCommand(args);
  }
  try {
    return printCases(await testShields(folder, shippedShields(), { only: m[1] }));
  } catch (e) {
    if (e instanceof ShieldRefused) {
      process.stderr.write(`${e.message}\n`);
      return 1;
    }
    throw e;
  }
}
