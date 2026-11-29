/**
 * Runs tests in a workspace and records only what the engine needs to decide: exit code, whether
 * it timed out, a cleaned tail of the output, and how long it took. No shell is ever used; the
 * environment is minimal (never the user's own secrets); the whole process group is stopped on a
 * time limit.
 */
import { spawn } from "node:child_process";
import { join } from "node:path";
import type { Framework } from "./schemas.js";
import { maskSecrets } from "../engine/mask.js";
import { stripControl } from "../engine/text.js";

export const RUN_TIMEOUT_MS = 60_000;
const MAX_OUTPUT = 200_000;

export type RunResult = {
  argv: string[];
  exitCode: number | null;
  timedOut: boolean;
  /** Last part of stdout and stderr, control characters removed and secrets masked. */
  output: string;
  durationMs: number;
};

/** Extra environment for every run: proxies that refuse outside connections (best effort). */
export type RunEnv = Record<string, string>;

export function baseEnv(ws: string, extra: RunEnv = {}): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    HOME: join(ws, ".himaya-home"),
    TMPDIR: process.env.TMPDIR ?? "/tmp",
    LANG: "C.UTF-8",
    CI: "1",
    NO_COLOR: "1",
    FORCE_COLOR: "0",
    NODE_ENV: "test",
    PYTHONDONTWRITEBYTECODE: "1",
    PYTHONNOUSERSITE: "1",
    PYTHONHASHSEED: "0",
    ...extra,
  };
}

export function testArgv(framework: Framework, rel: string): string[] {
  switch (framework) {
    case "unittest":
      return ["python3", "-B", "-m", "unittest", rel];
    case "pytest":
      return ["python3", "-B", "-m", "pytest", "-q", "-p", "no:cacheprovider", rel];
    case "node:test":
      // Ask for TAP: newer Node versions print the human-readable "spec" format by default, even
      // when the output isn't a terminal, and the engine reads TAP.
      return ["node", "--test", "--test-reporter=tap", rel];
    case "vitest":
      return ["npx", "--no-install", "vitest", "run", rel];
    case "jest":
      return ["npx", "--no-install", "jest", rel];
    case "go":
      return ["go", "test", "./..."];
  }
}

export function run(
  argv: readonly string[],
  cwd: string,
  env: Record<string, string>,
  timeoutMs = RUN_TIMEOUT_MS,
): Promise<RunResult> {
  const started = Date.now();
  const [cmd, ...args] = argv;
  return new Promise((resolve) => {
    if (!cmd) {
      resolve({
        argv: [...argv],
        exitCode: null,
        timedOut: false,
        output: "empty command",
        durationMs: 0,
      });
      return;
    }
    const child = spawn(cmd, args, {
      cwd,
      env,
      shell: false,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    const take = (chunk: Buffer) => {
      out += chunk.toString("utf8");
      if (out.length > MAX_OUTPUT * 2) out = out.slice(-MAX_OUTPUT);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }, timeoutMs);
    const finish = (code: number | null) => {
      clearTimeout(timer);
      resolve({
        argv: [...argv],
        exitCode: timedOut ? null : code,
        timedOut,
        output: maskSecrets(stripControl(out.slice(-MAX_OUTPUT))),
        durationMs: Date.now() - started,
      });
    };
    child.on("error", (e) => {
      out += `\n${e.message}`;
      finish(null);
    });
    child.on("close", (code) => {
      // Stop anything the test left running in the background.
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // Already gone.
      }
      finish(code);
    });
  });
}
