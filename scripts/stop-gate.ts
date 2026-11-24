/**
 * The build's done gate (ROADMAP M0).
 *
 * Claude Code runs this as a Stop hook. It refuses to let a build session finish while
 * `npm run lint`, `npm run typecheck` or `npm test` fails, and gives up after three blocks in a
 * row so it can never trap the session.
 *
 * Exit codes: 0 = allow stop, 2 = block stop (stderr is shown to the agent).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MAX_BLOCKS = 3;
/** The hook in .claude/settings.local.json times out at 300 s; stay well inside it. */
export const TOTAL_BUDGET_MS = 270_000;
export const GAVE_UP_MESSAGE = "Stop gate gave up after 3 tries: the build is failing";
const STEPS = ["lint", "typecheck", "test"] as const;

type Step = (typeof STEPS)[number];
export type StepResult = { ok: boolean; output: string };
export type Runner = (step: Step, projectDir: string, timeoutMs: number) => StepResult;
export type GateResult = { exitCode: 0 | 2; message: string };

function readCount(stateFile: string): number {
  try {
    const parsed: unknown = JSON.parse(readFileSync(stateFile, "utf8"));
    if (typeof parsed === "object" && parsed !== null && "blocks" in parsed) {
      const blocks = parsed.blocks;
      if (typeof blocks === "number" && Number.isInteger(blocks) && blocks >= 0) return blocks;
    }
  } catch {
    // Missing or unreadable state counts as zero.
  }
  return 0;
}

function writeCount(stateFile: string, blocks: number): void {
  try {
    mkdirSync(join(stateFile, ".."), { recursive: true });
    writeFileSync(stateFile, JSON.stringify({ blocks }) + "\n");
  } catch {
    // A state file we can't write must never trap the session.
  }
}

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
  let output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (result.status === null) {
    output += `\n(stopped after ${Math.round(timeoutMs / 1000)} s: the step took too long)`;
  }
  return { ok: result.status === 0, output };
};

function lastLines(text: string, count: number): string {
  const lines = text.replace(/\s+$/, "").split("\n");
  return lines.slice(-count).join("\n");
}

export function runGate(projectDir: string, runner: Runner = npmRunner): GateResult {
  if (!existsSync(join(projectDir, "package.json"))) {
    return { exitCode: 0, message: "" };
  }
  const stateFile = join(projectDir, ".claude", "stop-gate-state.json");

  const started = Date.now();
  for (const step of STEPS) {
    const remaining = Math.max(10_000, TOTAL_BUDGET_MS - (Date.now() - started));
    const result = runner(step, projectDir, remaining);
    if (!result.ok) {
      const previous = readCount(stateFile);
      if (previous >= MAX_BLOCKS) {
        writeCount(stateFile, 0);
        return { exitCode: 0, message: GAVE_UP_MESSAGE };
      }
      writeCount(stateFile, previous + 1);
      const command = step === "test" ? "npm test" : `npm run ${step}`;
      return {
        exitCode: 2,
        message: `The build is failing: \`${command}\` failed (block ${previous + 1} of ${MAX_BLOCKS}). Fix it before finishing.\n${lastLines(result.output, 20)}`,
      };
    }
  }
  writeCount(stateFile, 0);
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
