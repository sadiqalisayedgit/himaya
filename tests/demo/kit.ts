/**
 * The demo's tools (ROADMAP M11): run the built `himaya` command on a temporary copy of a fixture,
 * exactly as a person or a coding agent would, and write what happened into docs/DEMO.md. Nothing
 * here runs a package manager or reaches the network; every project is a temporary copy.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { maskSecrets } from "../../src/engine/mask.js";

export const ROOT = resolve(import.meta.dirname, "..", "..");
const CLI = join(ROOT, "dist", "cli", "index.js");

/** The demo's clock: every commit it makes is dated from here ("open for N days" still counts to today). */
export const DEMO_START = new Date("2026-11-02T09:00:00Z");

export function git(dir: string, ...args: string[]): string {
  return gitAt(undefined, dir, ...args);
}

/** git with its commits dated `day` days after the demo's start (or now, without a day). */
export function gitAt(day: number | undefined, dir: string, ...args: string[]): string {
  return execFileSync(
    "git",
    [
      "-c",
      "user.name=Demo Owner",
      "-c",
      "user.email=owner@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      ...(day === undefined ? {} : { env: dated(day) }),
    },
  ).trim();
}

/** The environment that dates a commit `day` days after the demo's start. */
export function dated(day: number): NodeJS.ProcessEnv {
  const when = new Date(DEMO_START.getTime() + day * 86_400_000).toISOString();
  return { ...process.env, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when };
}

/** Commits everything, dated `day` days after the demo's start. */
export function commitAll(dir: string, message: string, day: number): void {
  git(dir, "add", "-A");
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Demo Owner",
      "-c",
      "user.email=owner@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      message,
    ],
    {
      cwd: dir,
      env: dated(day),
      stdio: "ignore",
    },
  );
}

export function scratch(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** Output as the reader should see it: temp paths shown as the project folder, secrets masked. */
function tidy(text: string, dirs: readonly string[]): string {
  let out = text;
  for (const d of dirs) out = out.split(d).join(".");
  out = out.replace(/\/(private\/)?var\/folders\/[^\s"']+\/himaya-[^\s"'/]+/g, "<temp>");
  return maskSecrets(out).replace(/\s+$/, "");
}

export type Ran = { code: number; out: string };

/** A fence longer than any run of backticks inside the text. */
function fence(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  return "`".repeat(Math.max(3, longest + 1));
}

export class Transcript {
  readonly lines: string[] = [];
  constructor(private readonly dirs: string[] = []) {}

  /** Runs `himaya <args>` in `dir` and records the command and its output. */
  himaya(
    dir: string,
    args: string[],
    opts: { show?: boolean; input?: string; maxLines?: number } = {},
  ): Ran {
    const r = spawnSync(process.execPath, [CLI, ...args], {
      cwd: dir,
      encoding: "utf8",
      input: opts.input ?? "",
      env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1" },
      maxBuffer: 50_000_000,
    });
    const out = tidy(`${r.stdout}${r.stderr}`, [dir, ...this.dirs]);
    if (opts.show !== false) {
      const lines = out.split("\n");
      const max = opts.maxLines ?? 80;
      const shown =
        lines.length > max
          ? [...lines.slice(0, max), `… (${lines.length - max} more lines)`]
          : lines;
      this.lines.push(
        `${fence(out)}console`,
        tidy(`$ npx himaya ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ")}`, [
          dir,
          ...this.dirs,
        ]),
        ...shown,
      );
      if (r.status !== 0) this.lines.push(`(exit code ${r.status ?? "none"})`);
      this.lines.push(fence(out), "");
    }
    return { code: r.status ?? -1, out };
  }

  /** A shell step that isn't Himaya (git, the agent editing a file), shown as a command. */
  shell(command: string, output = ""): void {
    const shown = tidy(output, this.dirs);
    const f = fence(shown);
    this.lines.push(
      `${f}console`,
      tidy(`$ ${command}`, this.dirs),
      ...(shown ? [shown] : []),
      f,
      "",
    );
  }

  you(text: string): void {
    this.lines.push(`**You:** ${text}`, "");
  }

  agent(text: string): void {
    this.lines.push(`**Agent:** ${text}`, "");
  }

  note(text: string): void {
    this.lines.push(`> ${text.split("\n").join("\n> ")}`, "");
  }

  text(text: string): void {
    this.lines.push(text, "");
  }

  block(lang: string, text: string): void {
    const body = tidy(text, this.dirs);
    const f = fence(body);
    this.lines.push(f + lang, body, f, "");
  }
}

export type Scenario = {
  n: number;
  title: string;
  summary: string;
  transcript: Transcript;
  passed: boolean;
};

/** Writes a file inside a project folder (the agent's or owner's edit). */
export function write(dir: string, rel: string, content: string): void {
  const abs = join(dir, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content);
}
