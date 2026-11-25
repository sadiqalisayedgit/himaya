/**
 * `himaya init --guard` (minimal, for the preview; the full `init` comes in M10). Adds exactly one
 * PreToolUse entry for Himaya Guard to `.claude/settings.json`, only after the user says yes.
 */
import { createInterface } from "node:readline/promises";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Args } from "./args.js";
import { isRecord, parseJsonc } from "../engine/configs.js";

export const GUARD_MATCHER = "Edit|Write|MultiEdit|Bash";
export const GUARD_COMMAND = "npx --no-install himaya guard";

const ASK =
  "Himaya Guard checks each edit your coding agent makes and blocks a few dangerous ones (switching off row security, putting secret keys in the browser, changing Himaya's own tests, installing known-bad packages). It's a seatbelt, not a guarantee: scan and verify are still the real checks.\nAdd it to .claude/settings.json? (y/N) ";

type HookEntry = { matcher?: unknown; hooks?: unknown };

function hasGuard(entries: unknown): boolean {
  return (
    Array.isArray(entries) &&
    entries.some(
      (e: HookEntry) =>
        isRecord(e) &&
        Array.isArray(e.hooks) &&
        e.hooks.some((h: unknown) => isRecord(h) && h.command === GUARD_COMMAND),
    )
  );
}

/** Adds the Guard entry to a settings object; returns false when it was already there. */
export function addGuardEntry(settings: Record<string, unknown>): boolean {
  const hooks = isRecord(settings.hooks) ? settings.hooks : {};
  const pre: unknown[] = Array.isArray(hooks.PreToolUse) ? hooks.PreToolUse : [];
  if (hasGuard(pre)) return false;
  pre.push({ matcher: GUARD_MATCHER, hooks: [{ type: "command", command: GUARD_COMMAND }] });
  settings.hooks = { ...hooks, PreToolUse: pre };
  return true;
}

export async function initGuard(args: Args): Promise<number> {
  if (!args.flags.has("guard")) {
    process.stderr.write("For now, init only adds Himaya Guard: himaya init --guard [folder]\n");
    return 1;
  }
  const folder = args.positionals[0] ?? ".";
  const dir = join(folder, ".claude");
  const path = join(dir, "settings.json");
  let settings: Record<string, unknown> = {};
  if (existsSync(path)) {
    if (lstatSync(path).isSymbolicLink()) {
      process.stderr.write(".claude/settings.json is a link; Himaya won't write through it.\n");
      return 1;
    }
    const parsed = parseJsonc(readFileSync(path, "utf8"));
    if (!parsed.ok || !isRecord(parsed.value)) {
      process.stderr.write(".claude/settings.json can't be read, so Himaya left it alone.\n");
      return 1;
    }
    settings = parsed.value;
  }
  if (hasGuard(isRecord(settings.hooks) ? settings.hooks.PreToolUse : undefined)) {
    process.stdout.write("Himaya Guard is already on.\n");
    return 0;
  }
  let yes = args.flags.has("yes");
  if (!yes) {
    if (!process.stdin.isTTY) {
      process.stderr.write(
        "Himaya adds Guard only after a yes. Run this in a terminal, or add --yes once the owner agrees.\n",
      );
      return 1;
    }
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    yes = /^y(es)?$/i.test((await rl.question(ASK)).trim());
    rl.close();
  }
  if (!yes) {
    process.stdout.write("Guard not added.\n");
    return 0;
  }
  addGuardEntry(settings);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(path, JSON.stringify(settings, null, 2) + "\n");
  process.stdout.write(
    `Added Himaya Guard to .claude/settings.json (PreToolUse, ${GUARD_MATCHER}: ${GUARD_COMMAND}). Keep himaya pinned to an exact version in devDependencies.\n`,
  );
  return 0;
}
