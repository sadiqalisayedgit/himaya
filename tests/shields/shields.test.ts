/**
 * M7d: stopgap shields. The definition schema, offline matching (DEPS-02's second source), `shield
 * add` on a branch, the engine-owned suite and `verify SHIELD:<advisory>`, expiry and clean removal,
 * layer honesty, block events, and a deliberately weak shield the suite must catch. Only the
 * fixture-only HIMAYA-FIXTURE-SHIELD-1 is ever added to an app; nothing here touches the network.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { scan } from "../../src/engine/scan.js";
import { parseShield, type ShieldDefinition } from "../../src/shields/schema.js";
import { SHIPPED_SHIELD_FILES, shippedShields } from "../../src/data/shields.js";
import {
  commitRemoval,
  commitShield,
  planShield,
  readShieldRecord,
  shieldStatus,
  testShields,
  ShieldRefused,
  SHIELDS_RECORD,
} from "../../src/shields/manager.js";
import { shieldsSource } from "../../src/shields/templates/app.js";
import { planTripwires, testTripwires, writeTripwires } from "../../src/tripwires/manager.js";
import { tempFixture } from "../helpers/fixture.js";
import { readdirSync } from "node:fs";
import { matcherRegex } from "../../src/packs/nextjs/auth.js";

const FIXTURE_DEF = (() => {
  const p = parseShield(
    JSON.parse(
      readFileSync(
        resolve(import.meta.dirname, "..", "data", "shields", "HIMAYA-FIXTURE-SHIELD-1.json"),
        "utf8",
      ),
    ) as unknown,
  );
  if (!p.ok) throw new Error(p.errors.join("; "));
  return p.def;
})();
const ID = "HIMAYA-FIXTURE-SHIELD-1";
const DEFS: ShieldDefinition[] = [...shippedShields(), FIXTURE_DEF];

const git = (dir: string, ...args: string[]) =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    {
      cwd: dir,
      encoding: "utf8",
    },
  ).trim();

/** Bumps the stub library to a version, committed on the current branch. */
function bump(dir: string, version: string) {
  for (const f of ["package.json", "package-lock.json"]) {
    const p = join(dir, f);
    writeFileSync(p, readFileSync(p, "utf8").replaceAll('"1.0.0"', `"${version}"`));
  }
  git(dir, "commit", "-qam", `Upgrade to ${version}`);
}

