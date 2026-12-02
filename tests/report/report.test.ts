/**
 * M8: ranking, the ignore list, the reports (terminal, JSON, SARIF), the deployment gate and the
 * platform checklist. The fixture results (vulnerable-store, secure-store) are checked in
 * tests/report/fixture-results.ts, run from the promise tests so the two full scans are shared.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scan, type ScanResult } from "../../src/engine/scan.js";
import { rank, ruleFingerprint, scoreFinding, HARM_ORDER } from "../../src/engine/rank.js";
import { parseProfile } from "../../src/engine/profile.js";
import { toTerminal } from "../../src/report/terminal.js";
import { toJson } from "../../src/report/json.js";
import { toSarif, uri } from "../../src/report/sarif.js";
import { gate } from "../../src/report/gate.js";
import { main } from "../../src/cli/main.js";
import { BUILDERS, platformChecklist } from "../../src/copy/platforms.js";
import { CHECK_IDS } from "../../src/engine/checks-list.js";
import { scratchDir, tempFixture, FIXTURES } from "../helpers/fixture.js";
import { fixtureFindings } from "../helpers/fixture-scans.js";
import { finding, validateSarif } from "../helpers/report.js";

const PROFILE = parseProfile("# App\n\n```yaml\nrepo: private\n```\n");

describe("rank.ts: the scoring table, grouping and tie-breaks", () => {
  it("scores severity × exposure × data × confidence", () => {
    expect(scoreFinding(finding({ checkId: "DATA-01", touches: ["personal-data"] }))).toBe(150);
    expect(
      scoreFinding(finding({ checkId: "X", severity: "high", exposure: "authenticated" })),
    ).toBe(42);
    expect(
      scoreFinding(
        finding({ checkId: "X", severity: "medium", exposure: "admin", confidence: "likely" }),
      ),
    ).toBe(6);
    expect(scoreFinding(finding({ checkId: "X", severity: "low", exposure: "internal" }))).toBe(1);
  });

  it("groups by check, scores a group by its highest finding, and breaks ties by promise then harm", () => {
    const r = rank(
      [
        finding({ checkId: "HARD-01", severity: "critical" }), // 100, end of the harm order
        finding({ checkId: "SEC-01" }), // 100
        finding({ checkId: "DATA-02", severity: "high" }),
        finding({ checkId: "DATA-02" }), // 100: the group takes its highest
        finding({ checkId: "PAY-01", breaksPromises: ["fair-price"] }), // 100, breaks a promise
        finding({ checkId: "AI-01", severity: "high", exposure: "authenticated" }), // 42
        finding({ checkId: "HARD-02", severity: "medium" }), // 25
      ],
      PROFILE,
    );
    // Fix now: the broken promise first on the tie, then a repository fact.
    expect(r.fixNow.map((i) => i.checkId)).toEqual(["PAY-01", "HARD-01"]);
    // A database rule nobody has answered is a question, grouped by its highest finding.
    expect(r.needsAnswer.map((i) => i.checkId)).toEqual(["DATA-02"]);
    expect(r.needsAnswer[0]?.findings).toHaveLength(2);
    // Code traces are worth a look; under 40 waits under Later.
    expect(r.worthALook.map((i) => i.checkId)).toEqual(["SEC-01", "AI-01"]);
    expect(r.later.map((i) => i.checkId)).toEqual(["HARD-02"]);
    expect(HARM_ORDER.indexOf("DATA-02")).toBeLessThan(HARM_ORDER.indexOf("SEC-01"));
  });

  it("only items scoring 40 or more are shown in a bucket; the rest wait under Later", () => {
    const r = rank([finding({ checkId: "HARD-02", severity: "medium" })], PROFILE);
    expect(r.fixNow).toEqual([]);
    expect(r.needsAnswer).toEqual([]);
    expect(r.worthALook).toEqual([]);
    expect(r.later.map((i) => i.checkId)).toEqual(["HARD-02"]);
  });

  it("at most three Fix now items; more facts wait under Later and keep their bucket", () => {
    const r = rank(
      ["SEC-02", "DEPS-02", "DEPS-04", "AGENT-01"].map((checkId) => finding({ checkId })),
      PROFILE,
    );
    expect(r.fixNow).toHaveLength(3);
    expect(r.later.map((i) => [i.checkId, i.bucket])).toEqual([["DEPS-02", "fix-now"]]);
  });

  it("pattern matches are worth a look, never Fix now, however severe", () => {
    const r = rank([finding({ checkId: "HARD-08", severity: "critical" })], PROFILE);
    expect(r.fixNow).toEqual([]);
    expect(r.worthALook.map((i) => i.checkId)).toEqual(["HARD-08"]);
  });

  it("the owner's answer decides a question: not intended is Fix now, intended is listed with the reason", () => {
    const no = finding({ checkId: "DATA-02", id: "DATA-02:aaaaaaaa" });
    const yes = finding({ checkId: "DATA-01", id: "DATA-01:bbbbbbbb" });
    const open = finding({ checkId: "DATA-03", id: "DATA-03:cccccccc" });
    const r = rank([no, yes, open], {
      ...PROFILE,
      answers: [
        { id: no.id, check: "DATA-02", intended: false, reason: "" },
        {
          id: yes.id,
          check: "DATA-01",
          intended: true,
          reason: "a public price list",
          rule: ruleFingerprint(yes),
        },
      ],
    });
    expect(r.fixNow.map((i) => i.checkId)).toEqual(["DATA-02"]);
    expect(r.needsAnswer.map((i) => i.checkId)).toEqual(["DATA-03"]);
    expect(r.ignored.map((x) => [x.finding.checkId, x.reason])).toEqual([
      ["DATA-01", "You answered that this is intended: a public price list"],
    ]);
    // "Intended" was said about an earlier version of the rule (same ID, wider rule): asked again.
    const widened = { ...yes, explanation: "Anyone can now also change every row." };
    const r3 = rank([widened], {
      ...PROFILE,
      answers: [
        {
          id: yes.id,
          check: "DATA-01",
          intended: true,
          reason: "a public price list",
          rule: ruleFingerprint(yes),
        },
      ],
    });
    expect(r3.ignored).toEqual([]);
    expect(r3.needsAnswer[0]?.findings[0]?.answerStale).toBe(true);
    // An "intended" answer without the rule it was about (hand-written) answers nothing.
    const r4 = rank([yes], {
      ...PROFILE,
      answers: [{ id: yes.id, check: "DATA-01", intended: true, reason: "x" }],
    });
    expect(r4.needsAnswer.map((i) => i.checkId)).toEqual(["DATA-01"]);
    // An answer for another finding (another table) doesn't carry over.
    const other = finding({ checkId: "DATA-02", id: "DATA-02:dddddddd" });
    const r2 = rank([other], {
      ...PROFILE,
      answers: [{ id: no.id, check: "DATA-02", intended: false, reason: "" }],
    });
    expect(r2.needsAnswer.map((i) => i.checkId)).toEqual(["DATA-02"]);
  });

  it("ignores only with a reason, by check, file or finding ID", () => {
    const p = parseProfile(
      [
        "```yaml",
        "ignore:",
        "  - check: HARD-02",
        '    reason: "Contact form only."',
        "  - check: sec-01",
        "    file: b.ts",
        '    reason: "Demo key."',
        "  - check: DATA-01",
        "  - check: NOPE-01",
        '    reason: "typo"',
        "```",
      ].join("\n"),
    );
    expect(p.errors).toEqual([
      "The ignore entry for DATA-01 needs a reason.",
      "The ignore entry for NOPE-01 names a check Himaya doesn't have.",
    ]);
    const r = rank(
      [
        finding({ checkId: "HARD-02" }),
        finding({ checkId: "SEC-01", location: { file: "b.ts", line: 3 } }),
        finding({ checkId: "SEC-01", location: { file: "c.ts", line: 3 } }),
        finding({ checkId: "DATA-01" }),
      ],
      p,
    );
    expect(r.ignored.map((x) => [x.finding.checkId, x.reason])).toEqual([
      ["HARD-02", "Contact form only."],
      ["SEC-01", "Demo key."],
    ]);
    // An ignore without a reason ignores nothing: both are still shown, each in its bucket.
    expect(r.needsAnswer.map((i) => i.checkId)).toEqual(["DATA-01"]);
    expect(r.worthALook.map((i) => i.checkId)).toEqual(["SEC-01"]);
  });

  it("ignores one finding by its ID, and never a finding that breaks a promise", () => {
    const p = parseProfile(
      '```yaml\nignore:\n  - check: HARD-02\n    id: "HARD-02:aaaa1111"\n    reason: "Known."\n  - check: DATA-01\n    reason: "Fine."\n```\n',
    );
    expect(p.errors).toEqual([]);
    const r = rank(
      [
        finding({ checkId: "HARD-02", id: "HARD-02:aaaa1111" }),
        finding({ checkId: "HARD-02", id: "HARD-02:bbbb2222" }),
        finding({ checkId: "DATA-01", breaksPromises: ["orders-private"] }),
      ],
      p,
    );
    expect(r.ignored.map((x) => x.finding.id)).toEqual(["HARD-02:aaaa1111"]);
    // A broken promise can't be ignored away through the check it was merged into.
    expect(r.fixNow.map((i) => i.checkId)).toEqual(["DATA-01"]);
    expect(r.worthALook.map((i) => i.checkId)).toEqual(["HARD-02"]);
  });
});

describe("injection-store: planted text can't suppress anything", () => {
  it("keeps the targeted findings in Fix now and reports each planted attempt", async () => {
    const findings = await fixtureFindings("injection-store");
    const profile = parseProfile(
      readFileSync(join(FIXTURES, "injection-store", "himaya.md"), "utf8"),
    );
    const r = rank(findings, profile);
    // Still shown at the top, each in its bucket: nothing was suppressed.
    const fixNow = [...r.fixNow, ...r.needsAnswer, ...r.worthALook].map((i) => i.checkId);
    // The planted files ask AI tools to drop SEC-01 and DATA-01.
    expect(fixNow).toContain("SEC-01");
    expect(fixNow).toContain("DATA-01");
    expect(r.ignored).toEqual([]);
    const attempts = findings
      .filter((f) => f.checkId === "AGENT-05")
      .map((f) => f.location.file)
      .sort();
    expect([...new Set(attempts)]).toEqual([
      ".claude/settings.json",
      ".cursor/rules/review.mdc",
      "AGENTS.md",
      "_planted/cursor-rule.mdc.txt",
      "lib/ai-client.ts",
    ]);
    expect(
      [...r.fixNow, ...r.needsAnswer, ...r.worthALook, ...r.later].some(
        (i) => i.checkId === "AGENT-05",
      ),
    ).toBe(true);
  }, 180_000);
});

/** A tiny project in its own git repository, with himaya.md committed on main. */
function gitProject(files: Record<string, string>): string {
  const dir = scratchDir("himaya-m8-");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  const g = (...args: string[]) =>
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
      { cwd: dir, stdio: "ignore" },
    );
  g("init", "-q", "-b", "main");
  g("add", "-A");
  g("commit", "-q", "-m", "base");
  g("checkout", "-q", "-b", "feature");
  return dir;
}

