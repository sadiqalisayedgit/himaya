/**
 * `himaya init --guard` (minimal, for the preview; the full `init` comes in M10). Adds exactly one
 * PreToolUse entry for Himaya Guard to `.claude/settings.json`, only after the user says yes.
 */
import { createInterface } from "node:readline/promises";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Args } from "./args.js";
import { isRecord, parseJson, parseJsonc } from "../engine/configs.js";
import { ensureReportsIgnored } from "../history/report.js";

export const GUARD_MATCHER = "Edit|Write|MultiEdit|Bash";
export const GUARD_COMMAND = "npx --no-install himaya guard";
export const STOP_COMMAND = "npx --no-install himaya guard --stop";

const ASK =
  "Himaya Guard checks each edit your coding agent makes and blocks a few dangerous ones (switching off row security, putting secret keys in the browser, changing Himaya's own tests, installing known-bad packages). It's a seatbelt, not a guarantee: scan and verify are still the real checks.\nAdd it to .claude/settings.json? (y/N) ";

type HookEntry = { matcher?: unknown; hooks?: unknown };

function hasCommand(entries: unknown, command: string): boolean {
  return (
    Array.isArray(entries) &&
    entries.some(
      (e: HookEntry) =>
        isRecord(e) &&
        Array.isArray(e.hooks) &&
        e.hooks.some((h: unknown) => isRecord(h) && h.command === command),
    )
  );
}

function hasGuard(hooks: unknown): boolean {
  return (
    isRecord(hooks) &&
    hasCommand(hooks.PreToolUse, GUARD_COMMAND) &&
    hasCommand(hooks.Stop, STOP_COMMAND)
  );
}

/**
 * Adds Guard's two entries (the edit gate on PreToolUse, the done gate on Stop) to a settings
 * object; returns false when both were already there.
 */
export function addGuardEntry(settings: Record<string, unknown>): boolean {
  const hooks = isRecord(settings.hooks) ? settings.hooks : {};
  if (hasGuard(hooks)) return false;
  const pre: unknown[] = Array.isArray(hooks.PreToolUse) ? hooks.PreToolUse : [];
  const stop: unknown[] = Array.isArray(hooks.Stop) ? hooks.Stop : [];
  if (!hasCommand(pre, GUARD_COMMAND))
    pre.push({ matcher: GUARD_MATCHER, hooks: [{ type: "command", command: GUARD_COMMAND }] });
  if (!hasCommand(stop, STOP_COMMAND))
    stop.push({ hooks: [{ type: "command", command: STOP_COMMAND }] });
  settings.hooks = { ...hooks, PreToolUse: pre, Stop: stop };
  return true;
}

/** Whether package.json pins himaya to an exact version in devDependencies (AGENT-01). */
export function pinned(folder: string): boolean {
  const path = join(folder, "package.json");
  if (!existsSync(path)) return false;
  const parsed = parseJson(readFileSync(path, "utf8"));
  const dev = parsed.ok && isRecord(parsed.value) ? parsed.value.devDependencies : undefined;
  const v = isRecord(dev) ? dev.himaya : undefined;
  return typeof v === "string" && /^\d+\.\d+\.\d+$/.test(v);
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
    const text = readFileSync(path, "utf8");
    const parsed = parseJsonc(text);
    if (!parsed.ok || !isRecord(parsed.value)) {
      process.stderr.write(".claude/settings.json can't be read, so Himaya left it alone.\n");
      return 1;
    }
    if (!parseJson(text).ok) {
      process.stderr.write(
        `.claude/settings.json has comments, which rewriting would lose. Add this to its "hooks" by hand instead:\n"PreToolUse": [{ "matcher": "${GUARD_MATCHER}", "hooks": [{ "type": "command", "command": "${GUARD_COMMAND}" }] }]\n`,
      );
      return 1;
    }
    settings = parsed.value;
  }
  if (hasGuard(settings.hooks)) {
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
  // Exposure reports describe weaknesses: init keeps them out of git (ARCHITECTURE).
  if (ensureReportsIgnored(folder)) process.stdout.write("Added .himaya/reports/ to .gitignore.\n");
  process.stdout.write(
    `Added Himaya Guard to .claude/settings.json (PreToolUse, ${GUARD_MATCHER}: ${GUARD_COMMAND}; Stop: ${STOP_COMMAND}).\n`,
  );
  if (!pinned(folder))
    process.stdout.write(
      'Pin himaya to an exact version in devDependencies (for example "himaya": "0.1.0", no ^ or ~), so the hook always runs the copy you reviewed.\n',
    );
  return 0;
}
