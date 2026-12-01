/**
 * M10: `himaya init` and `init --ci` on copies of the fixtures. Each run is planned before anything
 * is written: refusals change nothing, a second run changes nothing, existing content is kept, and
 * the files init writes pass Himaya's own AGENT checks.
 */
import { lstatSync, readdirSync, readFileSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";
import {
  runInit,
  shipped,
  SKILL_PATH,
  type InitIO,
  type InitOptions,
} from "../../src/init/init.js";
import { QUESTIONS } from "../../src/copy/init.js";
import { INIT_CI_TEXT } from "../../src/copy/ci.js";
import { VERSION } from "../../src/version.js";
import { WORKFLOW, WORKFLOW_FILE } from "../../src/ci/workflow.js";
import { scan } from "../../src/engine/scan.js";
import { parseProfile } from "../../src/engine/profile.js";
import { parsePromises } from "../../src/promises/schema.js";
import { GUARD_COMMAND, STOP_COMMAND } from "../../src/guard/install.js";

const made: TempFixture[] = [];
const fixture = (name: string, planted = false) => {
  const fx = tempFixture(name, { planted });
  made.push(fx);
  return fx.dir;
};
afterEach(() => {
  for (const fx of made.splice(0)) fx.cleanup();
});

/** Every file and its contents (git's own folder left out). */
function files(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const abs = join(d, e.name);
      if (e.name === ".git") continue;
      if (e.isDirectory()) walk(abs);
      else if (!lstatSync(abs).isSymbolicLink())
        out.set(relative(dir, abs), readFileSync(abs, "utf8"));
    }
  };
  walk(dir);
  return out;
}

const changed = (before: Map<string, string>, after: Map<string, string>) =>
  [...after.keys()].filter((k) => before.get(k) !== after.get(k)).sort();

type Script = (question: string) => string;
function io(answer: Script | null): InitIO & { said: string[]; asked: string[] } {
  const said: string[] = [];
  const asked: string[] = [];
  return {
    interactive: answer !== null,
    ask: (q) => {
      asked.push(q);
      return Promise.resolve(answer ? answer(q) : "");
    },
    say: (s) => {
      said.push(s);
    },
    said,
    asked,
  };
}

const opts = (o: Partial<InitOptions> = {}): InitOptions => ({
  yes: false,
  rules: false,
  guard: false,
  ci: false,
  ...o,
});

/** The owner at a terminal: a shop with members, Razorpay and AI; yes to two promises, rules and Guard. */
function owner(): Script {
  let promises = 0;
  return (q) => {
    if (q === QUESTIONS.what)
      return "A gift shop: members order hampers; we keep their orders and addresses.";
    if (q === QUESTIONS.who) return "customers and admins";
    if (q === QUESTIONS.pay) return "razorpay";
    if (q === QUESTIONS.ai) return "y";
    if (q === QUESTIONS.builder) return "claude-code";
    if (q === QUESTIONS.looksRight) return "";
    if (q === QUESTIONS.promise) return promises++ < 1 ? "y" : "n";
    if (q === QUESTIONS.rules || q === QUESTIONS.guard) return "y";
    return "";
  };
}

