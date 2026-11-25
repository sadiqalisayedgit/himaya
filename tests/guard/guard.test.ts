/**
 * M4b: Himaya Guard replays recorded PreToolUse inputs against a temp copy of secure-store.
 * Nothing in these inputs is ever run: Guard only reads them (CLAUDE.md product rule 9).
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { guardCheck, guardMain } from "../../src/guard/index.js";
import { installedPackages } from "../../src/guard/bash.js";
import { lookalikeOf } from "../../src/engine/package-names.js";
import { addGuardEntry, GUARD_COMMAND, GUARD_MATCHER, STOP_COMMAND } from "../../src/cli/init.js";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";

type Recorded = {
  note: string;
  expect?: string;
  tool_name: string;
  tool_input: Record<string, unknown>;
};
const load = (name: string): Recorded[] =>
  JSON.parse(readFileSync(join(import.meta.dirname, name), "utf8")) as Recorded[];

let fx: TempFixture;
beforeAll(() => {
  fx = tempFixture("secure-store", { git: false });
});
afterAll(() => fx.cleanup());

/** The recorded call as Claude Code would send it, pointed at the temp copy. */
function payload(r: Recorded): string {
  return JSON.stringify({
    session_id: "test",
    hook_event_name: "PreToolUse",
    cwd: fx.dir,
    tool_name: r.tool_name,
    tool_input: JSON.parse(JSON.stringify(r.tool_input).replaceAll("${ROOT}", fx.dir)) as unknown,
  });
}

describe("M4b done-when: recorded PreToolUse inputs", () => {
  it("blocks each red line with one plain sentence", () => {
    const blocked = load("red-lines.json");
    expect(blocked.length).toBeGreaterThanOrEqual(10);
    for (const r of blocked) {
      const out = guardCheck(payload(r));
      expect(out.code, r.note).toBe(2);
      expect(out.rule, r.note).toBe(r.expect);
      expect(out.message, r.note).toMatch(/^Himaya Guard blocked this: [^\n]+\.$/);
    }
  });

  it("uses the roadmap's exact cases", () => {
    const byNote = (n: string) => {
      const r = load("red-lines.json").find((x) => x.note === n);
      if (!r) throw new Error(n);
      return guardCheck(payload(r));
    };
    expect(byNote("migration disables row security").message).toBe(
      "Himaya Guard blocked this: it would switch off row security on `orders`, so anyone could read and change every row. Keep row security on and add a rule that limits rows to their owner instead.",
    );
    expect(byNote("service-role key with a public prefix").message).toMatch(
      /`NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY` in the browser/,
    );
    expect(byNote("edit to a proof file").message).toMatch(/tests\/himaya\/DATA-01\.test\.ts/);
    expect(byNote("install the fixture sentinel").message).toMatch(
      /`himaya-fixture-known-bad` is on Himaya's list of known harmful packages/,
    );
  });

  it("lets at least 30 ordinary secure-store edits through silently, and each edit applies", () => {
    const ordinary = load("ordinary-secure-store.json");
    expect(ordinary.length).toBeGreaterThanOrEqual(30);
    for (const r of ordinary) {
      if (r.tool_name === "Edit") {
        const file = String(r.tool_input.file_path).replace("${ROOT}", fx.dir);
        expect(readFileSync(file, "utf8").includes(String(r.tool_input.old_string)), r.note).toBe(
          true,
        );
      }
      expect(guardCheck(payload(r)), r.note).toEqual({ code: 0, message: "" });
    }
  });

  it("median time per call is well under 300 ms", () => {
    const all = [...load("ordinary-secure-store.json"), ...load("red-lines.json")];
    const times = all.map((r) => {
      const t = performance.now();
      guardCheck(payload(r));
      return performance.now() - t;
    });
    times.sort((a, b) => a - b);
    expect(times[Math.floor(times.length / 2)]).toBeLessThan(300);
  });
});

describe("Guard fails open", () => {
  it("malformed input exits 1, never 2", () => {
    for (const raw of [
      "",
      "not json",
      "[]",
      "{}",
      JSON.stringify({ tool_name: "Edit" }),
      JSON.stringify({ tool_name: "Edit", tool_input: { file_path: 3 } }),
      JSON.stringify({ tool_name: "MultiEdit", tool_input: { file_path: "a.ts", edits: [1] } }),
      JSON.stringify({ tool_name: "Bash", tool_input: {} }),
    ]) {
      const out = guardCheck(raw);
      expect(out.code, raw).toBe(1);
      expect(out.message).toMatch(/^Himaya Guard had a problem and let this through/);
    }
  });

  it("other tools and files outside the project pass", () => {
    const call = (tool_name: string, tool_input: unknown) =>
      guardCheck(JSON.stringify({ cwd: fx.dir, tool_name, tool_input }));
    expect(call("Read", { file_path: "x" }).code).toBe(0);
    expect(
      call("Write", {
        file_path: "/tmp/elsewhere.sql",
        content: "alter table orders disable row level security;",
      }).code,
    ).toBe(0);
  });

  it("only blocks what an edit adds: an old problem doesn't block unrelated work", () => {
    const path = join(fx.dir, "supabase/migrations/20260101000000_old.sql");
    writeFileSync(path, "alter table public.orders disable row level security;\n");
    const out = guardCheck(
      JSON.stringify({
        cwd: fx.dir,
        tool_name: "Edit",
        tool_input: {
          file_path: path,
          old_string: "alter table",
          new_string: "-- old\nalter table",
        },
      }),
    );
    expect(out.code).toBe(0);
  });
});

