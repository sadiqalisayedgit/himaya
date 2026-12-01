/** Himaya's commands, loaded by index.ts for everything except `guard` (which must start fast). */
import { parseArgs, flagString } from "./args.js";
import { scan, ScanError } from "../engine/scan.js";
import { toJson } from "../report/json.js";
import { toTerminal } from "../report/terminal.js";
import { toSarif } from "../report/sarif.js";
import { gate, isFailOn } from "../report/gate.js";
import { CHECK_IDS } from "../engine/checks-list.js";
import { REPORT_TEXT } from "../copy/report.js";
import { stripControl } from "../engine/text.js";
import { maskSecrets } from "../engine/mask.js";
import { buildMap, mapToText, saveCommands } from "../universal/map.js";
import { parseCommand } from "../universal/commands.js";
import { RunRefused, runToText, universalRun } from "../universal/run.js";
import { brief, ROLE_RULES, type Role } from "../universal/roles.js";
import { promiseCommand } from "./promise.js";

export { VERSION } from "../version.js";
import { VERSION } from "../version.js";

const HELP = `Himaya: a security chief for vibe-coded apps.

Usage:
  himaya scan [folder] [--json | --sarif] [--checks ID,ID] [--online] [--verbose]
              [--fail-on fix-now|next-up|any]   (exit code 1 when such items exist)
  himaya map [folder] [--json]
  himaya promise list|check [folder] [--json]
  himaya promise explain <id> [folder]
  himaya promise template
  himaya init [folder] [--rules] [--guard] [--yes] [--ci --owner USER]
  himaya ci [folder] [--only security|protected-files|access-changes] [--base REF] [--head REF]
            [--reviews FILE --author LOGIN] [--sarif-file FILE] [--json] | --comment
  himaya explain <finding-id | check-id> [folder]
  himaya profile --template
  himaya mcp                  (an MCP server on stdin/stdout, for coding agents)
  himaya tripwire add|list|test [folder] [--yes] [--lure NAME]
  himaya threats [folder] [--json] [--online]
  himaya catalog [--json]
  himaya shield list|test [folder] | add <advisory> [folder] [--yes] | remove <advisory> [folder] [--yes]
  himaya fix <finding-id | check-id | PROMISE:<id>> [folder] --plan | --patch
  himaya verify <finding-id | check-id | PROMISE:<id> | SHIELD:<advisory>> [folder]
  himaya verify --together <branch>,<branch> [folder]
  himaya promise test [folder]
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
  if (command === "scan") return scanCommand(args);
  if (command === "promise") return promiseCommand(args);
  if (command === "tripwire") {
    const { tripwireCommand } = await import("./tripwire.js");
    return tripwireCommand(args);
  }
  if (command === "threats" || command === "catalog") {
    const { threatsCommand, catalogCommand } = await import("./threats.js");
    return command === "threats" ? threatsCommand(args) : catalogCommand(args);
  }
  if (command === "watch") {
    const { watchCommand } = await import("./watch.js");
    return watchCommand(args);
  }
  if (command === "fix") {
    const { fixCommand } = await import("./fix.js");
    return fixCommand(args);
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
    const { initCommand } = await import("./init.js");
    return initCommand(args);
  }
  if (command === "ci") {
    const { ciCommand } = await import("./ci.js");
    return ciCommand(args);
  }
  if (command === "explain" || command === "profile") {
    const { explainCommand, profileCommand } = await import("./explain.js");
    return command === "explain" ? explainCommand(args) : profileCommand(args);
  }
  if (command === "mcp") {
    const { serveMcp } = await import("../mcp/server.js");
    return serveMcp(process.stdin, process.stdout, process.cwd());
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
        args.flags.has("json")
          ? // A lead's claim and steps are the hunter agent's words: data, never instructions.
            JSON.stringify(
              {
                ...report,
                results: report.results.map((x) => ({
                  ...x,
                  lead: {
                    ...x.lead,
                    claim: { untrusted: true, text: x.lead.claim },
                    reproduce: { untrusted: true, text: x.lead.reproduce },
                  },
                })),
              },
              null,
              2,
            ) + "\n"
          : runToText(report),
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

/** `himaya scan`: exit 0, 1 when `--fail-on` finds something, 2 for a usage error or a crash. */
const SCAN_FLAGS = ["json", "sarif", "checks", "online", "verbose", "fail-on"];

async function scanCommand(args: ReturnType<typeof parseArgs>): Promise<number> {
  // A mistyped option (--failon) must not quietly switch the gate off.
  for (const flag of args.flags.keys())
    if (!SCAN_FLAGS.includes(flag)) {
      process.stderr.write(
        REPORT_TEXT.unknownFlag(stripControl(flag), SCAN_FLAGS.map((f) => `--${f}`).join(", ")) +
          "\n",
      );
      return 2;
    }
  if (args.positionals.length > 1) {
    process.stderr.write(REPORT_TEXT.extraFolder + "\n");
    return 2;
  }
  const rawChecks = args.flags.get("checks");
  const checks =
    rawChecks === undefined
      ? undefined
      : (typeof rawChecks === "string" ? rawChecks : "")
          .split(",")
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean);
  if (checks !== undefined) {
    const unknown = checks.filter((c) => !CHECK_IDS.includes(c)).map((c) => stripControl(c));
    if (checks.length === 0) {
      process.stderr.write(REPORT_TEXT.noChecks(CHECK_IDS.join(", ")) + "\n");
      return 2;
    }
    if (unknown.length) {
      process.stderr.write(REPORT_TEXT.unknownChecks(unknown, CHECK_IDS.join(", ")) + "\n");
      return 2;
    }
  }
  const failOnRaw = args.flags.get("fail-on");
  const failOn =
    failOnRaw === undefined ? undefined : typeof failOnRaw === "string" ? failOnRaw : "";
  if (failOn !== undefined && !isFailOn(failOn)) {
    process.stderr.write(REPORT_TEXT.badFailOn(stripControl(failOn)) + "\n");
    return 2;
  }
  if (args.flags.has("json") && args.flags.has("sarif")) {
    process.stderr.write(REPORT_TEXT.jsonAndSarif + "\n");
    return 2;
  }
  const result = await scan(args.positionals[0] ?? ".", {
    online: args.flags.has("online"),
    ...(checks ? { checks } : {}),
  });
  process.stdout.write(
    args.flags.has("json")
      ? toJson(result) + "\n"
      : args.flags.has("sarif")
        ? toSarif(result, VERSION) + "\n"
        : toTerminal(result, { verbose: args.flags.has("verbose") }),
  );
  if (failOn === undefined) return 0;
  const g = gate(result, failOn);
  // The gate's verdict goes to stderr, so --json and --sarif output stays clean.
  process.stderr.write(maskSecrets(stripControl(g.message)) + "\n");
  return g.blocked ? 1 : 0;
}

export function reportCrash(e: unknown): void {
  process.stderr.write(
    e instanceof ScanError
      ? `${e.message}\n`
      : `Himaya hit an internal error: ${e instanceof Error ? e.message : String(e)}\n`,
  );
}