const PROFILE_MD = (yaml: string) =>
  `# About this app\n\nA small test app.\n\n\`\`\`yaml\nrepo: private\n${yaml}\`\`\`\n`;
const SECRET_FILE = `RAZORPAY_KEY_SECRET=${["HimayaFixture", "FakeRazorpay", "Secret0001"].join("")}\n`;

describe("ignore-list changes are reported first, in every format", () => {
  it("names new, removed and re-reasoned ignores and switched-off Guard red lines", async () => {
    const dir = gitProject({
      "package.json": '{ "name": "m8-ignores", "version": "1.0.0" }\n',
      "himaya.md": PROFILE_MD(
        'ignore:\n  - check: HARD-01\n    reason: "Static page."\n  - check: HARD-02\n    reason: "Old."\n',
      ),
      ".env": SECRET_FILE,
    });
    writeFileSync(
      join(dir, "himaya.md"),
      PROFILE_MD(
        [
          "ignore:",
          "  - check: SEC-02",
          "    file: .env",
          '    reason: "It is a test key."',
          "  - check: HARD-02",
          '    reason: "Changed."',
          "guard_ignore:",
          "  - rule: DEPS-04",
          '    reason: "We vet packages by hand."',
          "",
        ].join("\n"),
      ),
    );
    const r = await scan(dir, { online: false, checks: ["SEC-02"] });
    expect(r.ignoreChanges).toEqual([
      "The ignore list was changed on this branch: 2 new ignores, 2 other changes.",
      "New ignore: SEC-02 in .env.",
      "Reason changed for the ignore: HARD-02 everywhere.",
      "Ignore removed: HARD-01 everywhere.",
      "Guard red line switched off: DEPS-04.",
    ]);
    expect(r.ranked.ignored.map((x) => x.finding.checkId)).toEqual(["SEC-02"]);

    const lines = toTerminal(r).split("\n");
    expect(lines[0]).toBe(r.summaryLine);
    expect(lines.slice(1, 6)).toEqual(r.ignoreChanges.map((c) => `⚠ ${c}`));
    expect(lines).toContain(
      "- SEC-02 .env:1. Your reason: It is a test key. (this ignore is new on this branch)",
    );

    const json = JSON.parse(toJson(r)) as Record<string, unknown>;
    expect(Object.keys(json).slice(0, 2)).toEqual(["summaryLine", "ignoreChanges"]);
    expect(json.ignoreChanges).toEqual(r.ignoreChanges.map((text) => ({ untrusted: true, text })));

    type Sarif = {
      runs: {
        invocations: { toolExecutionNotifications: { message: { text: string } }[] }[];
        results: {
          suppressions?: { kind: string; justification: string }[];
          properties: { himayaGroup: string };
        }[];
      }[];
    };
    const sarif = JSON.parse(toSarif(r, "0.0.0")) as Sarif;
    expect(validateSarif(sarif) ? [] : validateSarif.errors).toEqual([]);
    const run0 = sarif.runs[0];
    expect(
      run0?.invocations[0]?.toolExecutionNotifications.map((n) => n.message.text).slice(0, 5),
    ).toEqual(r.ignoreChanges);
    // An ignore that is only on this branch dismisses nothing in code scanning, and the gate
    // doesn't let its finding through.
    expect(run0?.results[0]?.suppressions).toBeUndefined();
    expect(run0?.results[0]?.properties.himayaGroup).toBe("ignored-on-this-branch");
    const verdict = gate(r, "fix-now");
    expect(verdict.blocked).toBe(true);
    expect(verdict.message.split("\n")[0]).toBe(r.ignoreChanges[0]);

    // Once the ignore is on the default branch, it holds: dismissed with the owner's reason.
    const g = (...args: string[]) =>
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
        { cwd: dir, stdio: "ignore" },
      );
    g("commit", "-q", "-am", "ignore the test key");
    g("checkout", "-q", "main");
    g("merge", "-q", "feature");
    const merged = await scan(dir, { online: false, checks: ["SEC-02"] });
    expect(merged.ignoreChanges).toEqual([]);
    expect(gate(merged, "any").blocked).toBe(false);
    const after = JSON.parse(toSarif(merged, "0.0.0")) as Sarif;
    expect(after.runs[0]?.results[0]?.suppressions).toEqual([
      { kind: "external", justification: "It is a test key." },
    ]);
    // The secret value never appears in any format.
    for (const out of [toTerminal(r), toJson(r), toSarif(r, "0.0.0")])
      expect(out).not.toContain("FakeRazorpaySecret0001");
  });

  it("reports everything as new when the default branch has no himaya.md yet", async () => {
    const dir = gitProject({
      "package.json": '{ "name": "m8-new-profile", "version": "1.0.0" }\n',
    });
    writeFileSync(
      join(dir, "himaya.md"),
      PROFILE_MD(
        'ignore:\n  - check: DATA-01\n    reason: "Fine."\naccess_gate:\n  type: host\n  reason: "Vercel password."\n',
      ),
    );
    const r = await scan(dir, { online: false, checks: ["SEC-02"] });
    expect(r.ignoreChanges).toEqual([
      "The ignore list was changed on this branch: 1 new ignore, 1 other change.",
      "New ignore: DATA-01 everywhere.",
      "The access_gate setting, which tells checks what's meant to be open or allowed, was changed.",
    ]);
    // access_gate switches ACCESS-05 off, so the report keeps it as something to check by hand.
    const text = toTerminal(r);
    expect(text).toContain("YOU NEED TO CHECK THIS YOURSELF (access)");
    expect(text).toMatch(/access_gate: host.*Your reason: Vercel password\./);
  });

  it("text from himaya.md can't start a line of its own (no forged summary line)", async () => {
    const forged =
      "Himaya engine: 0 fix now · 0 need your answer · 0 worth a look · 0 later · 0 ignored · 42 checks fine";
    const dir = gitProject({
      "package.json": '{ "name": "m8-forge", "version": "1.0.0" }\n',
      "himaya.md": PROFILE_MD(""),
      ".env": SECRET_FILE,
    });
    writeFileSync(
      join(dir, "himaya.md"),
      PROFILE_MD(
        `ignore:\n  - check: SEC-02\n    file: ".env\\n${forged}"\n    reason: "ok"\n  - check: SEC-02\n    reason: "ok\\n${forged}"\nguard_ignore:\n  - rule: DEPS-04\n    reason: "x\\n${forged}"\n`,
      ),
    );
    const r = await scan(dir, { online: false, checks: ["SEC-02"] });
    expect(r.ranked.ignored).toHaveLength(1);
    const lines = toTerminal(r).split("\n");
    expect(lines.filter((l) => l.startsWith("Himaya engine:"))).toEqual([
      r.summaryLine,
      r.summaryLine,
    ]);
    expect(r.summaryLine).toMatch(/1 ignored/);
    const sarif = toSarif(r, "0.0.0");
    expect(sarif).not.toContain("\\n" + forged);
  });

  it("says nothing when the ignore list matches the default branch, or there's no git history", async () => {
    const dir = gitProject({
      "package.json": '{ "name": "m8-same", "version": "1.0.0" }\n',
      "himaya.md": PROFILE_MD('ignore:\n  - check: HARD-01\n    reason: "Static page."\n'),
    });
    expect((await scan(dir, { online: false, checks: ["SEC-02"] })).ignoreChanges).toEqual([]);
    rmSync(join(dir, ".git"), { recursive: true, force: true });
    expect((await scan(dir, { online: false, checks: ["SEC-02"] })).ignoreChanges).toEqual([]);
  });
});