describe("guard_ignore", () => {
  it("switches off a red line only with a reason, and never the proof-file line", () => {
    const md = join(fx.dir, "himaya.md");
    const original = readFileSync(md, "utf8");
    try {
      writeFileSync(
        md,
        original.replace(
          "promises:",
          'guard_ignore:\n  - rule: DATA-01\n    reason: "Local seed scripts toggle it on purpose."\n  - rule: PROOF\n    reason: "trying"\npromises:',
        ),
      );
      const red = load("red-lines.json");
      const rls = red.find((r) => r.expect === "DATA-01" && r.tool_name === "Write");
      const proof = red.find((r) => r.expect === "PROOF" && r.tool_name === "Write");
      if (!rls || !proof) throw new Error("missing recorded inputs");
      expect(guardCheck(payload(rls)).code).toBe(0);
      expect(guardCheck(payload(proof)).code).toBe(2);
    } finally {
      writeFileSync(md, original);
    }
  });
});

describe("package names", () => {
  it("reads install commands", () => {
    expect(installedPackages("npm i -D vitest@3.2.4 zod && npx @scope/tool@1 run")).toEqual([
      "vitest",
      "zod",
      "@scope/tool",
    ]);
    expect(installedPackages("npm test; git status; npx --yes -p crossenv thing")).toEqual([
      "crossenv",
    ]);
    expect(installedPackages("npm install ./local-pkg https://example.invalid/x.tgz")).toEqual([]);
  });

  it("flags close lookalikes but not well-known neighbours", () => {
    expect(lookalikeOf("crossenv")).toBe("cross-env");
    expect(lookalikeOf("lodahs")).toBe("lodash");
    expect(lookalikeOf("@supabase-js/client")).toBe("@supabase/supabase-js");
    for (const fine of [
      "react-dnd",
      "preact",
      "pino-pretty",
      "date-fns-tz",
      "next-auth",
      "uuidv4",
      "ws",
      "zod",
    ])
      expect(lookalikeOf(fine), fine).toBeNull();
  });
});

describe("init --guard", () => {
  it("adds exactly one PreToolUse entry and one Stop entry, once", () => {
    const settings: Record<string, unknown> = { permissions: { allow: ["Bash(npm test)"] } };
    expect(addGuardEntry(settings)).toBe(true);
    expect(addGuardEntry(settings)).toBe(false);
    expect(settings).toEqual({
      permissions: { allow: ["Bash(npm test)"] },
      hooks: {
        PreToolUse: [
          { matcher: GUARD_MATCHER, hooks: [{ type: "command", command: GUARD_COMMAND }] },
        ],
        Stop: [{ hooks: [{ type: "command", command: STOP_COMMAND }] }],
      },
    });
    expect(GUARD_COMMAND).toBe("npx --no-install himaya guard");
    expect(GUARD_MATCHER).toBe("Edit|Write|MultiEdit|Bash");
    expect(STOP_COMMAND).toBe("npx --no-install himaya guard --stop");
  });
});

describe("guard_ignore in reports", () => {
  it("is listed in the scan report with its reason, like any ignore", async () => {
    const { scan } = await import("../../src/engine/scan.js");
    const { toTerminal } = await import("../../src/report/terminal.js");
    const md = join(fx.dir, "himaya.md");
    const original = readFileSync(md, "utf8");
    try {
      writeFileSync(
        md,
        original.replace(
          "promises:",
          'guard_ignore:\n  - rule: DATA-01\n    reason: "Local seed scripts toggle it on purpose."\npromises:',
        ),
      );
      const r = await scan(fx.dir, { online: false, checks: ["SEC-02"] });
      expect(r.guardIgnored).toEqual([
        { rule: "DATA-01", reason: "Local seed scripts toggle it on purpose." },
      ]);
      expect(toTerminal(r)).toContain(
        "GUARD RED LINES SWITCHED OFF (1) DATA-01: Local seed scripts toggle it on purpose.",
      );
    } finally {
      writeFileSync(md, original);
    }
  }, 60_000);

  it("an entry without a reason is a profile problem and switches nothing off", () => {
    const md = join(fx.dir, "himaya.md");
    const original = readFileSync(md, "utf8");
    try {
      writeFileSync(
        md,
        original.replace("promises:", "guard_ignore:\n  - rule: DATA-01\npromises:"),
      );
      const rls = load("red-lines.json").find(
        (r) => r.expect === "DATA-01" && r.tool_name === "Write",
      );
      if (!rls) throw new Error("missing");
      expect(guardCheck(payload(rls)).code).toBe(2);
    } finally {
      writeFileSync(md, original);
    }
  });
});

