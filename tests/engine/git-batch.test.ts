/**
 * The batched, read-only git reads and writes from the test-speed pass: `readBlobs` returns what one
 * `git show <blob>` per file did, `defaultBranchProfile` picks the same himaya.md, and `commitFiles`
 * stages the same entries and refuses the same paths (DECISIONS: test-speed pass).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { git, readBlobs, readBlobsAsync } from "../../src/engine/git.js";
import { commitFiles, GitRefused, startBranch } from "../../src/engine/git-branch.js";
import { defaultBranchProfile } from "../../src/promises/changes.js";

let d: string;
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
    { cwd: d, encoding: "utf8" },
  ).trim();
const hash = (text: string | Buffer) => {
  const f = join(d, ".tmp-blob");
  writeFileSync(f, text);
  return g("hash-object", "-w", ".tmp-blob");
};

beforeAll(() => {
  d = mkdtempSync(join(tmpdir(), "himaya-gitbatch-"));
  g("init", "-q", "-b", "work");
});
afterAll(() => rmSync(d, { recursive: true, force: true }));

describe("readBlobs", () => {
  it("matches one `git show` per blob: text, binary, empty, missing, over 5 MB, duplicates and non-hex ids", async () => {
    const text = hash("hello\nworld\n");
    const binary = hash(Buffer.from([0, 255, 10, 1, 2, 3]));
    const empty = hash("");
    const big = hash("x".repeat(5_000_001));
    const missing = "0123456789abcdef0123456789abcdef01234567";
    const ids = [text, binary, empty, big, missing, text, "not-an-id", `${text}\n${empty}`];
    const got = readBlobs(d, ids);
    for (const id of [text, binary, empty])
      expect(got.get(id)).toBe(git(d, "show", [id], 5_000_000));
    // `show` gave null past its 5 MB limit and for an object git doesn't have.
    expect(got.get(big)).toBeNull();
    expect(got.get(missing)).toBeNull();
    // Ids that aren't plain hex are never sent to git, and never answered.
    expect(got.has("not-an-id")).toBe(false);
    expect(got.has(`${text}\n${empty}`)).toBe(false);
    expect(await readBlobsAsync(d, ids)).toEqual(got);
  });

  it("reads past the 500-id batch boundary", () => {
    // Stored in one git process: 520 files, then `hash-object --stdin-paths`.
    const names = Array.from({ length: 520 }, (_, i) => {
      writeFileSync(join(d, `.tmp-${i}`), `file ${i}\n`);
      return `.tmp-${i}`;
    });
    const ids = execFileSync("git", ["hash-object", "-w", "--stdin-paths"], {
      cwd: d,
      input: names.join("\n") + "\n",
      encoding: "utf8",
    })
      .trim()
      .split("\n");
    expect(ids).toHaveLength(520);
    const got = readBlobs(d, ids);
    expect(ids.every((id, i) => got.get(id) === `file ${i}\n`)).toBe(true);
  });

  it("leaves out what a failed batch never answered, so callers read those one at a time", async () => {
    const outside = mkdtempSync(join(tmpdir(), "himaya-notgit-"));
    try {
      const id = "0123456789abcdef0123456789abcdef01234567";
      expect(readBlobs(outside, [id]).has(id)).toBe(false);
      expect((await readBlobsAsync(outside, [id])).has(id)).toBe(false);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe("a batch git won't read (CI, Node 24)", () => {
  it("git exiting before it reads its input doesn't crash the process", async () => {
    const outside = mkdtempSync(join(tmpdir(), "himaya-notgit-"));
    try {
      // Many batches against a folder that isn't a repository: git exits at once, so some writes
      // land on a closed pipe. Unhandled, that EPIPE was an uncaught exception.
      const ids = Array.from({ length: 20_000 }, (_, i) => i.toString(16).padStart(40, "0"));
      const got = await readBlobsAsync(outside, ids);
      expect(got.size).toBe(0);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("defaultBranchProfile", () => {
  it("reads himaya.md from the first default-branch name that has it, and nothing outside git", () => {
    const outside = mkdtempSync(join(tmpdir(), "himaya-notgit-"));
    try {
      expect(defaultBranchProfile(outside)).toBeNull();
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
    // No commits, and then no default-branch name: nothing to compare with.
    expect(defaultBranchProfile(d)).toBeNull();
    writeFileSync(join(d, "readme.txt"), "x\n");
    g("add", "readme.txt");
    g("commit", "-q", "-m", "no profile");
    expect(defaultBranchProfile(d)).toBeNull();
    // `master` has no himaya.md; `main` (preferred) has none either; then `master` gets one.
    g("branch", "master");
    g("branch", "main");
    // A default branch without himaya.md compares as an empty profile: everything here is new.
    expect(defaultBranchProfile(d)).toBe("");
    g("checkout", "-q", "master");
    writeFileSync(join(d, "himaya.md"), "# From master\n");
    g("add", "himaya.md");
    g("commit", "-q", "-m", "profile on master");
    expect(defaultBranchProfile(d)).toBe("# From master\n");
    // Once `main` has one, `main` wins: the order of preference is kept.
    g("checkout", "-q", "main");
    writeFileSync(join(d, "himaya.md"), "# From main\n");
    g("add", "himaya.md");
    g("commit", "-q", "-m", "profile on main");
    expect(defaultBranchProfile(d)).toBe("# From main\n");
  });
});

describe("commitFiles", () => {
  it("stages exactly the listed files in one commit, and refuses quoted, escaping or control-character paths", () => {
    g("checkout", "-q", "main");
    startBranch(d, "himaya/batch-test");
    writeFileSync(join(d, "a.txt"), "A\n");
    writeFileSync(join(d, "b c.txt"), "B\n");
    writeFileSync(join(d, "untouched.txt"), "U\n");
    commitFiles(d, ["a.txt", "b c.txt"], "Add two files");
    expect(g("show", "--name-only", "--format=", "HEAD").split("\n").sort()).toEqual([
      "a.txt",
      "b c.txt",
    ]);
    expect(g("show", "HEAD:b c.txt")).toBe("B");
    for (const bad of [
      '"\\056\\056/outside"',
      "a.txt\r",
      "x\ty",
      "../outside",
      "/etc/hosts",
      "a\u0001",
    ])
      expect(() => commitFiles(d, [bad], "bad"), JSON.stringify(bad)).toThrow(GitRefused);
  });
});
