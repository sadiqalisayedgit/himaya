/**
 * `himaya guard --stop`: Claude Code's Stop hook, the done gate (docs/ARCHITECTURE.md: Himaya
 * Guard). Compares the project now with the commit the agent's session started from (so
 * committing first doesn't get past it), through the consequence diff:
 *   - a broken promise: exit 2 with one sentence, so the agent keeps working;
 *   - wider access, a promise Himaya can no longer check, or a table it couldn't check: sent back
 *     once per distinct change, to show the owner before finishing;
 *   - never a trap: after three blocks in a row it lets the agent stop and shows the owner a
 *     visible warning, and doesn't block that change again;
 *   - fails open: an internal error or a run over 30 seconds exits 1, which never blocks.
 * Its memory lives in the temp folder, outside the project (so nothing in the repo changes). It
 * is a convenience for the gate, not a security boundary: the CI gate is the wall.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isRecord, parseJson } from "../engine/configs.js";
import { sha256 } from "../engine/hash.js";
import { walkProject } from "../engine/files.js";
import { hasHistory } from "../history/git.js";
import { consequenceDiff } from "../diff/run.js";
import type { Change } from "../diff/compare.js";
import { SNAPSHOT_FILES, resolveCommit, sameAsCommit } from "../diff/snapshot.js";
import { GUARD_COPY } from "../copy/guard.js";

const LIMIT_MS = 30_000;
const MAX_BLOCKS = 3;

export type StopOutcome = { code: 0 | 1 | 2; stderr: string; stdout: string };

type State = {
  /** Session id → the commit the session started from ("none" when there was no history). */
  sessions: Record<string, string>;
  /** Changes already shown to the owner, or given up on after three blocks. */
  shown: string[];
  gaveUp: string[];
  /** Blocks in a row, whatever changed in between. */
  blocks: number;
  last?: { key: string; changes: Change[]; unknown: string[] };
};

const empty = (): State => ({ sessions: {}, shown: [], gaveUp: [], blocks: 0 });

/** The state file for this project: in the temp folder, never inside the project. */
export function statePath(root: string): string {
  return join(tmpdir(), "himaya-guard", `${sha256(realpathSync(root)).slice(0, 24)}.json`);
}

const strings = (x: unknown) =>
  Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : [];

function readState(root: string): State {
  const path = statePath(root);
  try {
    if (!existsSync(path) || lstatSync(path).isSymbolicLink()) return empty();
    const parsed = parseJson(readFileSync(path, "utf8"));
    if (!parsed.ok || !isRecord(parsed.value)) return empty();
    const v = parsed.value;
    const sessions = isRecord(v.sessions)
      ? Object.fromEntries(
          Object.entries(v.sessions).filter((e): e is [string, string] => typeof e[1] === "string"),
        )
      : {};
    const last =
      isRecord(v.last) && typeof v.last.key === "string" && Array.isArray(v.last.changes)
        ? {
            key: v.last.key,
            changes: v.last.changes.filter(
              (c): c is Change =>
                isRecord(c) &&
                typeof c.key === "string" &&
                typeof c.sentence === "string" &&
                typeof c.kind === "string",
            ),
            unknown: strings(v.last.unknown),
          }
        : undefined;
    return {
      sessions,
      shown: strings(v.shown).slice(-200),
      gaveUp: strings(v.gaveUp).slice(-200),
      blocks: typeof v.blocks === "number" ? v.blocks : 0,
      ...(last ? { last } : {}),
    };
  } catch {
    return empty();
  }
}

function writeState(root: string, state: State): void {
  const path = statePath(root);
  try {
    mkdirSync(join(tmpdir(), "himaya-guard"), { recursive: true, mode: 0o700 });
    if (existsSync(path) && lstatSync(path).isSymbolicLink()) return;
    const sessions = Object.fromEntries(Object.entries(state.sessions).slice(-50));
    writeFileSync(path, JSON.stringify({ ...state, sessions }) + "\n", { mode: 0o600 });
  } catch {
    // Without memory the gate still works; it just recomputes.
  }
}

