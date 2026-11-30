/** How Himaya Guard appears in `.claude/settings.json`: shared by `init --guard` and `scan`. */
import { isRecord } from "../engine/configs.js";

export const GUARD_MATCHER = "Edit|Write|MultiEdit|Bash";
export const GUARD_COMMAND = "npx --no-install himaya guard";
export const STOP_COMMAND = "npx --no-install himaya guard --stop";

type HookEntry = { matcher?: unknown; hooks?: unknown };

export function hasCommand(entries: unknown, command: string): boolean {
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

/** Both of Guard's entries are there: the edit gate on PreToolUse and the done gate on Stop. */
export function hasGuard(hooks: unknown): boolean {
  return (
    isRecord(hooks) &&
    hasCommand(hooks.PreToolUse, GUARD_COMMAND) &&
    hasCommand(hooks.Stop, STOP_COMMAND)
  );
}
