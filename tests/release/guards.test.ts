/**
 * M13 release guards (SELF-DEFENCE §2): each guard fails on the problem it exists for and passes on
 * this repo as it stands.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { findInvisible } from "../../src/engine/invisible.js";
import {
  dependencyScriptProblems,
  distTagProblems,
  invisibleProblems,
  lifecycleProblems,
  packedFiles,
  packProblems,
  readAllowlist,
  workflowProblems,
} from "../../scripts/release-guards.js";

const ROOT = join(import.meta.dirname, "..", "..");
const SHA = "3d3c42e5aac5ba805825da76410c181273ba90b1";

describe("dist-tag", () => {
  it("fails on a pre-release published as latest, and passes a stable version or another tag", () => {
    const latest = "      - run: npm publish --provenance --access public --tag latest\n";
    expect(distTagProblems("0.2.0-beta.1", latest)).toHaveLength(1);
    expect(distTagProblems("0.1.0", latest)).toEqual([]);
    expect(distTagProblems("0.2.0-beta.1", latest.replace("latest", "next"))).toEqual([]);
  });

  it("passes on this repo as it stands", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string };
    const wf = readFileSync(join(ROOT, ".github", "workflows", "release.yml"), "utf8");
    expect(distTagProblems(pkg.version, wf)).toEqual([]);
  });
});

describe("lifecycle scripts", () => {
  it("fails on each script that would run on a user's machine", () => {
    for (const k of [
      "preinstall",
      "install",
      "postinstall",
      "preprepare",
      "prepare",
      "postprepare",
      "prepublish",
    ]) {
      expect(lifecycleProblems({ scripts: { build: "tsc", [k]: "echo hi" } })).toHaveLength(1);
    }
  });
  it("passes on build-only scripts and on no scripts", () => {
    expect(lifecycleProblems({ scripts: { build: "tsc", test: "vitest", prepack: "x" } })).toEqual(
      [],
    );
    expect(lifecycleProblems({ name: "x" })).toEqual([]);
  });
  it("passes on Himaya's own package.json", () => {
    expect(lifecycleProblems(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")))).toEqual(
      [],
    );
  });
});

describe("install scripts in dependencies", () => {
  it("fails on a runtime dependency with an install script", () => {
    const lock = {
      packages: {
        "": { name: "himaya" },
        "node_modules/evil": { version: "1.0.0", hasInstallScript: true },
        "node_modules/a/node_modules/deep": { hasInstallScript: true, optional: true },
      },
    };
    expect(dependencyScriptProblems(lock)).toHaveLength(2);
  });
  it("passes on dev-only ones (they never reach users)", () => {
    const lock = { packages: { "node_modules/fsevents": { dev: true, hasInstallScript: true } } };
    expect(dependencyScriptProblems(lock)).toEqual([]);
  });
  it("passes on Himaya's own lockfile", () => {
    const lock: unknown = JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8"));
    expect(dependencyScriptProblems(lock)).toEqual([]);
  });
});

describe("package contents allow-list", () => {
  it("fails on a new file and on a listed file that's gone", () => {
    const p = packProblems(["dist/cli.js", "dist/new.js"], ["dist/cli.js", "README.md"]);
    expect(p.some((s) => s.includes("dist/new.js") && s.includes("isn't in"))).toBe(true);
    expect(p.some((s) => s.includes("README.md") && s.includes("no longer ships"))).toBe(true);
  });
  it("passes when they match exactly", () => {
    expect(packProblems(["a", "b"], ["b", "a"])).toEqual([]);
  });
  it("reads the list ignoring comments and blank lines", () => {
    expect(readAllowlist("# note\n\ndist/a.js\r\n  README.md  \n")).toEqual([
      "dist/a.js",
      "README.md",
    ]);
  });
  it("reads npm pack's JSON", () => {
    const json = JSON.stringify([{ files: [{ path: "z.js" }, { path: "a.js" }, { nope: 1 }] }]);
    expect(packedFiles(json)).toEqual(["a.js", "z.js"]);
  });
  it("the allow-list ships no tests, fixtures, docs-only files or secrets", () => {
    const list = readAllowlist(readFileSync(join(ROOT, "package-files.allowlist"), "utf8"));
    expect(list.length).toBeGreaterThan(0);
    const bad = list.filter((f) =>
      /^(fixtures|tests|_planted|scripts|src|\.github|docs)\/|(^|\/)\.env|\.test\.|\.map$/.test(f),
    );
    expect(bad).toEqual([]);
  });
});

describe("the allow-list matches the source (checked without building)", () => {
  it("every built file comes from a source file, and every source file is shipped", () => {
    const list = readAllowlist(readFileSync(join(ROOT, "package-files.allowlist"), "utf8"));
    const dist = list.filter((f) => f.startsWith("dist/"));
    const expected = readdirSync(join(ROOT, "src"), { recursive: true, withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => relative(join(ROOT, "src"), join(d.parentPath, d.name)).split(sep).join("/"))
      .map((f) => `dist/${f.replace(/\.ts$/, ".js")}`)
      .sort();
    expect(dist.slice().sort()).toEqual(expected);
  });
});

describe("workflows", () => {
  it("fails on an action pinned to a tag or branch", () => {
    const wf = `permissions:\n  contents: read\njobs:\n  a:\n    steps:\n      - uses: actions/checkout@v7\n      - uses: actions/setup-node@main\n`;
    expect(workflowProblems("x.yml", wf)).toHaveLength(2);
  });
  it("fails without top-level permissions", () => {
    const wf = `jobs:\n  a:\n    permissions:\n      contents: read\n    steps:\n      - uses: actions/checkout@${SHA}\n`;
    expect(workflowProblems("x.yml", wf)).toEqual(["x.yml has no top-level permissions block"]);
  });
  it("fails on write-all, read-all and write scopes the workflow isn't allowed", () => {
    const steps = `jobs:\n  a:\n    runs-on: x\n    steps:\n      - uses: actions/checkout@${SHA}\n`;
    expect(workflowProblems("ci.yml", `on: push\npermissions: write-all\n${steps}`)).toHaveLength(
      1,
    );
    expect(workflowProblems("ci.yml", `on: push\npermissions: read-all\n${steps}`)).toHaveLength(1);
    expect(
      workflowProblems("ci.yml", `on: push\npermissions:\n  contents: write\n${steps}`),
    ).toHaveLength(1);
    const job = `on: push\npermissions:\n  contents: read\njobs:\n  a:\n    permissions: write-all\n    steps: []\n`;
    expect(workflowProblems("ci.yml", job)).toHaveLength(1);
    const jobWrite = `on: push\npermissions:\n  contents: read\njobs:\n  a:\n    permissions:\n      id-token: write\n    steps: []\n`;
    expect(workflowProblems("ci.yml", jobWrite)).toHaveLength(1);
    expect(workflowProblems("release.yml", jobWrite)).toEqual([]);
  });
  it("fails on unpinned actions written flow-style, quoted or as a reusable workflow", () => {
    const wf = `on: push\npermissions:\n  contents: read\njobs:\n  a:\n    steps: [{uses: actions/checkout@v4}, {"uses": "actions/setup-node@v4"}]\n  b:\n    uses: someone/repo/.github/workflows/x.yml@main\n`;
    expect(workflowProblems("x.yml", wf)).toHaveLength(3);
  });
  it("fails on workflow_run, which runs with this repo's secrets after others' workflows", () => {
    expect(
      workflowProblems("x.yml", "on:\n  workflow_run:\n    workflows: [CI]\npermissions: {}\n"),
    ).toHaveLength(1);
  });
  it("fails on pull_request_target, in any form", () => {
    for (const on of [
      "on:\n  pull_request_target:\n",
      "on: [push, pull_request_target]\n",
      "on: pull_request_target\n",
    ]) {
      expect(workflowProblems("x.yml", `${on}permissions: {}\n`)).toHaveLength(1);
    }
  });
  it("passes on SHA-pinned actions, local actions and a comment naming pull_request_target", () => {
    const wf = `# never pull_request_target\non: push\nenv:\n  NOTE: "a # in a string; pull_request_target"\npermissions:\n  contents: read\njobs:\n  a:\n    steps:\n      - uses: actions/checkout@${SHA} # v7.0.1\n      - uses: ./local-action\n`;
    expect(workflowProblems("x.yml", wf)).toEqual([]);
  });
  it("passes on every workflow in this repo", () => {
    const dir = join(ROOT, ".github", "workflows");
    const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files)
      expect(workflowProblems(f, readFileSync(join(dir, f), "utf8"))).toEqual([]);
  });
});

describe("invisible characters", () => {
  it("fails on a hidden instruction and names file and line", () => {
    const tag = String.fromCodePoint(0xe0041);
    const p = invisibleProblems([{ path: "AGENTS.md", text: `ok\nhello${tag}\n` }], findInvisible);
    expect(p).toEqual(["AGENTS.md:2 holds an invisible character (U+E0041)"]);
  });
  it("passes on ordinary text", () => {
    expect(invisibleProblems([{ path: "a.md", text: "café — naïve ✓\n" }], findInvisible)).toEqual(
      [],
    );
  });
  it("no tracked file in this repo holds one", () => {
    const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
      .split("\0")
      .filter((p) => p && !/\.(png|jpe?g|gif|ico|wasm|pdf|zip|gz)$/i.test(p));
    const files = tracked.flatMap((p) => {
      try {
        return [{ path: p, text: readFileSync(join(ROOT, p), "utf8") }];
      } catch {
        return [];
      }
    });
    expect(invisibleProblems(files, findInvisible)).toEqual([]);
  });
});

describe("the monthly threat-review issue", () => {
  it("THREAT-WATCH.md still has the headings the workflow cuts the checklist from", () => {
    const doc = readFileSync(join(ROOT, "docs", "THREAT-WATCH.md"), "utf8");
    const at = ["## Sources", "## Steps", "## Review log"].map((h) => doc.indexOf(`\n${h}`));
    expect(at.every((i) => i > 0)).toBe(true);
    expect(at).toEqual(at.slice().sort((a, b) => a - b));
  });
  it("the workflow refuses to open an empty issue and counts only its own earlier issues", () => {
    const wf = readFileSync(join(ROOT, ".github", "workflows", "threat-review.yml"), "utf8");
    expect(wf).toContain("--author app/github-actions");
    expect(wf).toMatch(/grep -q '\^## Steps' body\.md/);
  });
});