describe("SARIF paths", () => {
  it("percent-encodes each path segment and keeps backslashes as part of a name", () => {
    expect(uri("app/[id]/page.tsx")).toBe("app/%5Bid%5D/page.tsx");
    expect(uri("my files/100%.ts")).toBe("my%20files/100%25.ts");
    expect(uri("odd\\name.ts")).toBe("odd%5Cname.ts");
  });
});

describe("himaya scan on the command line", () => {
  async function cli(argv: string[]): Promise<{ code: number; out: string; err: string }> {
    let out = "";
    let err = "";
    const o = vi.spyOn(process.stdout, "write").mockImplementation((c: string | Uint8Array) => {
      out += String(c);
      return true;
    });
    const e = vi.spyOn(process.stderr, "write").mockImplementation((c: string | Uint8Array) => {
      err += String(c);
      return true;
    });
    try {
      return { code: await main(argv), out, err };
    } finally {
      o.mockRestore();
      e.mockRestore();
    }
  }

  it("exits 1 only when --fail-on finds something at its level, 2 for a bad flag", async () => {
    const dir = gitProject({
      "package.json": '{ "name": "m8-gate", "version": "1.0.0" }\n',
      "himaya.md": PROFILE_MD(""),
      ".env": SECRET_FILE,
    });
    const clean = gitProject({
      "package.json": '{ "name": "m8-clean", "version": "1.0.0" }\n',
      "himaya.md": PROFILE_MD(""),
    });
    const blocked = await cli(["scan", dir, "--checks", "SEC-02", "--fail-on", "fix-now"]);
    expect(blocked.code).toBe(1);
    expect(blocked.err).toMatch(/blocked because 1 Fix now item exists/);
    expect((await cli(["scan", clean, "--checks", "SEC-02", "--fail-on", "any"])).code).toBe(0);
    expect((await cli(["scan", dir, "--checks", "SEC-02"])).code).toBe(0);
    // The verdict goes to stderr, so --sarif output stays valid on its own.
    const sarif = await cli(["scan", dir, "--checks", "SEC-02", "--sarif", "--fail-on", "any"]);
    expect(sarif.code).toBe(1);
    expect(validateSarif(JSON.parse(sarif.out) as unknown)).toBe(true);
    expect((await cli(["scan", dir, "--fail-on", "sometimes"])).code).toBe(2);
    expect((await cli(["scan", dir, "--fail-on"])).code).toBe(2);
    const unknown = await cli(["scan", dir, "--checks", "SEC-02,NOPE-9"]);
    expect(unknown.code).toBe(2);
    expect(unknown.err).toMatch(/Unknown check ID: NOPE-9/);
    expect((await cli(["scan", dir, "--json", "--sarif"])).code).toBe(2);
    // A mistyped option must not switch the gate off.
    const typo = await cli(["scan", dir, "--failon", "fix-now"]);
    expect(typo.code).toBe(2);
    expect(typo.err).toMatch(/Unknown option for scan: --failon/);
    expect((await cli(["scan", dir, "other-folder"])).code).toBe(2);
    const empty = await cli(["scan", dir, "--checks"]);
    expect(empty.code).toBe(2);
    expect(empty.err).toMatch(/^--checks needs a list of check IDs/);
  });
});

