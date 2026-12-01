/**
 * The build's done gate (ROADMAP M0).
 *
 * Claude Code runs this as a Stop hook. It refuses to let a build session finish while
 * `npm run lint`, `npm run typecheck` or `npm test` fails, and gives up after three blocks in a
 * row so it can never trap the session.
 *
 * It runs all of the checks, or none of them when the exact same code already passed: it
 * remembers a fingerprint of every tracked and new file's bytes, the Node version and the
 * installed packages from the last full pass, and says so visibly when it skips. Anything unusual
 * (a nested repository, a file git is told to treat as unchanged, a file it can't read) means no
 * fingerprint, so the checks run. Checks that run out of time are reported as that, not as a
 * failing build. Like the block count, the fingerprint lives in a local, ignored file: the gate is
 * a seatbelt, and CI, which always runs everything, is the wall.
 *
 * Exit codes: 0 = allow stop, 2 = block stop (stderr is shown to the agent).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

export const MAX_BLOCKS = 3;
/** The Stop hook's own timeout in .claude/settings.local.json (raised from 300 s; DECISIONS). */
export const HOOK_TIMEOUT_MS = 540_000;
/**
 * The checks' total budget. The full suite takes about 4–5 minutes on the build machine; this
 * leaves room inside the hook's timeout for the per-step minimum and two fingerprints.
 */
export const TOTAL_BUDGET_MS = 480_000;
/** Each step gets at least this long, even when the budget is nearly spent. */
export const MIN_STEP_MS = 10_000;
export const GAVE_UP_MESSAGE = "Stop gate gave up after 3 tries: the build is failing";
const STEPS = ["lint", "typecheck", "test"] as const;

type Step = (typeof STEPS)[number];
export type StepResult = { ok: boolean; output: string; timedOut?: boolean };
export type Runner = (step: Step, projectDir: string, timeoutMs: number) => StepResult;
export type GateResult = { exitCode: 0 | 2; message: string };
/** A fingerprint of the project's exact code state, or null when it can't be taken safely. */
export type Fingerprint = (projectDir: string) => string | null;

type State = { blocks: number; passed?: string; passedAt?: string };

function readState(stateFile: string): State {
  try {
    const parsed: unknown = JSON.parse(readFileSync(stateFile, "utf8"));
    if (typeof parsed === "object" && parsed !== null && "blocks" in parsed) {
      const blocks = parsed.blocks;
      if (typeof blocks === "number" && Number.isInteger(blocks) && blocks >= 0) {
        const passed =
          "passed" in parsed && typeof parsed.passed === "string" ? parsed.passed : null;
        const at =
          "passedAt" in parsed && typeof parsed.passedAt === "string" ? parsed.passedAt : "";
        return passed ? { blocks, passed, passedAt: at } : { blocks };
      }
    }
  } catch {
    // Missing or unreadable state counts as zero blocks and nothing passed.
  }
  return { blocks: 0 };
}

function writeState(stateFile: string, state: State): void {
  try {
    mkdirSync(join(stateFile, ".."), { recursive: true });
    writeFileSync(stateFile, JSON.stringify(state) + "\n");
  } catch {
    // A state file we can't write must never trap the session.
  }
}

/**
 * Hashes what the checks actually read: HEAD, the Node version, the installed packages' record
 * (`node_modules/.package-lock.json`), and for every tracked and new, not-ignored file its path,
 * its type and mode, and its raw bytes (a symlink's target). It never asks git to compare files,
 * so clean filters, line-ending rules and fsmonitor can't hide an edit. It returns null, so the
 * checks run, for anything it can't see into: an untracked folder or nested repository, a
 * submodule, a file git is told to treat as unchanged, or a file it can't read.
 */
