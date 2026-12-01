/**
 * `npm run demo`: every scenario in ROADMAP M11, run for real on temporary copies of the fixtures,
 * written to docs/DEMO.md. Scenarios 18 and 20 are live runs with AI sub-agents, recorded in
 * docs/demo/ and included here as they were run.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { ROOT, type Scenario } from "./kit.js";
import { openShop, scenario1 } from "./shop.js";
import {
  scenario2,
  scenario3,
  scenario4,
  scenario5,
  scenario6,
  scenario7,
  scenario8,
  scenario9,
  threatsBefore,
} from "./scenarios-a.js";
import { scenario10, scenario11, scenario12, scenario13 } from "./scenarios-b.js";
import { scenario14, scenario15, scenario16, scenario17, scenario19 } from "./scenarios-c.js";

const only = (process.env.DEMO_ONLY ?? "").split(",").filter(Boolean).map(Number);
const wanted = (n: number) => !only.length || only.includes(n);

// Every finished scenario is kept, and DEMO.md is written even when a later one fails or the
// run is stopped part-way, so a slow laptop never loses the work.
const done: Scenario[] = [];
afterAll(() => {
  // A run that stopped part-way never replaces a complete DEMO.md.
  const complete = !only.length && done.length === 18;
  writeFileSync(join(ROOT, complete ? "docs/DEMO.md" : "docs/demo/partial.md"), render(done));
});

const HOUR = 3_600_000;

it(
  "the shop's scenarios (1, 2, 3, 7, 8, 14)",
  async () => {
    if (![1, 2, 3, 7, 8, 14].some(wanted)) return;
    const shop = openShop();
    try {
      const before = threatsBefore(shop);
      if ([1, 2, 3, 8, 14].some(wanted)) {
        const s1 = (await scenario1(shop)).s;
        if (wanted(1)) done.push(s1);
        const s2 = await scenario2(shop);
        if (wanted(2)) done.push(s2);
        const s3 = scenario3(shop, before);
        if (wanted(3)) done.push(s3);
        if (wanted(8)) done.push(await scenario8(shop));
        if (wanted(14)) done.push(scenario14(shop));
      }
      if (wanted(7)) done.push(await scenario7(shop));
    } finally {
      if (!process.env.DEMO_KEEP) shop.fx.cleanup();
    }
  },
  HOUR,
);

it(
  "the other scenarios (4–6, 9–13, 15–17, 19)",
  async () => {
    if (wanted(4)) done.push(scenario4());
    if (wanted(5)) done.push(scenario5());
    if (wanted(6)) done.push(scenario6());
    if (wanted(9)) done.push(scenario9());
    if (wanted(10)) done.push(await scenario10());
    if (wanted(11)) done.push(scenario11());
    if (wanted(12)) done.push(scenario12());
    if (wanted(13)) done.push(await scenario13());
    if (wanted(15)) done.push(scenario15());
    if (wanted(16)) done.push(scenario16());
    if (wanted(17)) done.push(scenario17());
    if (wanted(19)) done.push(scenario19());
  },
  HOUR,
);

it("every scenario shows what it should", () => {
  expect(done.filter((s) => !s.passed).map((s) => s.n)).toEqual([]);
});

const LIVE: { n: number; title: string; file: string; summary: string }[] = [
  {
    n: 18,
    title: "Hunt across the whole app",
    file: "18-hunt.md",
    summary:
      "On clinic-app and vulnerable-store with their promises removed, AI hunters propose rules for every surface; the engine convicts only what it finds broken; the owner decides.",
  },
  {
    n: 20,
    title: "Any project",
    file: "20-universal.md",
    summary:
      "`/himaya`'s universal loop on plain-node-api (JavaScript) and py-api (Python): hunter, prover, fixer and adversary as separate agents; the engine runs every test and decides.",
  },
];

function render(done: Scenario[]): string {
  const sections = [
    ...done.map((s) => ({
      n: s.n,
      title: s.title,
      ok: s.passed,
      body: [s.summary, "", ...s.transcript.lines].join("\n"),
    })),
    ...LIVE.filter((l) => !only.length || only.includes(l.n)).map((l) => {
      const p = join(ROOT, "docs/demo", l.file);
      const text = existsSync(p) ? readFileSync(p, "utf8") : null;
      return {
        n: l.n,
        title: l.title,
        ok: text !== null,
        body: `${l.summary}\n\n${text ?? "_Not run yet._"}`,
      };
    }),
  ].sort((a, b) => a.n - b.n);
  const table = [
    "| # | Scenario | Result |",
    "|---|---|---|",
    ...sections.map(
      (x) =>
        `| ${x.n} | [${x.title}](#${x.n}-${x.title
          .toLowerCase()
          .replace(/[^a-z0-9 -]/g, "")
          .replace(/ /g, "-")}) | ${x.ok ? "✓" : "✗"} |`,
    ),
  ].join("\n");
  return `# Himaya: the full loop, demonstrated

Twenty scenarios from ROADMAP M11, run for real on temporary copies of Himaya's test fixtures (apps built with deliberate weaknesses; never deployed). Scenarios 1–17 and 19 were produced by \`npm run demo\`, which drives the real \`himaya\` command as a person or a coding agent would and records each Himaya command and its output here; git steps are shown as the commands an owner would type, and scenario 13 calls the same functions as the shield commands (it says why). Scenarios 18 and 20 were run live with AI sub-agents and are included as they were recorded. Where an agent's words appear, they show what the Himaya skill tells the agent to say; where a fix appears, Himaya's own patch stands in for the agent's edit unless the scenario says otherwise. Every fix below shown as verified passed \`himaya verify\` (scenario 20: the universal loop's \`himaya run\`); one deliberately weak fix (scenario 7) and one fix the gate kept blocking (scenario 8) show what failing looks like.

Temporary folders appear as \`.\` or \`<temp>\`. Secrets are masked; the keys in the fixtures are fake.

${table}

${sections.map((x) => `## ${x.n}. ${x.title}\n\n${x.body}`).join("\n\n")}
`;
}
