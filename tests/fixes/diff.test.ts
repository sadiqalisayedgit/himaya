/** The patch writer: every patch must apply with `git apply` and give exactly the fixed files. */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lineDiff, unifiedPatch, type FileEdit } from "../../src/fixes/diff.js";
import { scratchDir } from "../helpers/fixture.js";

/** A small deterministic random source, so a failure can be replayed. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function mutate(text: string, r: () => number): string {
  const lines = text.split("\n");
  const n = 1 + Math.floor(r() * 4);
  for (let i = 0; i < n; i++) {
    const at = Math.floor(r() * (lines.length + 1));
    const roll = r();
    if (roll < 0.4) lines.splice(at, 0, `added ${Math.floor(r() * 1000)}`);
    else if (roll < 0.7 && lines.length > 1) lines.splice(at, 1);
    else if (lines.length)
      lines[Math.min(at, lines.length - 1)] = `changed ${Math.floor(r() * 1000)}`;
  }
  return lines.join("\n");
}

function applies(edits: FileEdit[]): void {
  const dir = scratchDir("himaya-diff-");
  for (const e of edits)
    if (e.before !== null) {
      mkdirSync(join(dir, e.path, ".."), { recursive: true });
      writeFileSync(join(dir, e.path), e.before);
    }
  const patch = unifiedPatch(edits);
  writeFileSync(join(dir, "fix.patch"), patch);
  execFileSync("git", ["apply", "--unsafe-paths", "--directory=", "fix.patch"], {
    cwd: dir,
    stdio: "pipe",
  });
  for (const e of edits) {
    const p = join(dir, e.path);
    if (e.after === null) expect(existsSync(p)).toBe(false);
    else expect(readFileSync(p, "utf8")).toBe(e.after);
  }
}

describe("unified patches", () => {
  it("lineDiff finds the shortest edit", () => {
    const ops = lineDiff(["a", "b", "c"], ["a", "x", "c"]);
    expect(ops.map((o) => o.kind)).toEqual(["same", "del", "add", "same"]);
  });

  it("random edits, new files, removed files and missing final newlines all apply exactly", () => {
    const r = rng(42);
    const base = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
    for (let round = 0; round < 30; round++) {
      const before = round % 3 === 0 ? base : `${base}\n`;
      let after = mutate(before, r);
      if (round % 5 === 0) after = after.endsWith("\n") ? after.slice(0, -1) : `${after}\n`;
      applies([
        { path: "src/a.ts", before, after },
        { path: "new/b.sql", before: null, after: round % 2 ? "one\ntwo\n" : "no newline" },
        { path: "old.txt", before: "gone\n", after: null },
      ]);
    }
  });

  it("an edit that changes nothing is left out", () => {
    expect(unifiedPatch([{ path: "a", before: "x\n", after: "x\n" }])).toBe("");
  });
});
