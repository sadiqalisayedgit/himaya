import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GAVE_UP_MESSAGE, runGate, type Runner } from "../scripts/stop-gate.js";

const dirs: string[] = [];
function tempProject(withPackageJson: boolean): string {
  const dir = mkdtempSync(join(tmpdir(), "himaya-stopgate-"));
  dirs.push(dir);
  if (withPackageJson) writeFileSync(join(dir, "package.json"), "{}\n");
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const passing: Runner = () => ({ ok: true, output: "" });
const failingTest: Runner = (step) =>
  step === "test"
    ? { ok: false, output: Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n") }
    : { ok: true, output: "" };

describe("stop gate", () => {
  it("allows stopping when there is no package.json", () => {
    expect(runGate(tempProject(false), failingTest)).toEqual({ exitCode: 0, message: "" });
  });

  it("allows stopping when lint, typecheck and test pass", () => {
    expect(runGate(tempProject(true), passing).exitCode).toBe(0);
  });

  it("blocks three times on a failing test, shows the last 20 lines, then gives up", () => {
    const dir = tempProject(true);
    for (let i = 1; i <= 3; i++) {
      const result = runGate(dir, failingTest);
      expect(result.exitCode).toBe(2);
      expect(result.message).toContain("`npm test` failed");
      expect(result.message).toContain("line 30");
      expect(result.message).toContain("line 11");
      expect(result.message).not.toContain("line 10\n");
    }
    const gaveUp = runGate(dir, failingTest);
    expect(gaveUp).toEqual({ exitCode: 0, message: GAVE_UP_MESSAGE });
  });

  it("names the failing step when lint or typecheck fails", () => {
    const failLint: Runner = (step) => ({ ok: step !== "lint", output: "lint broke" });
    const failTypes: Runner = (step) => ({ ok: step !== "typecheck", output: "types broke" });
    expect(runGate(tempProject(true), failLint).message).toContain("`npm run lint` failed");
    expect(runGate(tempProject(true), failTypes).message).toContain("`npm run typecheck` failed");
  });

  it("gives every step a timeout inside the hook's 300 s limit", () => {
    const seen: number[] = [];
    runGate(tempProject(true), (_step, _dir, timeoutMs) => {
      seen.push(timeoutMs);
      return { ok: true, output: "" };
    });
    expect(seen).toHaveLength(3);
    for (const t of seen) expect(t).toBeLessThanOrEqual(270_000);
  });

  it("resets the count after a pass", () => {
    const dir = tempProject(true);
    runGate(dir, failingTest);
    runGate(dir, failingTest);
    runGate(dir, passing);
    const state: unknown = JSON.parse(
      readFileSync(join(dir, ".claude", "stop-gate-state.json"), "utf8"),
    );
    expect(state).toEqual({ blocks: 0 });
    expect(runGate(dir, failingTest).exitCode).toBe(2);
  });

  it("really runs npm: a deliberately failing test blocks, then the gate gives up", () => {
    const dir = tempProject(false);
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "stop-gate-probe",
        private: true,
        scripts: {
          lint: 'node -e "process.exit(0)"',
          typecheck: 'node -e "process.exit(0)"',
          test: "node -e \"console.error('deliberately failing test'); process.exit(1)\"",
        },
      }),
    );
    const script = resolve(import.meta.dirname, "..", "scripts", "stop-gate.ts");
    const run = () =>
      spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", script], {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
      });
    const result = run();
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("deliberately failing test");
    expect(result.stderr).toContain("(block 1 of 3)");
    // Counting blocks is covered above with a stand-in runner; real npm needs only the first block
    // and the give-up, so start from two recorded blocks.
    writeFileSync(join(dir, ".claude", "stop-gate-state.json"), JSON.stringify({ blocks: 2 }));
    const third = run();
    expect(third.status).toBe(2);
    expect(third.stderr).toContain("deliberately failing test");
    expect(third.stderr).toContain("(block 3 of 3)");
    const last = run();
    expect(last.status).toBe(0);
    expect(last.stderr).toContain(GAVE_UP_MESSAGE);
    expect(last.stdout).toContain('"systemMessage"');
  }, 120_000);
});
