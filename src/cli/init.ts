/**
 * `himaya init [folder] [--yes] [--rules] [--guard] [--ci] [--owner USER]` (see src/init/init.ts).
 * In a terminal it asks its questions; without one (a coding agent running it) it does only what
 * the flags ask, and the rules and Guard still need `--yes` (the owner's answer, asked by the agent).
 */
import { createInterface } from "node:readline/promises";
import { flagString, type Args } from "./args.js";
import { runInit, type InitIO } from "../init/init.js";

export { GUARD_COMMAND, GUARD_MATCHER, STOP_COMMAND } from "../guard/install.js";
export { addGuardEntry, pinned } from "../init/init.js";

export async function initCommand(args: Args): Promise<number> {
  const interactive = process.stdin.isTTY === true && !args.flags.has("yes");
  const rl = interactive ? createInterface({ input: process.stdin, output: process.stdout }) : null;
  const io: InitIO = {
    interactive,
    ask: async (q) => (rl ? rl.question(q) : ""),
    say: (s) => {
      process.stdout.write(`${s}\n`);
    },
  };
  try {
    const owner = flagString(args, "owner");
    return await runInit(
      args.positionals[0] ?? ".",
      {
        yes: args.flags.has("yes"),
        rules: args.flags.has("rules"),
        guard: args.flags.has("guard"),
        ci: args.flags.has("ci"),
        ...(owner !== undefined ? { owner } : {}),
      },
      io,
    );
  } finally {
    rl?.close();
  }
}

/** The name the preview's tests and docs used for `init --guard`. */
export const initGuard = initCommand;