/** The compared commits plus the content of every file the diff reads in the working tree. */
function treeKey(root: string, commits: string): string {
  const parts = walkProject(root)
    .files.filter((f) => SNAPSHOT_FILES.test(f.path) && !f.tooLarge)
    .map((f) => `${f.path}\u0000${sha256(readFileSync(f.abs))}`)
    .sort();
  return sha256([commits, ...parts].join("\n"));
}

const changeId = (changes: readonly Change[], unknown: readonly string[]) =>
  sha256([...changes.map((c) => `${c.kind}:${c.key}`), ...unknown].sort().join("\n")).slice(0, 16);

const pass = (): StopOutcome => ({ code: 0, stderr: "", stdout: "" });
const tell = (message: string): StopOutcome => ({
  code: 0,
  stderr: "",
  stdout: JSON.stringify({ systemMessage: message }) + "\n",
});

export async function stopCheck(raw: string, limitMs = LIMIT_MS): Promise<StopOutcome> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const input: unknown = JSON.parse(raw);
    if (!isRecord(input)) throw new Error("bad input");
    const root = resolve(typeof input.cwd === "string" ? input.cwd : process.cwd());
    const session =
      typeof input.session_id === "string" ? input.session_id.slice(0, 100) : "unknown";
    const state = readState(root);
    if (!hasHistory(root)) {
      // Visible once per session: the gate can't compare without a commit.
      if (state.sessions[session] === "none") return pass();
      writeState(root, { ...state, sessions: { ...state.sessions, [session]: "none" } });
      return tell(GUARD_COPY.stopNoHistory);
    }
    const head = resolveCommit(root, "HEAD");
    if (!head) return pass();
    const started = state.sessions[session];
    const base = started && started !== "none" ? started : head;
    state.sessions[session] = base;

    // Nothing the diff reads differs from where the session started: nothing to show.
    if (sameAsCommit(root, base)) {
      writeState(root, { ...state, blocks: 0 });
      return pass();
    }
    const key = treeKey(root, `${base}:${head}`);
    let changes: Change[];
    let unknown: string[];
    if (state.last?.key === key) ({ changes, unknown } = state.last);
    else {
      const timeout = new Promise<"timeout">((res) => {
        timer = setTimeout(() => res("timeout"), limitMs);
        timer.unref();
      });
      const diff = await Promise.race([consequenceDiff(root, base), timeout]);
      if (diff === "timeout")
        return {
          code: 1,
          stderr: GUARD_COPY.failedOpen("the done check took too long") + "\n",
          stdout: "",
        };
      ({ changes, unknown } = diff);
      state.last = { key, changes, unknown };
    }

    const broken = changes.filter((c) => c.kind === "broken-promise");
    const wider = changes.filter((c) => c.kind === "wider" || c.kind === "promise-unchecked");
    const id = changeId([...broken, ...wider], unknown);
    if ((!broken.length && !wider.length && !unknown.length) || state.gaveUp.includes(id)) {
      writeState(root, { ...state, blocks: 0 });
      return pass();
    }
    if (broken.length) {
      if (state.blocks >= MAX_BLOCKS) {
        // Never a trap: the agent may stop, and the owner sees the broken promise.
        writeState(root, { ...state, blocks: 0, gaveUp: [...state.gaveUp, id] });
        return tell(GUARD_COPY.stopGaveUp(broken.map((b) => b.sentence)));
      }
      writeState(root, { ...state, blocks: state.blocks + 1 });
      return {
        code: 2,
        stderr: GUARD_COPY.stopBroken(broken[0]?.sentence ?? "") + "\n",
        stdout: "",
      };
    }
    if (state.shown.includes(id)) {
      writeState(root, { ...state, blocks: 0 });
      return pass();
    }
    writeState(root, { ...state, shown: [...state.shown, id], blocks: 0 });
    return {
      code: 2,
      stderr: GUARD_COPY.stopWider([...wider.map((w) => w.sentence), ...unknown]) + "\n",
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