describe("M7d done-when on shield-store", () => {
  it("scan offers the stopgap; add writes it on a branch; test and verify pass; the upgrade retires it; remove is clean", async () => {
    const fx = tempFixture("shield-store");
    try {
      const before = git(fx.dir, "ls-files").split("\n").sort();
      const first = await scan(fx.dir, {
        online: false,
        checks: ["DEPS-02"],
        shields: [FIXTURE_DEF],
      });
      expect(first.findings.map((f) => f.subject)).toEqual([`advisory:${ID}`]);
      expect(first.findings[0]?.explanation).toMatch(
        /Stopgap available.*himaya shield add HIMAYA-FIXTURE-SHIELD-1/,
      );

      const plan = await planShield(fx.dir, ID, DEFS);
      expect(Object.keys(plan.contents).sort()).toEqual([
        "himaya/shields.json",
        "himaya/shields.ts",
        "middleware.ts",
      ]);
      const { branch, files } = commitShield(fx.dir, plan);
      expect(branch).toBe("himaya/shield-himaya-fixture-shield-1");
      expect(git(fx.dir, "rev-parse", "--abbrev-ref", "HEAD")).toBe(branch);
      expect(git(fx.dir, "show", "--name-only", "--format=", "HEAD").split("\n").sort()).toEqual(
        [...files].sort(),
      );
      // main is untouched.
      expect(git(fx.dir, "ls-tree", "-r", "--name-only", "main").split("\n").sort()).toEqual(
        before,
      );
      // The matcher is small and has no dependencies.
      const matcher = readFileSync(join(fx.dir, "himaya/shields.ts"), "utf8");
      expect(matcher.split("\n").length).toBeLessThan(200);
      expect(matcher).not.toMatch(/^import /m);

      const cases = await testShields(fx.dir, DEFS);
      expect(cases.filter((c) => !c.passed)).toEqual([]);
      const names = cases.map((c) => c.name).join("\n");
      expect(names).toMatch(
        /requests? with the shape HIMAYA-FIXTURE-SHIELD-1 refuses get the app's normal 400/,
      );
      expect(names).toMatch(/ordinary requests? to the app's routes pass/);
      expect(names).toMatch(/only look similar pass/);
      expect(names).toMatch(/runs first in middleware\.ts/);
      expect(names).toMatch(/shield\.block security event/);
      expect((await testShields(fx.dir, DEFS, { only: ID })).every((c) => c.passed)).toBe(true);

      // Active: the finding says so instead of offering it again.
      const active = await scan(fx.dir, {
        online: false,
        checks: ["DEPS-02"],
        shields: [FIXTURE_DEF],
      });
      expect(active.findings[0]?.explanation).toMatch(
        /A stopgap shield for it has been active since/,
      );

      // The upgrade lands: the shield is no longer needed, under Later.
      bump(fx.dir, "1.0.1");
      const after = await scan(fx.dir, {
        online: false,
        checks: ["DEPS-02"],
        shields: [FIXTURE_DEF],
      });
      expect(after.findings.map((f) => [f.title, f.severity, f.subject])).toEqual([
        ["This shield is no longer needed.", "low", `shield-expired:${ID}`],
      ]);
      expect((await shieldStatus(fx.dir, DEFS)).find((s) => s.advisory === ID)?.state).toBe(
        "no-longer-needed",
      );

      const removal = commitRemoval(fx.dir, ID, DEFS);
      expect(removal.branch).toBe("himaya/remove-shield-himaya-fixture-shield-1");
      // Clean: every Himaya file is gone, and the tree is main's plus the upgrade.
      for (const f of ["himaya/shields.ts", "himaya/shields.json", "middleware.ts", SHIELDS_RECORD])
        expect(existsSync(join(fx.dir, f)), f).toBe(false);
      expect(git(fx.dir, "diff", "--name-only", "main", "HEAD").split("\n").sort()).toEqual([
        "package-lock.json",
        "package.json",
      ]);
    } finally {
      fx.cleanup();
    }
  }, 240_000);

  it("a weak shield that matches the header on one route only is caught by the suite", async () => {
    const fx = tempFixture("shield-store");
    try {
      // A second route the shield must also guard.
      execFileSync("mkdir", ["-p", join(fx.dir, "app/api/preview")]);
      writeFileSync(
        join(fx.dir, "app/api/preview/route.ts"),
        'export async function GET() {\n  return new Response("ok");\n}\n',
      );
      git(fx.dir, "add", "-A");
      git(fx.dir, "commit", "-qm", "preview route");
      commitShield(fx.dir, await planShield(fx.dir, ID, DEFS));
      const active = JSON.parse(readFileSync(join(fx.dir, "himaya/shields.json"), "utf8")) as {
        active: Parameters<typeof shieldsSource>[0];
      };
      const weak = shieldsSource(active.active).replace(
        "if (!pathMatches(m.path, url.pathname)) return false;",
        'if (url.pathname !== "/api/render") return false;',
      );
      expect(weak).not.toBe(shieldsSource(active.active));
      const cases = await testShields(fx.dir, DEFS, { matcherSource: weak });
      const failed = cases.filter((c) => !c.passed);
      expect(failed.map((c) => c.name)).toEqual([
        expect.stringMatching(
          /with the shape HIMAYA-FIXTURE-SHIELD-1 refuses get the app's normal 400/,
        ),
      ]);
      // It misses the shape everywhere but /api/render, the preview route included.
      expect(failed[0]?.detail).toMatch(/^GET \//);
      // An edited copy of the definition or matcher in the app is refused before anything runs.
      writeFileSync(join(fx.dir, "himaya/shields.ts"), weak);
      const edited = await testShields(fx.dir, DEFS);
      expect(
        edited.some(
          (c) => !c.passed && /himaya\/shields\.ts is exactly what Himaya wrote/.test(c.name),
        ),
      ).toBe(true);
    } finally {
      fx.cleanup();
    }
  }, 240_000);
});

describe("wiring", () => {
  it("puts the guard first in the app's own middleware and a route shield first in its handler; removal restores both exactly", async () => {
    const fx = tempFixture("shield-store");
    try {
      const own =
        'import { NextResponse, type NextRequest } from "next/server";\n\nexport function middleware(req: NextRequest) {\n  const res = NextResponse.next();\n  res.headers.set("x-frame-options", "DENY");\n  return res;\n}\n\nexport const config = { matcher: ["/api/:path*"] };\n';
      writeFileSync(join(fx.dir, "middleware.ts"), own);
      git(fx.dir, "add", "-A");
      git(fx.dir, "commit", "-qm", "own middleware");
      const routeDef: ShieldDefinition = {
        ...FIXTURE_DEF,
        advisory: "HIMAYA-FIXTURE-SHIELD-2",
        layer: { type: "route", route: "/api/render" },
      };
      const defs = [...DEFS, routeDef];
      commitShield(fx.dir, await planShield(fx.dir, ID, defs));
      const mw = readFileSync(join(fx.dir, "middleware.ts"), "utf8");
      expect(mw).toMatch(
        /export function middleware\(req: NextRequest\) \{\n {2}const himayaShield = shieldResponse\(req\); \/\/ himaya-shield\n/,
      );
      // The app's matcher only covers /api: the suite says the shield doesn't reach "/".
      const cases = await testShields(fx.dir, defs);
      expect(cases.filter((c) => !c.passed).map((c) => c.name)).toEqual([
        "the middleware runs for every path HIMAYA-FIXTURE-SHIELD-1 guards",
      ]);
      git(fx.dir, "checkout", "-q", "main");
      git(fx.dir, "branch", "-D", "himaya/shield-himaya-fixture-shield-1");
      // The route shield instead.
      const original = readFileSync(join(fx.dir, "app/api/render/route.ts"), "utf8");
      commitShield(fx.dir, await planShield(fx.dir, "HIMAYA-FIXTURE-SHIELD-2", defs));
      const route = readFileSync(join(fx.dir, "app/api/render/route.ts"), "utf8");
      expect(route).toMatch(
        /export async function GET\(req: Request\) \{\n {2}const himayaShield = shieldResponse\(req, "\/api\/render"\); \/\/ himaya-shield\n/,
      );
      expect(route).toMatch(
        /^import \{ shieldResponse \} from "\.\.\/\.\.\/\.\.\/himaya\/shields"; \/\/ himaya-shield$/m,
      );
      expect((await testShields(fx.dir, defs)).filter((c) => !c.passed)).toEqual([]);
      commitRemoval(fx.dir, "HIMAYA-FIXTURE-SHIELD-2", defs);
      expect(readFileSync(join(fx.dir, "app/api/render/route.ts"), "utf8")).toBe(original);
      expect(readFileSync(join(fx.dir, "middleware.ts"), "utf8")).toBe(own);
    } finally {
      fx.cleanup();
    }
  }, 240_000);

  it("with tripwires set, the shield goes first in Himaya's combined middleware, both tests pass, and removal restores the tripwires' own", async () => {
    const fx = tempFixture("shield-store");
    try {
      writeTripwires(fx.dir, planTripwires(fx.dir));
      git(fx.dir, "add", "-A");
      git(fx.dir, "commit", "-qm", "tripwires");
      const tripMiddleware = readFileSync(join(fx.dir, "middleware.ts"), "utf8");
      commitShield(fx.dir, await planShield(fx.dir, ID, DEFS));
      const mw = readFileSync(join(fx.dir, "middleware.ts"), "utf8");
      expect(mw.indexOf("shieldResponse(request)")).toBeLessThan(mw.indexOf("tripwire(request)"));
      expect((await testShields(fx.dir, DEFS)).filter((c) => !c.passed)).toEqual([]);
      expect((await testTripwires(fx.dir)).filter((c) => !c.passed)).toEqual([]);
      commitRemoval(fx.dir, ID, DEFS);
      expect(readFileSync(join(fx.dir, "middleware.ts"), "utf8")).toBe(tripMiddleware);
      expect((await testTripwires(fx.dir)).filter((c) => !c.passed)).toEqual([]);
    } finally {
      fx.cleanup();
    }
  }, 240_000);

  it("a shield older than 30 days without the upgrade says shields are temporary", async () => {
    const fx = tempFixture("shield-store");
    try {
      commitShield(
        fx.dir,
        await planShield(fx.dir, ID, DEFS),
        new Date(Date.now() - 40 * 86_400_000),
      );
      const r = await scan(fx.dir, { online: false, checks: ["DEPS-02"], shields: [FIXTURE_DEF] });
      expect(r.findings[0]?.explanation).toMatch(
        /Shields are temporary: this one has been in place for 40 days\. Upgrade himaya-fixture-vulnerable-lib\./,
      );
      expect(readShieldRecord(fx.dir)?.shields.map((s) => s.advisory)).toEqual([ID]);
    } finally {
      fx.cleanup();
    }
  }, 240_000);
});

describe("layer honesty and the shipped definition", () => {
  it("a host-layer definition gives steps and never a shield: the Next.js middleware bypass on vulnerable-store", async () => {
    const fx = tempFixture("vulnerable-store");
    try {
      const r = await scan(fx.dir, { online: false, checks: ["DEPS-02"] });
      expect(r.findings.map((f) => [f.subject, f.severity])).toEqual([
        ["advisory:GHSA-f82v-jwr5-mffw", "critical"],
      ]);
      expect(r.findings[0]?.explanation).toMatch(
        /can't be blocked from inside the app.*drop the x-middleware-subrequest header/,
      );
      expect(r.findings[0]?.explanation).not.toMatch(/Stopgap available/);
      expect(r.findings[0]?.explanation).toMatch(/Version 14\.2\.25 fixes it\./);
      await expect(planShield(fx.dir, "GHSA-f82v-jwr5-mffw", DEFS)).rejects.toThrow(
        /can't be blocked from inside the app/,
      );
      expect((await shieldStatus(fx.dir, DEFS)).map((s) => [s.advisory, s.state])).toEqual([
        ["GHSA-f82v-jwr5-mffw", "host-only"],
      ]);
    } finally {
      fx.cleanup();
    }
  }, 240_000);

  it("every shipped definition is listed, passes the schema, names its sources, and none is the fixture's", () => {
    const dir = resolve(import.meta.dirname, "..", "..", "src", "data", "shields");
    expect(
      readdirSync(dir)
        .filter((f) => f.endsWith(".json"))
        .sort(),
    ).toEqual(Object.keys(SHIPPED_SHIELD_FILES).sort());
    for (const raw of Object.values(SHIPPED_SHIELD_FILES)) expect(parseShield(raw).ok).toBe(true);
    expect(shippedShields().length).toBe(Object.keys(SHIPPED_SHIELD_FILES).length);
    expect(shippedShields().some((d) => d.advisory.startsWith("HIMAYA-FIXTURE"))).toBe(false);
    for (const d of shippedShields())
      expect(
        d.sources.some((s) =>
          /^https:\/\/github\.com\/[^/]+\/[^/]+\/security\/advisories\//.test(s),
        ),
      ).toBe(true);
  });

  it("refuses a shield for a package version the advisory doesn't affect", async () => {
    const fx = tempFixture("shield-store");
    try {
      bump(fx.dir, "1.0.1");
      await expect(planShield(fx.dir, ID, DEFS)).rejects.toBeInstanceOf(ShieldRefused);
    } finally {
      fx.cleanup();
    }
  }, 240_000);
});

describe("the definition schema: data, never code", () => {
  const good = JSON.parse(JSON.stringify(FIXTURE_DEF)) as Record<string, unknown>;
  const errorsOf = (patch: Record<string, unknown>) => {
    const p = parseShield({ ...good, ...patch });
    return p.ok ? [] : p.errors;
  };
  it("accepts the fixture definition and rejects everything that isn't plain data", () => {
    expect(errorsOf({})).toEqual([]);
    expect(errorsOf({ handler: "() => true" })).toEqual(['definition: unknown field "handler"']);
    expect(errorsOf({ match: { header: { name: "x-a", regex: ".*" } } })).toContain(
      'match.header: unknown field "regex"',
    );
    expect(errorsOf({ match: { path: "/api/**" } })[0]).toMatch(
      /a path alone would block real users/,
    );
    expect(errorsOf({ match: { header: { name: "x a" } } })).toContain(
      "match.header.name must be a header or parameter name",
    );
    expect(errorsOf({ fixed: "0.9.0" })).toContain("fixed must be outside the affected range");
    expect(errorsOf({ remove_when: "whenever" })).toContain(
      'remove_when must be "installed version >= 1.0.1"',
    );
    expect(errorsOf({ response: { status: 200 } })).toContain(
      "response.status must be 400, 403, 404 or 413",
    );
    expect(errorsOf({ advisory: "anything" })).toContain("advisory must be a GHSA or CVE id");
    expect(errorsOf({ summary: `Looks fine${String.fromCodePoint(0xe0041)}` })).toContain(
      "summary must be one line of plain text up to 400 characters",
    );
    expect(errorsOf({ layer: { type: "host", steps: [] } })).toContain(
      "layer.steps must be 1 to 8 lines of plain text",
    );
    expect(errorsOf({ layer: { type: "route", route: "/api/*" } })).toContain(
      "layer.route must be one route path like /api/files",
    );
  });
});

describe("reading Next.js middleware matchers (found while building the suite)", () => {
  it("keeps regular-expression groups and reads :name parameters with *, + and ?", () => {
    const t = (p: string, u: string) => matcherRegex(p)?.test(u);
    expect(t("/((?!_next/static|_next/image|favicon.ico).*)", "/")).toBe(true);
    expect(t("/((?!_next/static|_next/image|favicon.ico).*)", "/api/render")).toBe(true);
    expect(t("/((?!_next/static|_next/image|favicon.ico).*)", "/_next/static/x.js")).toBe(false);
    expect(t("/api/:path*", "/api")).toBe(true);
    expect(t("/api/:path*", "/api/a/b")).toBe(true);
    expect(t("/api/:path*", "/")).toBe(false);
    expect(t("/admin/:path+", "/admin")).toBe(false);
    expect(t("/admin/:path+", "/admin/x")).toBe(true);
    expect(t("/orders/:id", "/orders/7")).toBe(true);
    expect(t("/orders/:id", "/orders/7/x")).toBe(false);
  });
});

describe("cases from the M7d independent review", () => {
  it("a guard that doesn't return the block, or calls the wrong scope, fails the suite; verify of an inactive shield is refused", async () => {
    const fx = tempFixture("shield-store");
    try {
      const routeDef: ShieldDefinition = {
        ...FIXTURE_DEF,
        advisory: "HIMAYA-FIXTURE-SHIELD-2",
        layer: { type: "route", route: "/api/render" },
      };
      const defs = [...DEFS, routeDef];
      commitShield(fx.dir, await planShield(fx.dir, "HIMAYA-FIXTURE-SHIELD-2", defs));
      const file = join(fx.dir, "app/api/render/route.ts");
      const good = readFileSync(file, "utf8");
      writeFileSync(
        file,
        good.replace("  if (himayaShield) return himayaShield; // himaya-shield\n", ""),
      );
      expect((await testShields(fx.dir, defs)).filter((c) => !c.passed).map((c) => c.name)).toEqual(
        ["HIMAYA-FIXTURE-SHIELD-2 runs first in app/api/render/route.ts, before any other logic"],
      );
      writeFileSync(
        file,
        good.replace('shieldResponse(req, "/api/render")', 'shieldResponse(req, "/elsewhere")'),
      );
      expect((await testShields(fx.dir, defs)).some((c) => !c.passed)).toBe(true);
      writeFileSync(file, good);
      await expect(testShields(fx.dir, defs, { only: "GHSA-2222-3333-4444" })).rejects.toThrow(
        /no active shield/,
      );
    } finally {
      fx.cleanup();
    }
  }, 240_000);

  it("refuses a middleware shield on a Next.js whose middleware can be skipped; a route shield still works there", async () => {
    const fx = tempFixture("shield-store");
    try {
      for (const f of ["package.json", "package-lock.json"]) {
        const p = join(fx.dir, f);
        writeFileSync(p, readFileSync(p, "utf8").replaceAll('"14.2.25"', '"14.2.3"'));
      }
      git(fx.dir, "commit", "-qam", "older next");
      await expect(planShield(fx.dir, ID, DEFS)).rejects.toThrow(/lets a request skip middleware/);
      const routeDef: ShieldDefinition = {
        ...FIXTURE_DEF,
        advisory: "HIMAYA-FIXTURE-SHIELD-2",
        layer: { type: "route", route: "/api/render" },
      };
      await expect(
        planShield(fx.dir, "HIMAYA-FIXTURE-SHIELD-2", [...DEFS, routeDef]),
      ).resolves.toBeDefined();
    } finally {
      fx.cleanup();
    }
  }, 240_000);

  it("never deletes a middleware edited after the shield was added; a handler with no request gets one and loses it on removal", async () => {
    const fx = tempFixture("shield-store");
    try {
      const preview = 'export async function GET() {\n  return new Response("ok");\n}\n';
      execFileSync("mkdir", ["-p", join(fx.dir, "app/api/preview")]);
      writeFileSync(join(fx.dir, "app/api/preview/route.ts"), preview);
      git(fx.dir, "add", "-A");
      git(fx.dir, "commit", "-qm", "preview");
      commitShield(fx.dir, await planShield(fx.dir, ID, DEFS));
      const mw = join(fx.dir, "middleware.ts");
      writeFileSync(
        mw,
        readFileSync(mw, "utf8").replace(
          "return NextResponse.next();",
          "// login check\n  return NextResponse.next();",
        ),
      );
      git(fx.dir, "commit", "-qam", "owner edit");
      expect(() => commitRemoval(fx.dir, ID, DEFS)).toThrow(/changed since Himaya wrote it/);
      expect(existsSync(mw)).toBe(true);
      git(fx.dir, "checkout", "-q", "main");
      const routeDef: ShieldDefinition = {
        ...FIXTURE_DEF,
        advisory: "HIMAYA-FIXTURE-SHIELD-2",
        layer: { type: "route", route: "/api/preview" },
      };
      const defs = [...DEFS, routeDef];
      commitShield(fx.dir, await planShield(fx.dir, "HIMAYA-FIXTURE-SHIELD-2", defs));
      const wired = readFileSync(join(fx.dir, "app/api/preview/route.ts"), "utf8");
      expect(wired).toMatch(
        /export async function GET\(\/\* himaya-shield \*\/ himayaRequest: Request\) \{\n {2}const himayaShield = shieldResponse\(himayaRequest, "\/api\/preview"\);/,
      );
      expect((await testShields(fx.dir, defs)).filter((c) => !c.passed)).toEqual([]);
      commitRemoval(fx.dir, "HIMAYA-FIXTURE-SHIELD-2", defs);
      expect(readFileSync(join(fx.dir, "app/api/preview/route.ts"), "utf8")).toBe(preview);
    } finally {
      fx.cleanup();
    }
  }, 240_000);

  it("a matcher with conditions or one Himaya can't read never counts as covering the shield's paths", async () => {
    const fx = tempFixture("shield-store");
    try {
      const own = (config: string) =>
        `import { NextResponse, type NextRequest } from "next/server";\n\nexport function middleware(req: NextRequest) {\n  return NextResponse.next();\n}\n\n${config}\n`;
      writeFileSync(
        join(fx.dir, "middleware.ts"),
        own(
          'export const config = { matcher: [{ source: "/((?!_next).*)", missing: [{ type: "header", key: "x-himaya-fixture-trigger" }] }] };',
        ),
      );
      git(fx.dir, "add", "-A");
      git(fx.dir, "commit", "-qm", "conditional matcher");
      commitShield(fx.dir, await planShield(fx.dir, ID, DEFS));
      const failed = (await testShields(fx.dir, DEFS)).filter((c) => !c.passed);
      expect(failed.map((c) => c.name)).toEqual([
        "the middleware runs for every path HIMAYA-FIXTURE-SHIELD-1 guards",
      ]);
      expect(failed[0]?.detail).toMatch(/has\/missing conditions/);
    } finally {
      fx.cleanup();
    }
  }, 240_000);

  it("query parameter names keep their case; a body-size rule isn't accepted (it couldn't hold)", () => {
    const p = parseShield({
      ...JSON.parse(JSON.stringify(FIXTURE_DEF)),
      match: { query: { name: "fileName" } },
    });
    expect(p.ok && p.def.match.query?.name).toBe("fileName");
    const q = parseShield({
      ...JSON.parse(JSON.stringify(FIXTURE_DEF)),
      match: { header: { name: "X-A" }, maxBodyBytes: 10 },
    });
    expect(q.ok ? [] : q.errors).toContain('match: unknown field "maxBodyBytes"');
  });
});

describe("M12 independent review: a changed shield isn't counted", () => {
  it("after its matcher is edited by hand, DEPS-02 says so instead of 'active'", async () => {
    const fx = tempFixture("shield-store");
    try {
      commitShield(fx.dir, await planShield(fx.dir, ID, DEFS));
      const path = join(fx.dir, "himaya/shields.ts");
      writeFileSync(path, `${readFileSync(path, "utf8")}\n// loosened\n`);
      const r = await scan(fx.dir, { online: false, checks: ["DEPS-02"], shields: [FIXTURE_DEF] });
      expect(r.findings[0]?.explanation).toMatch(/files were changed after Himaya wrote them/);
      expect(r.findings[0]?.explanation).not.toMatch(/has been active since/);
    } finally {
      fx.cleanup();
    }
  }, 120_000);
});
