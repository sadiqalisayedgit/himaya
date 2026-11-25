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
  for (const step of t.commits) {
    const when = days(step.day);
    for (const [p, text] of Object.entries(step.write ?? {})) {
      mkdirSync(dirname(join(fx.dir, p)), { recursive: true });
      writeFileSync(join(fx.dir, p), text.replaceAll("{{FAKE_STRIPE_KEY}}", FAKE_STRIPE_KEY));
    }
    for (const p of step.delete ?? []) rmSync(join(fx.dir, p));
    git(when, "add", "-A");
    git(when, "commit", "-q", "-m", step.message);
  }
  return { ...fx, start, days };
}
