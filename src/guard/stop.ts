/**
 * `himaya guard --stop`: Claude Code's Stop hook, the done gate (docs/ARCHITECTURE.md: Himaya
 * Guard). Compares the working tree with the last commit through the consequence diff:
 *   - a broken promise: exit 2 with one sentence, so the agent keeps working;
 *   - wider access without a broken promise: sent back once per distinct change, to show the
 *     owner the 🔓 lines before finishing;
 *   - never a trap: after three blocks in a row on the same change it lets the agent stop and
 *     shows the owner a visible warning;
 *   - fails open: an internal error or a run over 30 seconds exits 1, which never blocks.
 * Its memory is `.himaya/guard-state.json`, kept out of git.
 */
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { isRecord, parseJson } from "../engine/configs.js";
import { sha256 } from "../engine/hash.js";
import { hasHistory } from "../history/git.js";
import { consequenceDiff } from "../diff/run.js";
import type { Change } from "../diff/compare.js";
import { SNAPSHOT_FILES, resolveCommit } from "../diff/snapshot.js";
import { walkProject } from "../engine/files.js";
import { GUARD_COPY } from "../copy/guard.js";

export const STATE_FILE = ".himaya/guard-state.json";
const LIMIT_MS = 30_000;
const MAX_BLOCKS = 3;

export type StopOutcome = { code: 0 | 1 | 2; stderr: string; stdout: string };

type State = {
  shown: string[];
  blocks: { change: string; count: number } | null;
  /** The last diff, for an unchanged working tree (the agent often tries to stop repeatedly). */
  last?: { key: string; changes: Change[] };
};

/** No part of `rel` under `root` may be a link. */
function noLinks(root: string, rel: string): boolean {
  let at = root;
  for (const part of rel.split("/")) {
    at = join(at, part);
    try {
      if (lstatSync(at).isSymbolicLink()) return false;
    } catch {
      return true;
    }
  }
  return true;
}

function readState(root: string): State {
  const path = join(root, STATE_FILE);
  if (!noLinks(root, STATE_FILE) || !existsSync(path)) return { shown: [], blocks: null };
  const parsed = parseJson(readFileSync(path, "utf8"));
  const v = parsed.ok && isRecord(parsed.value) ? parsed.value : {};
  const shown = Array.isArray(v.shown)
    ? v.shown.filter((x): x is string => typeof x === "string")
    : [];
  const b = isRecord(v.blocks) ? v.blocks : null;
  const last =
    isRecord(v.last) && typeof v.last.key === "string" && Array.isArray(v.last.changes)
      ? {
          key: v.last.key,
          changes: v.last.changes.filter(
            (c): c is Change =>
              isRecord(c) &&
              typeof c.key === "string" &&
              typeof c.sentence === "string" &&
              ["wider", "narrower", "broken-promise", "promise-kept"].includes(String(c.kind)),
          ),
        }
      : undefined;
  return {
    ...(last ? { last } : {}),
    shown: shown.slice(-200),
    blocks:
      b && typeof b.change === "string" && typeof b.count === "number"
        ? { change: b.change, count: b.count }
        : null,
  };
}

/** Saves the state, and keeps it out of git; never writes through a link. */
function writeState(root: string, state: State): void {
  if (!noLinks(root, STATE_FILE) || !noLinks(root, ".gitignore")) return;
  const ignore = join(root, ".gitignore");
  const text = existsSync(ignore) ? readFileSync(ignore, "utf8") : "";
  if (!/^\/?\.himaya\/guard-state\.json$/m.test(text))
    appendFileSync(ignore, `${text && !text.endsWith("\n") ? "\n" : ""}.himaya/guard-state.json\n`);
  mkdirSync(join(root, ".himaya"), { recursive: true });
  writeFileSync(join(root, STATE_FILE), JSON.stringify(state, null, 2) + "\n");
}

/** The last commit plus the content of every file the diff reads in the working tree. */
function treeKey(root: string): string {
  const head = resolveCommit(root, "HEAD") ?? "";
  const parts = walkProject(root)
    .files.filter(
      (f) =>
        SNAPSHOT_FILES.test(f.path) &&
        !f.tooLarge &&
        f.path !== STATE_FILE &&
        f.path !== ".gitignore",
    )
    .map((f) => `${f.path}\u0000${sha256(readFileSync(f.abs))}`)
    .sort();
  return sha256([head, ...parts].join("\n"));
}

const changeId = (changes: readonly Change[]) =>
  sha256(
    changes
      .map((c) => `${c.kind}:${c.key}`)
      .sort()
      .join("\n"),
  ).slice(0, 16);

export async function stopCheck(raw: string, limitMs = LIMIT_MS): Promise<StopOutcome> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const input: unknown = JSON.parse(raw);
    const root = resolve(
      isRecord(input) && typeof input.cwd === "string" ? input.cwd : process.cwd(),
    );
    if (!hasHistory(root)) return { code: 0, stderr: "", stdout: "" };
    const timeout = new Promise<"timeout">((res) => {
      timer = setTimeout(() => res("timeout"), limitMs);
      timer.unref();
    });
    const key = treeKey(root);
    const remembered = readState(root).last;
    let changes: Change[];
    if (remembered && remembered.key === key) changes = remembered.changes;
    else {
      const diff = await Promise.race([consequenceDiff(root, "HEAD"), timeout]);
      if (diff === "timeout")
        return {
          code: 1,
          stderr: GUARD_COPY.failedOpen("the done check took too long") + "\n",
          stdout: "",
        };
      changes = diff.changes;
      writeState(root, { ...readState(root), last: { key, changes } });
    }
    const broken = changes.filter((c) => c.kind === "broken-promise");
    const wider = changes.filter((c) => c.kind === "wider");
    if (!broken.length && !wider.length) {
      const state = readState(root);
      if (state.blocks) writeState(root, { ...state, blocks: null });
      return { code: 0, stderr: "", stdout: "" };
    }
    const state = readState(root);
    const id = changeId([...broken, ...wider]);
    const count = state.blocks?.change === id ? state.blocks.count : 0;
    if (broken.length) {
      if (count >= MAX_BLOCKS) {
        writeState(root, { ...state, blocks: null });
        // Never a trap: the agent may stop, and the owner sees the broken promise.
        return {
          code: 0,
          stderr: "",
          stdout:
            JSON.stringify({
              systemMessage: GUARD_COPY.stopGaveUp(broken.map((b) => b.sentence)),
            }) + "\n",
        };
      }
      writeState(root, { ...state, blocks: { change: id, count: count + 1 } });
      return {
        code: 2,
        stderr: GUARD_COPY.stopBroken(broken[0]?.sentence ?? "") + "\n",
        stdout: "",
      };
    }
    if (state.shown.includes(id)) return { code: 0, stderr: "", stdout: "" };
    writeState(root, { ...state, shown: [...state.shown, id], blocks: null });
    return {
      code: 2,
      stderr: GUARD_COPY.stopWider(wider.map((w) => w.sentence)) + "\n",
      stdout: "",
    };
  } catch {
    return {
      code: 1,
      stderr: GUARD_COPY.failedOpen("the done check had a problem") + "\n",
      stdout: "",
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Reads the Stop hook input, checks, prints and returns the exit code. */
export async function stopMain(): Promise<number> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin)
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  const r = await stopCheck(Buffer.concat(chunks).toString("utf8").slice(0, 1_000_000));
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  return r.code;
}