export const gitFingerprint: Fingerprint = (projectDir) => {
  try {
    const git = (args: string[]): string =>
      execFileSync("git", ["-c", "core.fsmonitor=false", ...args], {
        cwd: projectDir,
        encoding: "utf8",
        maxBuffer: 200_000_000,
        stdio: ["ignore", "pipe", "ignore"],
      });
    // Lowercase tags mark "assume unchanged"; S marks "skip worktree"; mode 160000 a submodule.
    const tags = git(["ls-files", "-v", "-z"]).split("\0").filter(Boolean);
    if (tags.some((t) => /^[a-z]/.test(t) || t.startsWith("S "))) return null;
    if (/(^|\0)160000 /.test(git(["ls-files", "-s", "-z"]))) return null;
    const files = git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
      .split("\0")
      .filter(Boolean);
    if (files.some((f) => f.endsWith("/"))) return null;

    const hash = createHash("sha256");
    hash.update(`head\0${git(["rev-parse", "HEAD"]).trim()}\0node\0${process.version}\0`);
    try {
      hash.update(readFileSync(join(projectDir, "node_modules", ".package-lock.json")));
    } catch {
      hash.update("(no installed packages)");
    }
    for (const file of [...new Set(files)].sort()) {
      const path = join(projectDir, file);
      hash.update(`\0file\0${file}\0`);
      let st;
      try {
        st = lstatSync(path);
      } catch (e) {
        // A tracked file deleted from the folder: hashed as deleted, so the deletion counts.
        if (e instanceof Error && "code" in e && e.code === "ENOENT") {
          hash.update("(deleted)");
          continue;
        }
        return null;
      }
      if (st.isSymbolicLink()) hash.update(`link\0${readlinkSync(path)}`);
      else if (st.isFile())
        hash.update(`file\0${st.mode.toString(8)}\0`).update(readFileSync(path));
      else return null;
    }
    return hash.digest("hex");
  } catch {
    return null;
  }
};

export const npmRunner: Runner = (step, projectDir, timeoutMs) => {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const args = step === "test" ? ["test", "--silent"] : ["run", step, "--silent"];
  const result = spawnSync(npm, args, {
    cwd: projectDir,
    encoding: "utf8",
    shell: false,
    timeout: timeoutMs,
    env: { ...process.env, CI: "1", FORCE_COLOR: "0" },
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (result.status === null) return { ok: false, output, timedOut: true };
  return { ok: result.status === 0, output };
};

function lastLines(text: string, count: number): string {
  const lines = text.replace(/\s+$/, "").split("\n");
  return lines.slice(-count).join("\n");
}

const commandFor = (step: Step): string => (step === "test" ? "npm test" : `npm run ${step}`);

export function runGate(
  projectDir: string,
  runner: Runner = npmRunner,
  fingerprint: Fingerprint = gitFingerprint,
): GateResult {
  if (!existsSync(join(projectDir, "package.json"))) {
    return { exitCode: 0, message: "" };
  }
  const stateFile = join(projectDir, ".claude", "stop-gate-state.json");
  const before = fingerprint(projectDir);
  const state = readState(stateFile);
  if (before !== null && state.passed === before) {
    return {
      exitCode: 0,
      message: `Stop gate: nothing changed since the full pass${state.passedAt ? ` at ${state.passedAt}` : ""}, so the checks weren't run again.`,
    };
  }

  const started = Date.now();
  for (const step of STEPS) {
    const remaining = Math.max(MIN_STEP_MS, TOTAL_BUDGET_MS - (Date.now() - started));
    const result = runner(step, projectDir, remaining);
    if (result.timedOut) {
      // Not a failure: nothing was verified. Say so, and don't count it as a block.
      writeState(stateFile, { blocks: readState(stateFile).blocks });
      return {
        exitCode: 0,
        message: `Stop gate: \`${commandFor(step)}\` ran out of time after ${Math.round(remaining / 1000)} s, so this change was NOT verified here. CI runs every check on push.`,
      };
    }
    if (!result.ok) {
      const previous = readState(stateFile).blocks;
      if (previous >= MAX_BLOCKS) {
        writeState(stateFile, { blocks: 0 });
        return { exitCode: 0, message: GAVE_UP_MESSAGE };
      }
      writeState(stateFile, { blocks: previous + 1 });
      return {
        exitCode: 2,
        message: `The build is failing: \`${commandFor(step)}\` failed (block ${previous + 1} of ${MAX_BLOCKS}). Fix it before finishing.\n${lastLines(result.output, 20)}`,
      };
    }
  }
  // Remembered only if nothing changed while the checks ran; otherwise the next stop runs again.
  // (A file changed and changed back during the run isn't seen; DECISIONS notes the limit.)
  const after = fingerprint(projectDir);
  writeState(
    stateFile,
    after !== null && after === before
      ? {
          blocks: 0,
          passed: after,
          passedAt: new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC",
        }
      : { blocks: 0 },
  );
  return { exitCode: 0, message: "" };
}

function isMain(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("stop-gate.js") || entry.endsWith("stop-gate.ts");
}

if (isMain()) {
  const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
  const result = runGate(projectDir);
  if (result.exitCode === 2) {
    process.stderr.write(result.message + "\n");
  } else if (result.message) {
    // Exit 0 output on stderr isn't shown; a JSON systemMessage on stdout is shown to the user.
    process.stdout.write(JSON.stringify({ systemMessage: result.message }) + "\n");
    process.stderr.write(result.message + "\n");
  }
  process.exit(result.exitCode);
}
