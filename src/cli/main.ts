/** Himaya's commands, loaded by index.ts for everything except `guard` (which must start fast). */
import { parseArgs, flagString } from "./args.js";
import { scan, ScanError } from "../engine/scan.js";
import { toJson } from "../report/json.js";
import { toTerminal } from "../report/terminal.js";
import { buildMap, mapToText, saveCommands } from "../universal/map.js";
import { parseCommand } from "../universal/commands.js";
import { RunRefused, runToText, universalRun } from "../universal/run.js";
import { brief, ROLE_RULES, type Role } from "../universal/roles.js";
import { promiseCommand } from "./promise.js";

export const VERSION = "0.0.0";

const HELP = `Himaya: a security chief for vibe-coded apps.

Usage:
  himaya scan [folder] [--json] [--checks ID,ID] [--online] [--verbose]
  himaya map [folder] [--json]
  himaya promise list|check [folder] [--json]
  himaya promise explain <id> [folder]
  himaya promise template
  himaya init --guard [folder] [--yes]
  himaya tripwire add|list|test [folder] [--yes] [--lure NAME]
  himaya threats [folder]
  himaya shield list|test [folder] | add <advisory> [folder] [--yes] | remove <advisory> [folder] [--yes]
  himaya verify SHIELD:<advisory> [folder]
  himaya watch add|list|status|test|remove [folder] [--yes]
  himaya surfaces [folder] [--json] [--max-surfaces N]
  himaya hunt check <candidates.json> [folder] [--json] | confirm <id> [folder] | dismiss <id> [folder] [--reason TEXT]
  himaya diff [folder] [--base REF] [--head REF] [--json]
  himaya history [folder] [--json] [--report] [--since YYYY-MM-DD] [--authors]
  himaya guard                (Claude Code calls this as a hook; not for typing)
  himaya run [folder] --replay <run-folder> [--json] [--accept-detected] [--serve]
  himaya run --brief <hunter|prover|fixer|adversary>
  himaya map [folder] --save --test "<command>" [--run "<command>"]   (after the owner confirms them)
  himaya --version
`;

export async function main(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === "--version" || command === "-v") {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (command === undefined || command === "--help" || command === "help") {
    process.stdout.write(HELP);
    return 0;
  }
  const args = parseArgs(rest);
  if (command === "scan") {
    const checks = flagString(args, "checks")
      ?.split(",")
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    const result = await scan(args.positionals[0] ?? ".", {
      online: args.flags.has("online"),
      ...(checks ? { checks } : {}),
    });
    process.stdout.write(
      args.flags.has("json")
        ? toJson(result) + "\n"
        : toTerminal(result, { verbose: args.flags.has("verbose") }),
    );
    return 0;
  }
  if (command === "promise") return promiseCommand(args);
  if (command === "tripwire" || command === "threats") {
    const { tripwireCommand, threatsCommand } = await import("./tripwire.js");
    return command === "tripwire" ? tripwireCommand(args) : threatsCommand(args);
  }
  if (command === "watch") {
    const { watchCommand } = await import("./watch.js");
    return watchCommand(args);
  }
  if (command === "shield" || command === "verify") {
    const { shieldCommand, verifyCommand } = await import("./shield.js");
    return command === "shield" ? shieldCommand(args) : verifyCommand(args);
  }
  if (command === "surfaces" || command === "hunt") {
    const { surfacesCommand, huntCommand } = await import("./hunt.js");
    return command === "surfaces" ? surfacesCommand(args) : huntCommand(args);
  }
  if (command === "diff") {
    const { diffCommand } = await import("./diff.js");
    return diffCommand(args);
  }
  if (command === "history") {
    const { historyCommand } = await import("./history.js");
    return historyCommand(args);
  }
  if (command === "init") {
    const { initGuard } = await import("./init.js");
    return initGuard(args);
  }
  if (command === "run") {
    const role = flagString(args, "brief");
    if (role !== undefined) {
      if (!(role in ROLE_RULES)) {
        process.stderr.write("Roles: hunter, prover, fixer, adversary.\n");
        return 1;
      }
      process.stdout.write(brief(role as Role, "") + "\n");
      return 0;
    }
    const replay = flagString(args, "replay");
    if (!replay) {
      process.stderr.write(
        "Give the folder of agents' files with --replay <folder> (see docs/UNIVERSAL.md).\n",
      );
      return 1;
    }
    try {
      const report = await universalRun(args.positionals[0] ?? ".", replay, {
        acceptDetected: args.flags.has("accept-detected"),
      });
      process.stdout.write(
        args.flags.has("json") ? JSON.stringify(report, null, 2) + "\n" : runToText(report),
      );
      return 0;
    } catch (e) {
      if (e instanceof RunRefused) {
        process.stderr.write(`${e.message}\n`);
        return 1;
      }
      throw e;
    }
  }
  if (command === "map") {
    const folder = args.positionals[0] ?? ".";
    if (args.flags.has("save")) {
      const test = flagString(args, "test");
      const run = flagString(args, "run");
      const testArgv = test ? parseCommand(test) : undefined;
      const runArgv = run ? parseCommand(run) : undefined;
      if (testArgv === null || runArgv === null) {
        process.stderr.write("Commands can't contain shell characters such as ; | & $ ( ) < >.\n");
        return 1;
      }
      const saved = saveCommands(folder, {
        ...(testArgv ? { test: testArgv } : {}),
        ...(runArgv ? { run: runArgv } : {}),
      });
      process.stdout.write(
        saved.length ? `Saved to himaya.md:\n${saved.join("\n")}\n` : "Nothing new to save.\n",
      );
      return 0;
    }
    const m = await buildMap(folder);
    process.stdout.write(args.flags.has("json") ? JSON.stringify(m, null, 2) + "\n" : mapToText(m));
    return 0;
  }
  process.stderr.write(`Unknown command: ${command}\n${HELP}`);
  return 1;
}

export function reportCrash(e: unknown): void {
  process.stderr.write(
    e instanceof ScanError
      ? `${e.message}\n`
      : `Himaya hit an internal error: ${e instanceof Error ? e.message : String(e)}\n`,
  );
}