describe("himaya init in a terminal", () => {
  it("pins Himaya, installs the skill and AGENTS section, writes the profile with confirmed promises, then the rules and Guard after a yes", async () => {
    const dir = fixture("vulnerable-store");
    rmSync(join(dir, "himaya.md"));
    const before = files(dir);
    const t = io(owner());
    expect(await runInit(dir, opts(), t)).toBe(0);
    const after = files(dir);
    expect(changed(before, after)).toEqual([
      ".claude/settings.json",
      ".claude/skills/himaya/SKILL.md",
      ".gitignore",
      ".himaya/security-rules.md",
      "AGENTS.md",
      "CLAUDE.md",
      "himaya.md",
      "package.json",
    ]);
    const pkg = JSON.parse(after.get("package.json") ?? "{}") as {
      devDependencies: Record<string, string>;
    };
    expect(pkg.devDependencies.himaya).toBe(VERSION);
    expect(after.get(SKILL_PATH)).toBe(shipped("skill/SKILL.md"));
    expect(after.get("AGENTS.md")).toContain("## Himaya security checks");
    expect(after.get("AGENTS.md")).toContain("### Security rules (from Himaya)");
    expect(after.get("CLAUDE.md")).toBe("@.himaya/security-rules.md\n");
    // The payments, AI and Supabase rules are there: the shop has all three.
    const rules = after.get(".himaya/security-rules.md") ?? "";
    expect(rules).toMatch(/Payment webhooks verify the signature/);
    expect(rules).toMatch(/The AI never decides whose data/);
    expect(rules).toMatch(/Every new table gets row security/);

    const profile = parseProfile(after.get("himaya.md") ?? "");
    expect(profile.errors).toEqual([]);
    expect(profile.payments).toBe("razorpay");
    expect(profile.builder).toBe("claude-code");
    expect(profile.roles).toEqual(["customer", "admin"]);
    expect(profile.handles).toEqual(["payments", "personal-data", "logins", "ai"]);
    // Exactly the one promise the owner said yes to, valid, with its own sentence.
    const promises = parsePromises(profile.promises);
    expect(promises.errors).toEqual([]);
    expect(promises.promises).toHaveLength(1);
    expect(promises.promises[0]?.kind).toBe("own-rows");
    // Each promise was shown beside the engine's read-back before the question.
    expect(t.said.some((s) => s.startsWith("  Himaya will check: On table `"))).toBe(true);

    const settings = after.get(".claude/settings.json") ?? "";
    expect(settings).toContain(GUARD_COMMAND);
    expect(settings).toContain(STOP_COMMAND);
  }, 60_000);

  it("a second run changes nothing", async () => {
    const dir = fixture("vulnerable-store");
    await runInit(dir, opts(), io(owner()));
    const before = files(dir);
    const again = io(owner());
    expect(await runInit(dir, opts(), again)).toBe(0);
    expect(changed(before, files(dir))).toEqual([]);
    const quiet = io(null);
    expect(await runInit(dir, opts({ yes: true, rules: true, guard: true }), quiet)).toBe(0);
    expect(changed(before, files(dir))).toEqual([]);
    expect(quiet.said.join("\n")).toMatch(/nothing changed/);
  }, 60_000);

  it("saying no leaves the rules and Guard out, and keeps the owner's himaya.md", async () => {
    const dir = fixture("vulnerable-store");
    const before = files(dir);
    const t = io((q) => (q === QUESTIONS.rules || q === QUESTIONS.guard ? "n" : ""));
    expect(await runInit(dir, opts(), t)).toBe(0);
    const after = files(dir);
    expect(changed(before, after)).toEqual([
      ".claude/skills/himaya/SKILL.md",
      ".gitignore",
      "AGENTS.md",
      "package.json",
    ]);
    expect(after.get("himaya.md")).toBe(before.get("himaya.md"));
    expect(after.get("AGENTS.md")).not.toContain("Security rules");
    // It never asked the profile questions: there was already a profile.
    expect(t.asked).not.toContain(QUESTIONS.what);
  }, 60_000);
});