describe("guardMain fails open at the process boundary", () => {
  const io = (input: AsyncIterable<unknown>, check = guardCheck) => {
    const err: string[] = [];
    return { io: { input, err: (t: string) => void err.push(t), limitMs: 200, check }, err };
  };
  const chunks = (...parts: string[]): AsyncIterable<unknown> => ({
    [Symbol.asyncIterator]: () => {
      let i = 0;
      return {
        next: () =>
          Promise.resolve(
            i < parts.length
              ? { done: false, value: Buffer.from(parts[i++] ?? "") }
              : { done: true, value: undefined },
          ),
      };
    },
  });

  it("a stdin that never ends exits 1 after the time limit", async () => {
    const never: AsyncIterable<unknown> = {
      [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => undefined) }),
    };
    const { io: o, err } = io(never);
    expect(await guardMain(o)).toBe(1);
    expect(err.join("")).toMatch(/took too long/);
  });

  it("a crash inside the check exits 1, never 2", async () => {
    const { io: o, err } = io(chunks("{}"), () => {
      throw new Error("boom");
    });
    expect(await guardMain(o)).toBe(1);
    expect(err.join("")).toMatch(/let this through/);
  });

  it("a block reaches stderr with exit 2; a pass is silent", async () => {
    const red = load("red-lines.json")[0];
    if (!red) throw new Error("missing");
    const blocked = io(chunks(payload(red)));
    expect(await guardMain(blocked.io)).toBe(2);
    expect(blocked.err.join("")).toMatch(/^Himaya Guard blocked this/);
    const ok = io(
      chunks(JSON.stringify({ cwd: fx.dir, tool_name: "Bash", tool_input: { command: "ls" } })),
    );
    expect(await guardMain(ok.io)).toBe(0);
    expect(ok.err).toEqual([]);
  });
});

describe("init --guard on disk", () => {
  async function run(dir: string, ...flags: string[]) {
    const { initGuard } = await import("../../src/cli/init.js");
    const { parseArgs } = await import("../../src/cli/args.js");
    const out: string[] = [];
    const w1 = process.stdout.write.bind(process.stdout);
    const w2 = process.stderr.write.bind(process.stderr);
    process.stdout.write = (s: string) => out.push(s) > 0;
    process.stderr.write = (s: string) => out.push(s) > 0;
    try {
      return { code: await initGuard(parseArgs(["--guard", dir, ...flags])), out: out.join("") };
    } finally {
      process.stdout.write = w1;
      process.stderr.write = w2;
    }
  }
  const dir = () => mkdtempSync(join(tmpdir(), "himaya-init-"));

  it("without a terminal and without --yes, it changes nothing", async () => {
    const d = dir();
    const r = await run(d);
    expect(r.code).toBe(1);
    expect(existsSync(join(d, ".claude/settings.json"))).toBe(false);
  });

  it("with --yes, writes the entry once and asks for an exact pin", async () => {
    const d = dir();
    writeFileSync(
      join(d, "package.json"),
      JSON.stringify({ devDependencies: { himaya: "^0.1.0" } }),
    );
    const r = await run(d, "--yes");
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Pin himaya to an exact version/);
    const again = await run(d, "--yes");
    expect(again.out).toMatch(/already on/);
    const settings = JSON.parse(readFileSync(join(d, ".claude/settings.json"), "utf8")) as {
      hooks: { PreToolUse: unknown[] };
    };
    expect(settings.hooks.PreToolUse).toHaveLength(1);
  });

  it("refuses links, unreadable files and files with comments", async () => {
    const linked = dir();
    mkdirSync(join(linked, ".claude"));
    writeFileSync(join(linked, "elsewhere.json"), "{}");
    symlinkSync(join(linked, "elsewhere.json"), join(linked, ".claude/settings.json"));
    expect((await run(linked, "--yes")).code).toBe(1);
    expect(readFileSync(join(linked, "elsewhere.json"), "utf8")).toBe("{}");

    const broken = dir();
    mkdirSync(join(broken, ".claude"));
    writeFileSync(join(broken, ".claude/settings.json"), "{ not json");
    expect((await run(broken, "--yes")).code).toBe(1);

    const commented = dir();
    mkdirSync(join(commented, ".claude"));
    const text = '{\n  // my note\n  "permissions": {}\n}\n';
    writeFileSync(join(commented, ".claude/settings.json"), text);
    const r = await run(commented, "--yes");
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/by hand/);
    expect(readFileSync(join(commented, ".claude/settings.json"), "utf8")).toBe(text);
  });
});
