import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  unlinkSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  GAVE_UP_MESSAGE,
  gitFingerprint,
  HOOK_TIMEOUT_MS,
  MIN_STEP_MS,
  runGate,
  TOTAL_BUDGET_MS,
  type Fingerprint,
  type Runner,
} from "../scripts/stop-gate.js";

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
/** No fingerprint: the gate runs every time (as outside a git repository). */
const noFp: Fingerprint = () => null;
const failingTest: Runner = (step) =>
  step === "test"
    ? { ok: false, output: Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n") }
    : { ok: true, output: "" };

describe("stop gate", () => {
  it("allows stopping when there is no package.json", () => {
    expect(runGate(tempProject(false), failingTest, noFp)).toEqual({ exitCode: 0, message: "" });
  });

  it("allows stopping when lint, typecheck and test pass", () => {
    expect(runGate(tempProject(true), passing, noFp).exitCode).toBe(0);
  });

  it("blocks three times on a failing test, shows the last 20 lines, then gives up", () => {
    const dir = tempProject(true);
    for (let i = 1; i <= 3; i++) {
      const result = runGate(dir, failingTest, noFp);
      expect(result.exitCode).toBe(2);
      expect(result.message).toContain("`npm test` failed");
      expect(result.message).toContain("line 30");
      expect(result.message).toContain("line 11");
      expect(result.message).not.toContain("line 10\n");
    }
    const gaveUp = runGate(dir, failingTest, noFp);
    expect(gaveUp).toEqual({ exitCode: 0, message: GAVE_UP_MESSAGE });
  });

  it("names the failing step when lint or typecheck fails", () => {
    const failLint: Runner = (step) => ({ ok: step !== "lint", output: "lint broke" });
    const failTypes: Runner = (step) => ({ ok: step !== "typecheck", output: "types broke" });
    expect(runGate(tempProject(true), failLint, noFp).message).toContain("`npm run lint` failed");
    expect(runGate(tempProject(true), failTypes, noFp).message).toContain(
      "`npm run typecheck` failed",
    );
  });

  it("gives every step a timeout inside the hook's 540 s limit", () => {
    const seen: number[] = [];
    runGate(
      tempProject(true),
      (_step, _dir, timeoutMs) => {
        seen.push(timeoutMs);
        return { ok: true, output: "" };
      },
      noFp,
    );
    expect(seen).toHaveLength(3);
    for (const t of seen) expect(t).toBeLessThanOrEqual(TOTAL_BUDGET_MS);
    // Worst case: the budget, the per-step minimum for the last two steps, and two fingerprints.
    expect(TOTAL_BUDGET_MS + 2 * MIN_STEP_MS + 20_000).toBeLessThanOrEqual(HOOK_TIMEOUT_MS);
  });

  it("resets the count after a pass", () => {
    const dir = tempProject(true);
    runGate(dir, failingTest, noFp);
    runGate(dir, failingTest, noFp);
    runGate(dir, passing, noFp);
    const state: unknown = JSON.parse(
      readFileSync(join(dir, ".claude", "stop-gate-state.json"), "utf8"),
    );
    expect(state).toEqual({ blocks: 0 });
    expect(runGate(dir, failingTest, noFp).exitCode).toBe(2);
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

  describe("an unchanged state that already passed", () => {
    const counting =
      (calls: string[]): Runner =>
      (step) => {
        calls.push(step);
        return { ok: true, output: "" };
      };

    it("finishes at once, and says so, when the exact state already passed; any change runs everything", () => {
      const dir = tempProject(true);
      let fp = "state-a";
      const fingerprint: Fingerprint = () => fp;
      const calls: string[] = [];
      expect(runGate(dir, counting(calls), fingerprint)).toEqual({ exitCode: 0, message: "" });
      expect(calls).toEqual(["lint", "typecheck", "test"]);
      const skipped = runGate(dir, counting(calls), fingerprint);
      expect(skipped.exitCode).toBe(0);
      expect(skipped.message).toMatch(/nothing changed since the full pass at .+ UTC/);
      expect(calls).toHaveLength(3);
      fp = "state-b";
      runGate(dir, counting(calls), fingerprint);
      expect(calls).toHaveLength(6);
    });

    it("never skips after a failure or a give-up, even back on a state that passed before", () => {
      const dir = tempProject(true);
      let fp = "state-a";
      const fingerprint: Fingerprint = () => fp;
      runGate(dir, passing, fingerprint);
      fp = "state-b";
      expect(runGate(dir, failingTest, fingerprint).exitCode).toBe(2);
      fp = "state-a";
      expect(runGate(dir, failingTest, fingerprint).exitCode).toBe(2);
      expect(runGate(dir, failingTest, fingerprint).exitCode).toBe(2);
      expect(runGate(dir, failingTest, fingerprint).message).toBe(GAVE_UP_MESSAGE);
      const state: unknown = JSON.parse(
        readFileSync(join(dir, ".claude", "stop-gate-state.json"), "utf8"),
      );
      expect(state).toEqual({ blocks: 0 });
      expect(runGate(dir, failingTest, fingerprint).exitCode).toBe(2);
    });

    it("never skips without a fingerprint, or when the code changed while the checks ran", () => {
      const dir = tempProject(true);
      const calls: string[] = [];
      runGate(dir, counting(calls), noFp);
      runGate(dir, counting(calls), noFp);
      expect(calls).toHaveLength(6);
      let n = 0;
      const moving: Fingerprint = () => `state-${n++}`;
      runGate(dir, counting(calls), moving);
      runGate(dir, counting(calls), moving);
      expect(calls).toHaveLength(12);
      let afterIsNull = false;
      const lost: Fingerprint = () => (afterIsNull ? null : "state-a");
      runGate(
        dir,
        (step) => {
          if (step === "test") afterIsNull = true;
          return { ok: true, output: "" };
        },
        lost,
      );
      afterIsNull = false;
      runGate(dir, counting(calls), lost);
      expect(calls).toHaveLength(15);
    });

    it("checks that run out of time say so, aren't a block, and leave nothing remembered", () => {
      const dir = tempProject(true);
      const fingerprint: Fingerprint = () => "state-a";
      runGate(dir, passing, () => "state-old");
      const slow: Runner = (step) =>
        step === "test" ? { ok: false, output: "", timedOut: true } : { ok: true, output: "" };
      const r = runGate(dir, slow, fingerprint);
      expect(r.exitCode).toBe(0);
      expect(r.message).toMatch(/ran out of time .* NOT verified/);
      const state: unknown = JSON.parse(
        readFileSync(join(dir, ".claude", "stop-gate-state.json"), "utf8"),
      );
      expect(state).toEqual({ blocks: 0 });
      const calls: string[] = [];
      runGate(dir, counting(calls), fingerprint);
      expect(calls).toHaveLength(3);
    });
  });

  describe("the git fingerprint", () => {
    const repo = (): { dir: string; g: (...a: string[]) => void; take: () => string | null } => {
      const dir = tempProject(true);
      const g = (...args: string[]) =>
        execFileSync(
          "git",
          [
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@example.invalid",
            "-c",
            "commit.gpgsign=false",
            ...args,
          ],
          { cwd: dir, stdio: "ignore" },
        );
      g("init", "-q", "-b", "main");
      writeFileSync(join(dir, ".gitignore"), "ignored.txt\nnode_modules/\n");
      writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
      g("add", "-A");
      g("commit", "-q", "-m", "one");
      return { dir, g, take: () => gitFingerprint(dir) };
    };

    it("changes with every kind of edit, and not with ignored files", () => {
      const { dir, g, take } = repo();
      const seen = new Set<string | null>();
      const step = (change: () => void) => {
        change();
        const fp = take();
        expect(fp).not.toBeNull();
        expect(seen.has(fp)).toBe(false);
        seen.add(fp);
      };
      step(() => undefined);
      writeFileSync(join(dir, "ignored.txt"), "anything");
      expect(seen.has(take())).toBe(true);
      step(() => writeFileSync(join(dir, "a.ts"), "export const a = 2;\n"));
      step(() => writeFileSync(join(dir, "a.ts"), "export const a = 2;\r\n"));
      step(() => chmodSync(join(dir, "a.ts"), 0o755));
      step(() => {
        mkdirSync(join(dir, "sub"));
        writeFileSync(join(dir, "sub", "b.ts"), "export const b = 1;\n");
      });
      step(() => writeFileSync(join(dir, "sub", "c.ts"), "export const c = 1;\n"));
      step(() => unlinkSync(join(dir, "sub", "b.ts")));
      // Back to an earlier state is the same fingerprint: identical code, identical result.
      unlinkSync(join(dir, "sub", "c.ts"));
      writeFileSync(join(dir, "sub", "b.ts"), "export const b = 1;\n");
      expect(seen.has(take())).toBe(true);
      step(() => unlinkSync(join(dir, "a.ts")));
      step(() => {
        mkdirSync(join(dir, "node_modules"));
        writeFileSync(join(dir, "node_modules", ".package-lock.json"), "{}");
      });
      step(() => writeFileSync(join(dir, "node_modules", ".package-lock.json"), "{ }"));
      step(() => {
        writeFileSync(join(dir, "a.ts"), "export const a = 3;\n");
        g("add", "-A");
        g("commit", "-q", "-m", "two");
      });
    });

    it("gives no fingerprint for what it can't see into: hidden edits, nested repositories, no repository", () => {
      const hidden = repo();
      hidden.g("update-index", "--assume-unchanged", "a.ts");
      expect(hidden.take()).toBeNull();
      const skip = repo();
      skip.g("update-index", "--skip-worktree", "a.ts");
      expect(skip.take()).toBeNull();
      const nested = repo();
      mkdirSync(join(nested.dir, "inner"));
      execFileSync("git", ["init", "-q"], { cwd: join(nested.dir, "inner"), stdio: "ignore" });
      writeFileSync(join(nested.dir, "inner", "x.ts"), "1");
      expect(nested.take()).toBeNull();
      expect(gitFingerprint(tempProject(true))).toBeNull();
    });
  });
});
