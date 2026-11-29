/** Builds the scripted history in tests/history/timeline.json as a temp git repository. */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";

export type Step = {
  day: number;
  message: string;
  base?: boolean;
  write?: Record<string, string>;
  delete?: string[];
};
export type Timeline = { base: string; start: string; commits: Step[] };

/** An obviously fake key in the shape Himaya recognises, made here so it is never stored in the repo. */
export const FAKE_STRIPE_KEY = ["sk", "live", "HimayaFakeKey0000000000"].join("_");

export function buildTimeline(
  t: Timeline = JSON.parse(
    readFileSync(join(import.meta.dirname, "timeline.json"), "utf8"),
  ) as Timeline,
): TempFixture & { start: Date; days: (d: number) => Date } {
  const fx = tempFixture(t.base, { git: false });
  const start = new Date(t.start);
  const days = (d: number) => new Date(start.getTime() + d * 86_400_000);
  const git = (when: Date, ...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Himaya Test",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      {
        cwd: fx.dir,
        stdio: "ignore",
        env: {
          ...process.env,
          GIT_AUTHOR_DATE: when.toISOString(),
          GIT_COMMITTER_DATE: when.toISOString(),
        },
      },
    );
  git(start, "init", "-q", "-b", "main");
  const apply = (step: Step) => {
    for (const [p, text] of Object.entries(step.write ?? {})) {
      mkdirSync(dirname(join(fx.dir, p)), { recursive: true });
      writeFileSync(join(fx.dir, p), text.replaceAll("{{FAKE_STRIPE_KEY}}", FAKE_STRIPE_KEY));
    }
    for (const p of step.delete ?? []) rmSync(join(fx.dir, p));
  };
  const [first, ...rest] = t.commits;
  const slow = rest.some((s) =>
    [...Object.keys(s.write ?? {}), ...(s.delete ?? [])].some((p) => p.endsWith(".gitignore")),
  );
  // The first commit takes the fixture as git sees it (.gitignore respected); the rest go in one
  // `git fast-import` run instead of two git processes per commit. A step that changes .gitignore
  // takes the slow way, so what is ignored always matches.
  for (const step of slow ? t.commits : first ? [first] : []) {
    apply(step);
    git(days(step.day), "add", "-A");
    git(days(step.day), "commit", "-q", "-m", step.message);
  }
  if (!slow && rest.length) {
    const written = [...new Set(rest.flatMap((s) => Object.keys(s.write ?? {})))];
    let ignoredList = "";
    try {
      if (written.length)
        ignoredList = execFileSync("git", ["check-ignore", "--stdin", "--no-index"], {
          cwd: fx.dir,
          input: written.join("\n") + "\n",
          encoding: "utf8",
        });
    } catch {
      // Exit status 1: nothing written is ignored.
    }
    const ignored = new Set(ignoredList.split("\n").filter(Boolean));
    const chunks: Buffer[] = [];
    const add = (s: string | Buffer) => chunks.push(typeof s === "string" ? Buffer.from(s) : s);
    const data = (b: Buffer) => {
      add(`data ${b.length}\n`);
      add(b);
      add("\n");
    };
    rest.forEach((step, i) => {
      apply(step);
      const when = `${Math.floor(days(step.day).getTime() / 1000)} +0000`;
      add("commit refs/heads/main\n");
      add(`author Himaya Test <test@example.invalid> ${when}\n`);
      add(`committer Himaya Test <test@example.invalid> ${when}\n`);
      // Like `git commit`: a step must change something, and the message ends with a newline.
      if (!Object.keys(step.write ?? {}).length && !step.delete?.length)
        throw new Error(`Timeline step "${step.message}" changes nothing.`);
      data(Buffer.from(`${step.message}\n`));
      if (i === 0) add("from refs/heads/main^0\n");
      for (const p of Object.keys(step.write ?? {})) {
        if (ignored.has(p)) continue;
        add(`M 100644 inline ${p}\n`);
        data(readFileSync(join(fx.dir, p)));
      }
      for (const p of step.delete ?? []) add(`D ${p}\n`);
    });
    execFileSync("git", ["fast-import", "--quiet"], {
      cwd: fx.dir,
      input: Buffer.concat(chunks),
      stdio: ["pipe", "ignore", "inherit"],
    });
    // The working tree already holds the last commit's files; bring the index up to it.
    execFileSync("git", ["reset", "-q"], { cwd: fx.dir, stdio: "ignore" });
  }
  return { ...fx, start, days };
}
