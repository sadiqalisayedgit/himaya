/**
 * M4c: tripwires on a temp git copy of secure-store. Nothing here touches the network: alerts are
 * handed to a recorder, and the app's own code is never run (only Himaya's template, after its
 * hash is checked).
 */
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseArgs } from "../../src/cli/args.js";
import { tripwireCommand } from "../../src/cli/tripwire.js";
import { threatsCommand } from "../../src/cli/threats.js";
import { scan } from "../../src/engine/scan.js";
import { planTripwires, readRecord, testTripwires } from "../../src/tripwires/manager.js";
import { appRoutes, matchesRoute } from "../../src/tripwires/routes.js";
import { middlewareSource } from "../../src/tripwires/templates/app.js";
import { walkProject } from "../../src/engine/files.js";
import { tempFixture, type TempFixture, scratchDir } from "../helpers/fixture.js";

async function capture(fn: () => Promise<number>): Promise<{ code: number; out: string }> {
  const out: string[] = [];
  const w1 = process.stdout.write.bind(process.stdout);
  const w2 = process.stderr.write.bind(process.stderr);
  process.stdout.write = (s: string) => out.push(s) > 0;
  process.stderr.write = (s: string) => out.push(s) > 0;
  try {
    return { code: await fn(), out: out.join("") };
  } finally {
    process.stdout.write = w1;
    process.stderr.write = w2;
  }
}
const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();

let fx: TempFixture;
let added: { code: number; out: string };
beforeAll(async () => {
  fx = tempFixture("secure-store");
  added = await capture(() => tripwireCommand(parseArgs(["add", fx.dir, "--yes"])));
}, 60_000);
afterAll(() => fx.cleanup());

