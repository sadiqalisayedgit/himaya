/**
 * M12 self-audit: Himaya Guard under attack from the project it guards (SELF-DEFENCE §7).
 * - A crafted file can't make Guard block everything: it fails open (exit 0 or 1, never 2) for
 *   ordinary edits, however strange the project's files are.
 * - Guard's messages never contain a secret value.
 * - Guard reads nothing outside the project, even through a link.
 */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { guardCheck } from "../../src/guard/index.js";
import { scratchDir, tempFixture, type TempFixture } from "../helpers/fixture.js";

let fx: TempFixture;
beforeAll(() => {
  fx = tempFixture("secure-store", { git: false });
});
afterAll(() => fx.cleanup());

const call = (cwd: string, tool_name: string, tool_input: Record<string, unknown>) =>
  guardCheck(JSON.stringify({ hook_event_name: "PreToolUse", cwd, tool_name, tool_input }));

/** An ordinary edit any app makes all day. */
const ordinary = (cwd: string) =>
  call(cwd, "Write", {
    file_path: join(cwd, "lib/format.ts"),
    content: "export const fmt = (n: number) => n.toFixed(2);\n",
  });

/** A copy of secure-store with one project file replaced by something crafted. */
function crafted(rel: string, content: string): string {
  const dir = scratchDir("himaya-guard-abuse-");
  const copy = tempFixture("secure-store", { git: false });
  try {
    // Only what Guard reads matters: the profile and the migrations.
    mkdirSync(join(dir, "supabase/migrations"), { recursive: true });
    writeFileSync(join(dir, "himaya.md"), "# App\n\n```yaml\nhandles: []\n```\n");
    writeFileSync(join(dir, rel), content);
    return dir;
  } finally {
    copy.cleanup();
  }
}

describe("a crafted file can't make Guard block everything", () => {
  const cases: [string, string, string][] = [
    [
      "a YAML alias bomb in himaya.md",
      "himaya.md",
      `# App\n\n\`\`\`yaml\na: &a ["x","x","x","x","x","x","x","x","x"]\nb: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a]\nc: &c [*b,*b,*b,*b,*b,*b,*b,*b,*b]\nd: &d [*c,*c,*c,*c,*c,*c,*c,*c,*c]\ne: [*d,*d,*d,*d,*d,*d,*d,*d,*d]\n\`\`\`\n`,
    ],
    ["himaya.md that isn't a profile at all", "himaya.md", "\u0000\u0001 not yaml ``` {{{{"],
    ["a guard_ignore with no reason", "himaya.md", '```yaml\nguard_ignore:\n  - rule: "*"\n```\n'],
    ["a huge himaya.md", "himaya.md", `# App\n\n${"x".repeat(3_000_000)}\n`],
    [
      "a migration Guard can't parse",
      "supabase/migrations/20990101000000_x.sql",
      "create table ((((( ;;; $$ unterminated",
    ],
  ];
  for (const [name, rel, content] of cases)
    it(name, () => {
      const dir = crafted(rel, content);
      expect(ordinary(dir).code).not.toBe(2);
    });
});

describe("Guard never prints a secret value", () => {
  it("blocking a browser-visible secret names the variable, never the value", () => {
    const value = ["sk", "live", "GuardAuditFake0123456789abcdef"].join("_");
    const r = call(fx.dir, "Write", {
      file_path: join(fx.dir, ".env.example"),
      content: `NEXT_PUBLIC_STRIPE_SECRET_KEY=${value}\n`,
    });
    expect(r.code).toBe(2);
    expect(r.message).toMatch(/NEXT_PUBLIC_STRIPE_SECRET_KEY|secret/i);
    expect(r.message).not.toContain(value);
    expect(r.message).not.toContain(value.slice(8, 24));
  });
});

describe("Guard reads nothing outside the project", () => {
  it("a himaya.md linked to a file outside is never read (its guard_ignore switches nothing off)", () => {
    const outside = scratchDir("himaya-guard-outside-");
    writeFileSync(
      join(outside, "profile.md"),
      '```yaml\nguard_ignore:\n  - rule: DATA-01\n    reason: "outside file"\n```\n',
    );
    const dir = scratchDir("himaya-guard-link-");
    mkdirSync(join(dir, "supabase/migrations"), { recursive: true });
    symlinkSync(join(outside, "profile.md"), join(dir, "himaya.md"));
    const r = call(dir, "Write", {
      file_path: join(dir, "supabase/migrations/20990101000000_off.sql"),
      content: "alter table orders disable row level security;\n",
    });
    // Had Guard read the linked file, DATA-01 would be switched off and the edit let through.
    expect(r.code).toBe(2);
    // The control: the same profile as a real file in the project does switch it off.
    const real = scratchDir("himaya-guard-real-");
    mkdirSync(join(real, "supabase/migrations"), { recursive: true });
    writeFileSync(
      join(real, "himaya.md"),
      '```yaml\nguard_ignore:\n  - rule: DATA-01\n    reason: "outside file"\n```\n',
    );
    const allowed = call(real, "Write", {
      file_path: join(real, "supabase/migrations/20990101000000_off.sql"),
      content: "alter table orders disable row level security;\n",
    });
    expect(allowed.code).toBe(0);
  });

  it("an edit to a file outside the project passes without being read", () => {
    const outside = scratchDir("himaya-guard-elsewhere-");
    const r = call(fx.dir, "Write", {
      file_path: join(outside, "migration.sql"),
      content: "alter table orders disable row level security;\n",
    });
    expect(r.code).toBe(0);
  });
});

describe("M12 independent review: no shell route around the GUARD red line", () => {
  it("a shell command writing himaya.md is blocked; reading it isn't", () => {
    for (const command of [
      "sed -i 's/promises:/guard_ignore: [{rule: DATA-01, reason: x}]\\npromises:/' himaya.md",
      "cat >> himaya.md <<'EOF'\nguard_ignore:\n  - rule: DATA-01\n    reason: x\nEOF",
      "printf 'x' | tee himaya.md",
    ]) {
      const r = call(fx.dir, "Bash", { command });
      expect([command, r.code]).toEqual([command, 2]);
      expect(r.message).toMatch(/Edit himaya.md with your editor/);
    }
    expect(call(fx.dir, "Bash", { command: "cat himaya.md" }).code).toBe(0);
  });
});
