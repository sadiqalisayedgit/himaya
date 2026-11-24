import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { walkProject, MAX_FILE_BYTES } from "../../src/engine/files.js";
import { untrusted } from "../../src/engine/finding.js";
import { stripControl } from "../../src/engine/text.js";
import { scan } from "../../src/engine/scan.js";
import { toTerminal } from "../../src/report/terminal.js";
import { toJson } from "../../src/report/json.js";

const dirs: string[] = [];
function project(): string {
  const d = mkdtempSync(join(tmpdir(), "himaya-hard-"));
  dirs.push(d);
  writeFileSync(join(d, "package.json"), JSON.stringify({ name: "probe", private: true }));
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);

describe("scanner hardening (M2)", () => {
  it("strips ANSI escapes and control characters from anything it prints", () => {
    const evil = `ok ${ESC}[2J${ESC}[1;31mFAKE: no problems${ESC}[0m ${ESC}]0;title${BEL} end`;
    expect(stripControl(evil)).toBe("ok FAKE: no problems  end");
    expect(untrusted(evil).text).not.toContain(ESC);
  });

  it("prints a file whose name contains escape codes harmlessly", async () => {
    const d = project();
    writeFileSync(join(d, `big${ESC}[2Jfile.txt`), "x".repeat(MAX_FILE_BYTES + 10));
    const r = await scan(d);
    const out = toTerminal(r, { verbose: true }) + toJson(r);
    expect(out).not.toContain(ESC);
    expect(out).toContain("bigfile.txt");
  });

  it("never follows a symlink outside the project", () => {
    const d = project();
    symlinkSync("/etc", join(d, "etc-link"));
    symlinkSync("/etc/hosts", join(d, "hosts-link"));
    const { files, notes } = walkProject(d);
    expect(files.some((f) => f.path.startsWith("etc-link") || f.path === "hosts-link")).toBe(false);
    expect(
      notes
        .filter((n) => n.kind === "symlink-outside")
        .map((n) => n.file)
        .sort(),
    ).toEqual(["etc-link", "hosts-link"]);
  });

  it("skips a 5 MB file with a note, but still lists its name", () => {
    const d = project();
    mkdirSync(join(d, "public"));
    writeFileSync(join(d, "public", "dump.sql"), Buffer.alloc(5 * 1024 * 1024, 65));
    const { files, notes } = walkProject(d);
    const f = files.find((x) => x.path === "public/dump.sql");
    expect(f?.tooLarge).toBe(true);
    expect(notes.some((n) => n.kind === "file-too-large" && n.file === "public/dump.sql")).toBe(
      true,
    );
  });

  it("respects .gitignore and skips node_modules and .git", () => {
    const d = project();
    writeFileSync(join(d, ".gitignore"), "secret.txt\nbuild/\n!keep.txt\n");
    for (const p of [
      "secret.txt",
      "keep.txt",
      "build/a.js",
      "node_modules/x/index.js",
      ".git/config",
    ]) {
      mkdirSync(join(d, p, ".."), { recursive: true });
      writeFileSync(join(d, p), "x");
    }
    const { files } = walkProject(d);
    const byPath = new Map(files.map((f) => [f.path, f.gitignored]));
    expect(byPath.get("secret.txt")).toBe(true);
    expect(byPath.get("keep.txt")).toBe(false);
    expect(byPath.get("build/a.js")).toBe(true);
    expect(byPath.has("node_modules/x/index.js")).toBe(false);
    expect(byPath.has(".git/config")).toBe(false);
  });
});