describe("M4c done-when: tripwire add on secure-store", () => {
  it("asks first: without a yes in a non-terminal run it writes nothing", async () => {
    const other = tempFixture("secure-store");
    try {
      const r = await capture(() => tripwireCommand(parseArgs(["add", other.dir])));
      expect(r.code).toBe(1);
      expect(git(other.dir, "branch", "--list", "himaya/*")).toBe("");
      expect(existsSync(join(other.dir, "himaya/tripwire.ts"))).toBe(false);
    } finally {
      other.cleanup();
    }
  });

  it("writes the files on a himaya/ branch and leaves main alone", () => {
    expect(added.code).toBe(0);
    expect(git(fx.dir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("himaya/tripwires");
    expect(git(fx.dir, "log", "--format=%s", "main")).toBe("fixture");
    const committed = git(fx.dir, "show", "--name-only", "--format=", "HEAD").split("\n").sort();
    expect(committed).toEqual([
      ".himaya/tripwires.json",
      "app/layout.tsx",
      "himaya/Lure.tsx",
      "himaya/tripwire.ts",
      "middleware.ts",
    ]);
    // The lure value is only in the gitignored .env.local, never committed or printed.
    expect(git(fx.dir, "status", "--porcelain")).toBe("");
    const env = readFileSync(join(fx.dir, ".env.local"), "utf8");
    const value = /NEXT_PUBLIC_ADMIN_API_KEY=(\S+)/.exec(env)?.[1] ?? "";
    expect(value.length).toBeGreaterThanOrEqual(24);
    expect(added.out).not.toContain(value);
    expect(readFileSync(join(fx.dir, ".himaya/tripwires.json"), "utf8")).not.toContain(value);
  });

  it("picks decoys the app doesn't serve, and the tripwire code is small and dependency-free", () => {
    const r = readRecord(fx.dir);
    const routes = appRoutes(walkProject(fx.dir).files);
    expect(r?.decoys.length).toBeGreaterThanOrEqual(2);
    for (const d of r?.decoys ?? []) expect(matchesRoute(d.path, routes)).toBe(false);
    const code = readFileSync(join(fx.dir, "himaya/tripwire.ts"), "utf8");
    expect(code.split("\n").length).toBeLessThan(150);
    expect(code).not.toMatch(/^\s*import\s/m);
  });

  it("is observe-only: the middleware always lets the request through unchanged", () => {
    const mw = middlewareSource();
    expect([...mw.matchAll(/return\s+([^;]+);/g)].map((m) => m[1])).toEqual([
      "NextResponse.next()",
    ]);
    expect(mw).toMatch(/event\.waitUntil\(tripwire\(request\)\)/);
    expect(mw).not.toMatch(/rewrite|redirect|new Response|NextResponse\.json/);
  });

  it("tripwire test passes every case", async () => {
    const cases = await testTripwires(fx.dir);
    expect(cases.filter((c) => !c.passed)).toEqual([]);
    const names = cases.map((c) => c.name).join("\n");
    expect(names).toMatch(/alerts exactly once/);
    expect(names).toMatch(/a request with a real key \(same length as the lure\) trips nothing/);
    expect(names).toMatch(/real route \/api\/orders\/1 trips nothing/);
    expect(names).toMatch(/at most 5 alerts a minute/);
    expect(names).toMatch(/alerts go only to HIMAYA_ALERT_WEBHOOK/);
    expect(names).toMatch(/the response doesn't wait for the alert/);
    expect(names).toMatch(
      /a trap, a lure and a normal request all get the app's own response, unchanged/,
    );
    expect(names).toMatch(/the next minute's alert says how many were held back/);
    expect(names).toMatch(/IPv6 shortening keeps only the network/);
    expect(names).toMatch(/no mentions or markup reach the chat/);
    const cli = await capture(() => tripwireCommand(parseArgs(["test", fx.dir])));
    expect(cli.code).toBe(0);
    expect(cli.out).toMatch(/^Passed \d+ of \d+ tripwire tests\.$/m);
  });

  it("the scan stays at zero findings and reports the tripwires set", async () => {
    const r = await scan(fx.dir, { online: false });
    expect(r.findings).toEqual([]);
    expect(r.tripwires.set).toBe((readRecord(fx.dir)?.decoys.length ?? 0) + 1);
    expect(r.tripwires.problems).toEqual([]);
  }, 60_000);

  it("threats shows tripwires as a detection layer on TT-02 and TT-06", async () => {
    const r = await capture(() => threatsCommand(parseArgs([fx.dir])));
    const block = (id: string) => r.out.split("\n\n").find((b) => b.startsWith(id)) ?? "";
    const n = readRecord(fx.dir);
    const set = (n?.decoys.length ?? 0) + (n?.lures.length ?? 0);
    for (const id of ["TT-02", "TT-06"])
      expect(block(id)).toContain(`Tripwires: ${set} set, tested (detection, not defence)`);
    expect(block("TT-03")).toContain("Pattern alerts: not added (detection, not defence)");
    expect(block("TT-03")).not.toContain("Tripwires");
    // Defended here comes from the checks (this is secure-store): tests/threats show a layer never
    // changes a status.
    expect(r.out.split("\n").filter((l) => /^TT-\d\d · /.test(l))).toHaveLength(7);
  });

  it("list names the decoys and the lure without its value", async () => {
    const r = await capture(() => tripwireCommand(parseArgs(["list", fx.dir])));
    expect(r.out).toMatch(/TW-1 · decoy path \/api\//);
    expect(r.out).toMatch(
      /lure key NEXT_PUBLIC_ADMIN_API_KEY \(grants nothing; only its hash is stored\)/,
    );
  });
});

describe("tripwires that can't be trusted are reported, never run", () => {
  it("a changed tripwire file fails the test without running it, and the scan says so", async () => {
    const other = tempFixture("secure-store");
    try {
      await capture(() => tripwireCommand(parseArgs(["add", other.dir, "--yes"])));
      appendFileSync(join(other.dir, "himaya/tripwire.ts"), "\nexport const extra = 1;\n");
      const cases = await testTripwires(other.dir);
      expect(cases.find((c) => !c.passed)?.name).toBe(
        "himaya/tripwire.ts is exactly what Himaya wrote",
      );
      expect(cases.some((c) => /alerts/.test(c.name))).toBe(false);
      const decoy = readRecord(other.dir)?.decoys[0]?.path ?? "";
      mkdirSync(join(other.dir, "public"), { recursive: true });
      writeFileSync(join(other.dir, "public/robots.txt"), `User-agent: *\nDisallow: ${decoy}\n`);
      const r = await scan(other.dir, { online: false, checks: ["SEC-01"] });
      expect(r.tripwires.problems).toEqual([
        "The tripwire file himaya/tripwire.ts changed since Himaya wrote it; review it before trusting it.",
        `The decoy path ${decoy} appears in robots.txt; decoys must never be linked or listed.`,
      ]);
    } finally {
      other.cleanup();
    }
  }, 60_000);

  it("refuses an app that already has middleware, and decoys the app serves", () => {
    const other = tempFixture("secure-store", { git: false });
    try {
      writeFileSync(join(other.dir, "middleware.ts"), "export function middleware() {}\n");
      expect(() => planTripwires(other.dir)).toThrow(/already has middleware\.ts/);
    } finally {
      other.cleanup();
    }
    const served = tempFixture("secure-store", { git: false });
    try {
      mkdirSync(join(served.dir, "app/api/[...all]"), { recursive: true });
      writeFileSync(
        join(served.dir, "app/api/[...all]/route.ts"),
        "export async function GET() {}\n",
      );
      expect(() => planTripwires(served.dir)).toThrow(/already uses the paths/);
    } finally {
      served.cleanup();
    }
  });
});

describe("the registered lure is not a secret", () => {
  it("Guard lets code use the lure name once it is registered", async () => {
    const { guardCheck } = await import("../../src/guard/index.js");
    const call = (dir: string) =>
      guardCheck(
        JSON.stringify({
          cwd: dir,
          tool_name: "Write",
          tool_input: {
            file_path: join(dir, "components/Uses.tsx"),
            content: '"use client";\nexport const k = process.env.NEXT_PUBLIC_ADMIN_API_KEY;\n',
          },
        }),
      ).code;
    expect(call(fx.dir)).toBe(0);
    const plain = tempFixture("secure-store", { git: false });
    try {
      expect(call(plain.dir)).toBe(2);
    } finally {
      plain.cleanup();
    }
  });
});

describe("tripwire add refuses unsafe projects and leaves them as they were", () => {
  const add = (dir: string, ...more: string[]) =>
    capture(() => tripwireCommand(parseArgs(["add", dir, "--yes", ...more])));

  it("never writes through a link that leaves the project", async () => {
    const other = tempFixture("secure-store");
    const outside = scratchDir("himaya-outside-");
    try {
      symlinkSync(outside, join(other.dir, "himaya"));
      git(other.dir, "add", "-A");
      git(
        other.dir,
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.invalid",
        "commit",
        "-q",
        "-m",
        "link",
      );
      const r = await add(other.dir);
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/goes through a link/);
      expect(readdirSync(outside)).toEqual([]);
    } finally {
      other.cleanup();
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("refuses a dirty tree before making the branch", async () => {
    const other = tempFixture("secure-store");
    try {
      appendFileSync(join(other.dir, "app/layout.tsx"), "\n// my unsaved work\n");
      const r = await add(other.dir);
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/uncommitted changes/);
      expect(git(other.dir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
      expect(git(other.dir, "branch", "--list", "himaya/*")).toBe("");
      expect(existsSync(join(other.dir, "himaya/tripwire.ts"))).toBe(false);
    } finally {
      other.cleanup();
    }
  });

  it("refuses a lure name the app already uses", async () => {
    const other = tempFixture("secure-store");
    try {
      const r = await add(other.dir, "--lure", "NEXT_PUBLIC_SUPABASE_ANON_KEY");
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/already used in/);
    } finally {
      other.cleanup();
    }
  });

  it("reads the lure by name, so Next.js can include it", () => {
    const code = readFileSync(join(fx.dir, "himaya/tripwire.ts"), "utf8");
    expect(code).toMatch(/process\.env\.NEXT_PUBLIC_ADMIN_API_KEY;/);
    expect(code).not.toMatch(/process\.env\[/);
  });

  it("rejects a tampered record instead of running with its names", async () => {
    const other = tempFixture("secure-store");
    try {
      await add(other.dir);
      const p = join(other.dir, ".himaya/tripwires.json");
      writeFileSync(p, readFileSync(p, "utf8").replace("NEXT_PUBLIC_ADMIN_API_KEY", "PATH"));
      expect(readRecord(other.dir)).toBeNull();
      await expect(testTripwires(other.dir)).rejects.toThrow(/isn't valid/);
    } finally {
      other.cleanup();
    }
  });
});

describe("the scan's link check", () => {
  it("finds decoys linked from code, app/robots.ts and app/sitemap.ts, not look-alike paths", async () => {
    const other = tempFixture("secure-store");
    try {
      await capture(() => tripwireCommand(parseArgs(["add", other.dir, "--yes"])));
      const decoy = readRecord(other.dir)?.decoys[0]?.path ?? "";
      writeFileSync(
        join(other.dir, "app/robots.ts"),
        `export default () => ({ rules: { disallow: "${decoy}" } });\n`,
      );
      writeFileSync(
        join(other.dir, "app/sitemap.ts"),
        `export default () => [{ url: "https://x.invalid${decoy}" }];\n`,
      );
      writeFileSync(join(other.dir, "components/Csv.tsx"), `export const u = "${decoy}-csv";\n`);
      writeFileSync(join(other.dir, "components/Link.tsx"), `export const u = "${decoy}";\n`);
      const r = await scan(other.dir, { online: false, checks: ["SEC-01"] });
      expect([...r.tripwires.problems].sort()).toEqual(
        [
          `The decoy path ${decoy} appears in robots.txt; decoys must never be linked or listed.`,
          `The decoy path ${decoy} appears in the sitemap; decoys must never be linked or listed.`,
          `The decoy path ${decoy} appears in components/Link.tsx; decoys must never be linked or listed.`,
        ].sort(),
      );
      expect(r.summaryLine).toMatch(/3 tripwire problems/);
      const layout = join(other.dir, "app/layout.tsx");
      writeFileSync(layout, readFileSync(layout, "utf8").replace("<HimayaLure />", ""));
      const r2 = await scan(other.dir, { online: false, checks: ["SEC-01"] });
      expect(r2.tripwires.problems).toContain(
        "The lure was removed from app/layout.tsx, so it no longer reaches the page.",
      );
    } finally {
      other.cleanup();
    }
  }, 60_000);
});
