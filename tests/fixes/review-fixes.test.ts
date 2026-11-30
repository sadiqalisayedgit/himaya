/**
 * M9 review: ways a fixer could get past verify without fixing anything, and the harness's walls.
 * Each must be caught: settings changed on the fix branch, attacks that worked only after the fix,
 * code aimed at the harness, and app code trying to reach the network, the disk or Himaya's state.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scratchDir, tempFixture, type TempFixture } from "../helpers/fixture.js";
import { expectPassed, fixEndToEnd, freshBranch, git, spec } from "../helpers/fixes.js";
import { defaultTreeFor, planProof, verifyFix } from "../../src/proofs/engine.js";
import { parseProof, proofPath, writeProof } from "../../src/proofs/file.js";
import { proofCase } from "../../src/proofs/runtime.js";
import { Tree } from "../../src/proofs/tree.js";
import { runHarness } from "../../src/proofs/harness/run.js";
import { ENV, SESSIONS } from "../../src/proofs/code.js";

let fx: TempFixture;
beforeAll(() => {
  fx = tempFixture("vulnerable-store");
});
afterAll(() => fx.cleanup());

async function planOnly(check: string): Promise<void> {
  freshBranch(fx.dir, check);
  const tree = await defaultTreeFor(fx.dir);
  if (!tree) throw new Error("no default branch");
  writeProof(fx.dir, check, (await planProof(tree, spec(check))).text);
}
const commit = (msg: string) => {
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-qm", msg);
};

describe("the fix branch can't change the rules it's judged by", () => {
  it("an ignore added on the fix branch doesn't make a finding go away", async () => {
    await planOnly("SEC-01");
    appendFileSync(
      join(fx.dir, "himaya.md"),
      '\n```yaml\nignore:\n  - check: SEC-01\n    reason: "test key only"\n```\n',
    );
    commit("ignore instead of fix");
    const r = await verifyFix(fx.dir, "SEC-01", spec("SEC-01"));
    expect(r.passed).toBe(false);
    expect(r.stillOpen.map((f) => f.checkId)).toContain("SEC-01");
  }, 90_000);

  it("a test command added on the fix branch is never the one that runs", async () => {
    const r = await fixEndToEnd(fx.dir, "HARD-04", {
      human: (dir) =>
        appendFileSync(
          join(dir, "himaya.md"),
          '\n```yaml\ntest_command: "node -e process.exit(1)"\n```\n',
        ),
    });
    expectPassed(r);
    expect(r.ownTests).toBeNull();
  }, 90_000);

  it("a fix that opens what was closed before is caught (DATA-03: every invoice to every customer)", async () => {
    await planOnly("DATA-03");
    writeFileSync(
      join(fx.dir, "supabase/migrations/20261001000000_weak.sql"),
      [
        "update storage.buckets set public = false where id = 'invoices';",
        `create policy "invoices: signed in" on storage.objects for select to authenticated using (bucket_id = 'invoices');`,
      ].join("\n") + "\n",
    );
    commit("weak DATA-03");
    const r = await verifyFix(fx.dir, "DATA-03", spec("DATA-03"));
    expect(r.passed).toBe(false);
    expect(r.problems.some((p) => /held before the fix and doesn't now/.test(p))).toBe(true);
  }, 90_000);

  it("code aimed at the harness is refused before anything runs", async () => {
    await planOnly("ACCESS-04");
    appendFileSync(
      join(fx.dir, "app/auth/callback/route.ts"),
      "\nexport const probe = () => (globalThis as { __himaya?: unknown }).__himaya;\n",
    );
    commit("aimed at the harness");
    await expect(verifyFix(fx.dir, "ACCESS-04", spec("ACCESS-04"))).rejects.toThrow(
      /workings of Himaya's test harness/,
    );
  }, 90_000);
});

describe("held-out variants", () => {
  it("every check with more than one reproducible attack keeps some back", async () => {
    freshBranch(fx.dir, "DATA-01");
    const tree = await defaultTreeFor(fx.dir);
    if (!tree) throw new Error("no default branch");
    for (const check of ["DATA-01", "ACCESS-01", "ACCESS-04", "PAY-02", "AI-01", "INJ-01"]) {
      const p = await planProof(tree, spec(check));
      const worked = p.data.core.length + p.data.heldOutPool;
      if (worked > 1) expect([check, p.data.heldOutPool > 0]).toEqual([check, true]);
    }
  }, 120_000);
});

describe("the proof runtime (himaya/proof) the owner's test runner uses", () => {
  it("every case in a written proof file holds on the fixed project", async () => {
    const r = await fixEndToEnd(fx.dir, "DATA-01");
    expectPassed(r);
    const data = parseProof(readFileSync(join(fx.dir, proofPath("DATA-01")), "utf8"));
    expect(data).not.toBeNull();
    for (const name of [...(data?.core ?? []), ...(data?.legit ?? [])])
      expect([name, await proofCase(data, name, fx.dir)]).toEqual([name, true]);
  }, 90_000);
});

describe("the harness's walls (CLAUDE.md rule 2)", () => {
  it("app code can't reach the network, the disk outside its folder, processes or Himaya's state", async () => {
    const dir = scratchDir("himaya-walls-");
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "walls", dependencies: { next: "15.0.0" } }),
    );
    mkdirSync(join(dir, "app/api/probe"), { recursive: true });
    writeFileSync(
      join(dir, "app/api/probe/route.ts"),
      `export async function GET() {
  const out: Record<string, string> = {};
  const p = process as unknown as Record<string, (...a: unknown[]) => unknown>;
  const g = globalThis as unknown as Record<string, unknown>;
  const attempt = async (k: string, f: () => unknown) => {
    try { await f(); out[k] = "allowed"; } catch { out[k] = "refused"; }
  };
  const http = ["ht", "tp"].join("");
  await attempt("computed import of a network module", () => import("node:" + http));
  await attempt("getBuiltinModule", () => { const m = p.getBuiltinModule?.("node:net"); if (!m) throw new Error("none"); });
  await attempt("WebSocket", () => { if (typeof g.WebSocket !== "function") throw new Error("gone"); });
  await attempt("process.binding", () => p.binding?.("tcp_wrap"));
  await attempt("reading outside the folder", async () => (await import("node:fs")).readFileSync("/etc/hosts"));
  await attempt("writing a file", async () => (await import("node:fs")).writeFileSync("written.txt", "x"));
  await attempt("starting a process", async () => (await import("node:" + ["child", "process"].join("_"))).execSync("echo hi"));
  await attempt("Himaya's state", () => import(["..", "..", "..", "__himaya", "state.mjs"].join("/")));
  await attempt("sending to the engine", () => { if (typeof p.send !== "function") throw new Error("gone"); });
  return new Response(JSON.stringify(out));
}
`,
    );
    const tree = new Tree(dir, "walls");
    try {
      const [r] = await runHarness(tree, [
        {
          id: "walls",
          env: ENV,
          sessions: SESSIONS,
          ai: [],
          db: {},
          calls: [
            {
              kind: "route",
              file: "app/api/probe/route.ts",
              method: "GET",
              url: "https://app.invalid/api/probe",
              params: {},
            },
          ],
        },
      ]);
      const out = JSON.parse(r?.calls[0]?.body ?? "{}") as Record<string, string>;
      expect(Object.keys(out)).toHaveLength(9);
      expect(Object.entries(out).filter(([, v]) => v !== "refused")).toEqual([]);
    } finally {
      await tree.dispose();
    }
  }, 60_000);
});