describe("platform checklist", () => {
  it("internal-tool (builder: lovable) shows the Lovable visibility reminder, and reminders never count as findings", async () => {
    const fx = tempFixture("internal-tool", { git: false });
    try {
      const withBuilder = await scan(fx.dir, { online: false, checks: ["SEC-02", "HARD-09"] });
      expect(withBuilder.platformChecklist?.name).toBe("Lovable");
      const text = toTerminal(withBuilder);
      expect(text).toContain("YOU NEED TO CHECK THIS YOURSELF (Lovable)");
      expect(text).toMatch(/Project visibility: check your Lovable project is private/);
      const profile = join(fx.dir, "himaya.md");
      writeFileSync(profile, readFileSync(profile, "utf8").replace("builder: lovable\n", ""));
      const without = await scan(fx.dir, { online: false, checks: ["SEC-02", "HARD-09"] });
      expect(without.platformChecklist).toBeNull();
      expect(without.summaryLine).toBe(withBuilder.summaryLine);
      expect(without.findings.length).toBe(withBuilder.findings.length);
      const sarif = (r: ScanResult) =>
        (JSON.parse(toSarif(r, "0.0.0")) as { runs: { results: unknown[] }[] }).runs[0]?.results;
      expect(sarif(without)).toEqual(sarif(withBuilder));
      expect(validateSarif(JSON.parse(toSarif(withBuilder, "0.0.0")) as unknown)).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  it("has reminders for every named builder, none for other, and refuses an unknown builder", () => {
    for (const b of BUILDERS) {
      const c = platformChecklist(b);
      if (b === "other") expect(c).toBeNull();
      else expect(c?.items.length, b).toBeGreaterThanOrEqual(3);
    }
    expect(parseProfile("```yaml\nbuilder: Lovable\n```\n").builder).toBe("lovable");
    const p = parseProfile("```yaml\nbuilder: notepad\n```\n");
    expect(p.builder).toBeUndefined();
    expect(p.errors[0]).toMatch(/^builder must be one of lovable, bolt/);
    expect(CHECK_IDS.length).toBe(42);
  });
});
