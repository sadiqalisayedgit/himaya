/**
 * `himaya guard`: Claude Code's PreToolUse hook (docs/ARCHITECTURE.md: Himaya Guard). Reads the
 * proposed tool call from stdin, rebuilds the file as it would be after the edit (in memory, never
 * written), and checks the red lines. Exit 2 with one sentence blocks the call; exit 0 lets it
 * through silently; any problem in Guard itself exits 1, which never blocks (fails open).
 */
import { join, resolve } from "node:path";
import { isRecord } from "../engine/configs.js";
import { emptyProfile, parseProfile, PROFILE_FILE, type Profile } from "../engine/profile.js";
import { fileBlocks, readIfFile, relPath, type Block, type FileChange } from "./redlines.js";
import { bashBlocks } from "./bash.js";
import { GUARD_COPY } from "../copy/guard.js";
import { FIXED_RULES } from "./rules.js";

export type GuardOutcome = { code: 0 | 1 | 2; message: string; rule?: string };

class Malformed extends Error {}

const str = (v: unknown, what: string): string => {
  if (typeof v !== "string") throw new Malformed(`${what} is missing`);
  return v;
};

/** The file as it would be after the edit, or null when the edit can't apply (Claude Code refuses it anyway). */
function applyEdits(
  before: string | null,
  edits: readonly { old_string: string; new_string: string; replace_all?: boolean }[],
): string | null {
  let text = before ?? "";
  for (const e of edits) {
    if (e.old_string === "") {
      if (before !== null && text !== "") return null;
      text = e.new_string;
      continue;
    }
    if (!text.includes(e.old_string)) return null;
    text = e.replace_all
      ? text.split(e.old_string).join(e.new_string)
      : text.replace(e.old_string, () => e.new_string);
  }
  return text;
}

function editList(
  input: Record<string, unknown>,
): { old_string: string; new_string: string; replace_all?: boolean }[] {
  const one = (e: unknown, i: number) => {
    if (!isRecord(e)) throw new Malformed(`edit ${i} isn't an object`);
    return {
      old_string: str(e.old_string, "old_string"),
      new_string: str(e.new_string, "new_string"),
      replace_all: e.replace_all === true,
    };
  };
  if (Array.isArray(input.edits)) return input.edits.map(one);
  return [one(input, 0)];
}

/** The profile from himaya.md at the project root; an empty one when there's none or it's unreadable. */
function loadGuardProfile(root: string): Profile {
  const text = readIfFile(join(root, PROFILE_FILE));
  return text === null ? emptyProfile() : parseProfile(text);
}

export function guardCheck(raw: string): GuardOutcome {
  let call: unknown;
  try {
    call = JSON.parse(raw);
  } catch {
    return { code: 1, message: GUARD_COPY.failedOpen("its input wasn't valid JSON") };
  }
  try {
    if (!isRecord(call)) throw new Malformed("the input isn't an object");
    const tool = str(call.tool_name, "tool_name");
    const input = call.tool_input;
    if (!isRecord(input)) throw new Malformed("tool_input is missing");
    const root = resolve(typeof call.cwd === "string" ? call.cwd : process.cwd());
    const profile = loadGuardProfile(root);
    let blocks: Block[] = [];
    if (tool === "Bash") {
      blocks = bashBlocks(str(input.command, "command"), root, profile);
    } else if (tool === "Write" || tool === "Edit" || tool === "MultiEdit") {
      const abs = resolve(root, str(input.file_path, "file_path"));
      const path = relPath(root, abs);
      if (path === null) return { code: 0, message: "" };
      const before = readIfFile(abs);
      const after =
        tool === "Write" ? str(input.content, "content") : applyEdits(before, editList(input));
      if (after === null) return { code: 0, message: "" };
      const change: FileChange = { root, path, before, after };
      blocks = fileBlocks(change, profile);
    } else {
      return { code: 0, message: "" };
    }
    // Red lines protecting Himaya's own files can never be switched off (profile.ts drops them too).
    const off = new Set(
      profile.guardIgnore.map((g) => g.rule.toUpperCase()).filter((r) => !FIXED_RULES.has(r)),
    );
    const live = blocks.filter((b) => !off.has(b.rule));
    const first = live[0];
    return first ? { code: 2, message: first.message, rule: first.rule } : { code: 0, message: "" };
  } catch (e) {
    const why = e instanceof Malformed ? e.message : "an internal error";
    return { code: 1, message: GUARD_COPY.failedOpen(why) };
  }
}

const TIME_LIMIT_MS = 5_000;
const MAX_INPUT = 10_000_000;

export type GuardIo = {
  input: AsyncIterable<unknown>;
  err: (text: string) => void;
  limitMs: number;
  check: (raw: string) => GuardOutcome;
};

const defaultIo = (): GuardIo => ({
  input: process.stdin,
  err: (t) => void process.stderr.write(t),
  limitMs: TIME_LIMIT_MS,
  check: guardCheck,
});

async function readAll(input: AsyncIterable<unknown>): Promise<{ text: string } | "too-large"> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of input) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += b.length;
    if (size > MAX_INPUT) return "too-large";
    chunks.push(b);
  }
  return { text: Buffer.concat(chunks).toString("utf8") };
}

/**
 * Reads the hook input, checks it, and returns the exit code. Too slow, too large or a crash in
 * Guard itself all fail open with exit 1, never 2. (The check itself is synchronous and bounded by
 * the input limit: 20,000 SQL statements take about 0.15 s.)
 */
export async function guardMain(io: GuardIo = defaultIo()): Promise<number> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<"timeout">((res) => {
    timer = setTimeout(() => res("timeout"), io.limitMs);
    timer.unref();
  });
  try {
    const raw = await Promise.race([readAll(io.input), timeout]);
    if (raw === "timeout") {
      io.err(GUARD_COPY.failedOpen("it took too long") + "\n");
      return 1;
    }
    if (raw === "too-large") {
      io.err(GUARD_COPY.failedOpen("its input was too large") + "\n");
      return 1;
    }
    const r = io.check(raw.text);
    if (r.message) io.err(r.message + "\n");
    return r.code;
  } catch {
    io.err(GUARD_COPY.failedOpen("an internal error") + "\n");
    return 1;
  } finally {
    clearTimeout(timer);
  }
}