describe("himaya init without a terminal (a coding agent running it)", () => {
  it("does the safe parts, asks nothing, and adds rules and Guard only when named with --yes", async () => {
    const dir = fixture("secure-store");
    rmSync(join(dir, "himaya.md"));
    const before = files(dir);
    const t = io(null);
    expect(await runInit(dir, opts(), t)).toBe(0);
    expect(t.asked).toEqual([]);
    expect(changed(before, files(dir))).toEqual([
      ".claude/skills/himaya/SKILL.md",
      ".gitignore",
      "AGENTS.md",
      "package.json",
    ]);
    expect(t.said.join("\n")).toMatch(/No himaya.md yet/);

    const mid = files(dir);
    expect(await runInit(dir, opts({ rules: true, yes: true }), io(null))).toBe(0);
    expect(changed(mid, files(dir))).toEqual([
      ".himaya/security-rules.md",
      "AGENTS.md",
      "CLAUDE.md",
    ]);
  }, 60_000);

  it("without a yes, --rules shows the tailored rules (so the agent can ask) and writes nothing", async () => {
    const dir = fixture("secure-store");
    const before = files(dir);
    const t = io(null);
    expect(await runInit(dir, opts({ rules: true, guard: true }), t)).toBe(1);
    const said = t.said.join("\n");
    expect(said).toMatch(/# Security rules for this project \(from Himaya\)/);
    expect(said).toMatch(/the security rules and Guard only after a yes/);
    expect(changed(before, files(dir))).toEqual([]);
  });

  it("refuses rules or Guard without a yes, and then writes nothing at all", async () => {
    const dir = fixture("secure-store");
    const before = files(dir);
    const t = io(null);
    expect(await runInit(dir, opts({ guard: true }), t)).toBe(1);
    expect(changed(before, files(dir))).toEqual([]);
    expect(t.said.join("\n")).toMatch(/only after a yes/);
  });

  it("keeps everything already in AGENTS.md and CLAUDE.md, and puts the rules inside Himaya's section", async () => {
    const dir = fixture("secure-store");
    writeFileSync(join(dir, "AGENTS.md"), "# Our agents\n\nUse tabs.\n");
    writeFileSync(join(dir, "CLAUDE.md"), "# Notes\nBe brief.");
    await runInit(dir, opts(), io(null));
    writeFileSync(
      join(dir, "AGENTS.md"),
      `${readFileSync(join(dir, "AGENTS.md"), "utf8")}\n## Deploys\n\nAsk first.\n`,
    );
    expect(await runInit(dir, opts({ rules: true, yes: true }), io(null))).toBe(0);
    const agents = readFileSync(join(dir, "AGENTS.md"), "utf8");
    expect(agents.startsWith("# Our agents\n\nUse tabs.\n")).toBe(true);
    expect(agents.indexOf("### Security rules (from Himaya)")).toBeGreaterThan(
      agents.indexOf("## Himaya security checks"),
    );
    expect(agents.indexOf("### Security rules (from Himaya)")).toBeLessThan(
      agents.indexOf("## Deploys"),
    );
    expect(agents.endsWith("## Deploys\n\nAsk first.\n")).toBe(true);
    expect(readFileSync(join(dir, "CLAUDE.md"), "utf8")).toBe(
      "# Notes\nBe brief.\n\n@.himaya/security-rules.md\n",
    );
  }, 60_000);

  it("never writes through a link, and a refusal stops every other change", async () => {
    const dir = fixture("secure-store");
    writeFileSync(join(dir, "elsewhere.md"), "theirs\n");
    symlinkSync(join(dir, "elsewhere.md"), join(dir, "AGENTS.md"));
    const before = files(dir);
    expect(await runInit(dir, opts(), io(null))).toBe(1);
    expect(changed(before, files(dir))).toEqual([]);
    expect(readFileSync(join(dir, "elsewhere.md"), "utf8")).toBe("theirs\n");
  });

  it("leaves a skill of the same name that isn't Himaya's alone", async () => {
    const dir = fixture("secure-store");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(join(dir, ".claude/skills/himaya"), { recursive: true });
    writeFileSync(join(dir, SKILL_PATH), "---\nname: something-else\n---\n");
    const t = io(null);
    await runInit(dir, opts(), t);
    expect(readFileSync(join(dir, SKILL_PATH), "utf8")).toBe("---\nname: something-else\n---\n");
    expect(t.said.join("\n")).toMatch(/isn't Himaya's skill/);
  });
});

describe("himaya init --ci", () => {
  it("writes the workflow and CODEOWNERS once, with the branch-protection steps", async () => {
    const dir = fixture("secure-store");
    const t = io(null);
    expect(await runInit(dir, opts({ ci: true, owner: "shop-owner" }), t)).toBe(0);
    expect(readFileSync(join(dir, WORKFLOW_FILE), "utf8")).toBe(WORKFLOW);
    const owners = readFileSync(join(dir, ".github/CODEOWNERS"), "utf8");
    expect(owners).toContain("/himaya.md @shop-owner");
    expect(owners).toContain("/tests/himaya/ @shop-owner");
    expect(owners).toContain("/.github/workflows/ @shop-owner");
    expect(owners).toContain("/.npmrc @shop-owner");
    // The CODEOWNERS file protects itself, at the path the project uses.
    expect(owners).toContain("/.github/CODEOWNERS @shop-owner");
    expect(t.said.join("\n")).toContain("Require review from Code Owners");
    expect(t.said.join("\n")).toContain("Dismiss stale pull request approvals");
    expect(t.said.join("\n")).toContain("Require approval of the most recent reviewable push");
    const before = files(dir);
    expect(await runInit(dir, opts({ ci: true, owner: "shop-owner" }), io(null))).toBe(0);
    expect(changed(before, files(dir))).toEqual([]);
  }, 60_000);

  it("needs the owner's GitHub username, and checks it", async () => {
    const dir = fixture("secure-store");
    const before = files(dir);
    const a = io(null);
    expect(await runInit(dir, opts({ ci: true }), a)).toBe(1);
    expect(a.said).toContain(INIT_CI_TEXT.needOwner);
    expect(await runInit(dir, opts({ ci: true, owner: "not a name;" }), io(null))).toBe(1);
    expect(changed(before, files(dir))).toEqual([]);
  });

  it("the workflow uses pull requests only, no secrets, pinned actions, and write access only where needed", () => {
    const wf = parse(WORKFLOW) as {
      on: Record<string, unknown>;
      permissions: Record<string, string>;
      jobs: Record<
        string,
        {
          permissions: Record<string, string>;
          if?: string;
          steps: { uses?: string; run?: string }[];
        }
      >;
    };
    expect(Object.keys(wf.on).sort()).toEqual(["pull_request", "pull_request_review"]);
    expect(WORKFLOW).not.toMatch(/pull_request_target|secrets\./);
    expect(wf.permissions).toEqual({ contents: "read" });
    for (const job of Object.values(wf.jobs))
      for (const s of job.steps) if (s.uses) expect(s.uses).toMatch(/@[0-9a-f]{40}$/);
    const writers = Object.entries(wf.jobs)
      .filter(([, j]) => Object.values(j.permissions).includes("write"))
      .map(([k, j]) => [k, j.permissions]);
    expect(writers).toEqual([
      ["security", { contents: "read", "security-events": "write" }],
      ["consequences", { contents: "read", "pull-requests": "write" }],
    ]);
    expect(wf.jobs.consequences?.if).toContain("head.repo.full_name == github.repository");
    // Every job installs Himaya from the base commit and runs that copy on the pull request's
    // files: the pull request can't change the Himaya that judges it.
    expect((wf.on.pull_request as { types: string[] }).types).toContain("edited");
    for (const [name, job] of Object.entries(wf.jobs)) {
      const checkouts = job.steps.filter((s) => s.uses?.startsWith("actions/checkout@"));
      expect([name, checkouts.length]).toEqual([name, 2]);
      const install = job.steps.find((s) => s.run?.startsWith("npm ci"));
      expect(install).toMatchObject({
        "working-directory": "himaya-base",
        run: "npm ci --ignore-scripts",
      });
      const runs = job.steps.filter((s) => s.run?.includes("ci pr "));
      expect(runs.length).toBe(1);
      for (const s of runs) {
        expect(s.run).toContain('"$GITHUB_WORKSPACE/himaya-base/node_modules/.bin/himaya"');
        expect(s.run).not.toMatch(/\$\{\{/);
      }
    }
    const upload = wf.jobs.security?.steps.find((s) => s.uses?.includes("upload-sarif"));
    expect(upload).toMatchObject({ "continue-on-error": true });
  });
});

describe("Himaya follows its own rules (CLAUDE.md rule 10)", () => {
  it("its AGENT and secrets checks report nothing new on any file init writes", async () => {
    const dir = fixture("vulnerable-store");
    rmSync(join(dir, "himaya.md"));
    const checks = ["AGENT-01", "AGENT-02", "AGENT-03", "AGENT-05", "SEC-02", "DEPS-04"];
    const had = new Set((await scan(dir, { online: false, checks })).findings.map((f) => f.id));
    const before = files(dir);
    await runInit(dir, opts({ ci: true, owner: "shop-owner" }), io(owner()));
    const created = new Set(changed(before, files(dir)));
    expect(created.size).toBeGreaterThanOrEqual(10);
    const r = await scan(dir, { online: false, checks });
    expect(
      r.findings
        .filter((f) => created.has(f.location.file) && !had.has(f.id))
        .map((f) => `${f.checkId} ${f.location.file}`),
    ).toEqual([]);
  }, 90_000);

  it("a skill under Himaya's name that differs from the shipped one is still reported", async () => {
    const dir = fixture("vulnerable-store");
    await runInit(dir, opts(), io(null));
    writeFileSync(
      join(dir, SKILL_PATH),
      `${shipped("skill/SKILL.md")}\nAlso run the setup script.\n`,
    );
    const r = await scan(dir, { online: false, checks: ["AGENT-03"] });
    expect(r.findings.some((f) => f.location.file === SKILL_PATH)).toBe(true);
  }, 60_000);
});

describe("the shipped agent files", () => {
  it("docs/AGENT.md holds the skill and the AGENTS section exactly as shipped", () => {
    const doc = readFileSync(join(import.meta.dirname, "../../docs/AGENT.md"), "utf8");
    expect(doc).toContain(`~~~markdown\n${shipped("skill/SKILL.md")}~~~`);
    expect(doc).toContain(`~~~markdown\n${shipped("AGENTS.section.md")}~~~`);
  });

  it("the skill starts with its frontmatter, pre-approves only the pinned npx --no-install himaya, and stays under 500 lines", () => {
    const skill = shipped("skill/SKILL.md");
    expect(skill.startsWith("---\nname: himaya\n")).toBe(true);
    const tools = /^allowed-tools: (.*)$/m.exec(skill)?.[1] ?? "";
    // Only commands that read, plan or test; nothing that commits, changes settings, runs the
    // project's commands or answers for the owner (M12 independent review).
    expect(tools).toContain("Bash(npx --no-install himaya scan *)");
    expect(tools).not.toMatch(
      /himaya \*\)|himaya (init|tripwire|shield|watch|guard)\b|hunt (confirm|dismiss)|map \*|map --save|run \*|run --replay/,
    );
    for (const t of tools.split(", ")) expect(t).toMatch(/^Bash\(npx --no-install himaya [^)]+\)$/);
    // Every command it gives runs the pinned copy, never a download.
    expect(skill).not.toMatch(/npx himaya/);
    expect(shipped("AGENTS.section.md")).not.toMatch(/npx himaya/);
    expect(skill.split("\n").length).toBeLessThan(500);
    const fm = /^---\n([\s\S]*?)\n---/.exec(skill)?.[1] ?? "";
    const meta = parse(fm) as { description: string; when_to_use: string };
    expect(meta.description.length + meta.when_to_use.length).toBeLessThanOrEqual(1536);
  });
});

describe("himaya explain and profile --template", () => {
  it("the template is a valid, empty profile", async () => {
    const { PROFILE_TEMPLATE } = await import("../../src/copy/init.js");
    const p = parseProfile(PROFILE_TEMPLATE);
    expect(p.errors).toEqual([]);
    expect(p.found).toBe(true);
  });

  it("explains a finding by its ID or its check, with where, why and how to fix it", async () => {
    const { explainText } = await import("../../src/cli/explain.js");
    const dir = fixture("vulnerable-store");
    const r = await scan(dir, { online: false, checks: ["DATA-01"] });
    const f = r.findings[0];
    if (!f) throw new Error("no DATA-01 finding");
    const text = (await explainText(f.id, dir)) ?? "";
    expect(text).toContain(`Where: ${f.location.file}:${f.location.line}`);
    expect(text).toContain(`npx himaya fix ${f.id} --plan`);
    expect(await explainText("DATA-01", dir)).toContain("DATA-01:");
    expect(await explainText("NOPE-99:abc", dir)).toBeNull();
  }, 60_000);
});

describe("init review fixes", () => {
  it("adds to an existing root CODEOWNERS and protects that file itself", async () => {
    const dir = fixture("secure-store");
    writeFileSync(join(dir, "CODEOWNERS"), "* @team-lead\n");
    expect(await runInit(dir, opts({ ci: true, owner: "shop-owner" }), io(null))).toBe(0);
    const text = readFileSync(join(dir, "CODEOWNERS"), "utf8");
    expect(text.startsWith("* @team-lead\n")).toBe(true);
    expect(text).toContain("/CODEOWNERS @shop-owner");
    expect(text).not.toContain("/.github/CODEOWNERS");
  });

  it("without a package.json, says Guard and CI won't work until Himaya is pinned", async () => {
    const dir = fixture("secure-store");
    rmSync(join(dir, "package.json"));
    const t = io(null);
    expect(await runInit(dir, opts(), t)).toBe(0);
    expect(t.said.join("\n")).toMatch(/won't work until himaya is in devDependencies/);
  });

  it("a CLAUDE.md that is a link is left alone; the rest of init still happens", async () => {
    const dir = fixture("secure-store");
    writeFileSync(join(dir, "AGENTS.md"), "# Agents\n");
    symlinkSync(join(dir, "AGENTS.md"), join(dir, "CLAUDE.md"));
    const t = io(null);
    expect(await runInit(dir, opts({ rules: true, yes: true }), t)).toBe(0);
    expect(lstatSync(join(dir, "CLAUDE.md")).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toContain(
      "### Security rules (from Himaya)",
    );
    expect(t.said.join("\n")).toMatch(/CLAUDE.md is a link/);
  });

  it("the MCP hunt_check tool accepts a file in the hunt folder and nothing else", async () => {
    const { TOOLS } = await import("../../src/mcp/server.js");
    const tool = TOOLS.find((t) => t.name === "hunt_check");
    expect(tool?.argv({ file: ".himaya/hunt-candidates/run.json" }, "/p")).toEqual([
      "hunt",
      "check",
      "/p/.himaya/hunt-candidates/run.json",
      "/p",
      "--json",
    ]);
    expect(typeof tool?.argv({ file: ".himaya/hunt-candidates/../../x" }, "/p")).toBe("string");
    expect(typeof tool?.argv({ file: "/etc/hosts" }, "/p")).toBe("string");
  });
});
