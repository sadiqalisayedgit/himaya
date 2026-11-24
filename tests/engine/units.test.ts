import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseJsonc, parseYaml, stripJsonc } from "../../src/engine/configs.js";
import { splitSql } from "../../src/engine/sql-split.js";
import { parseProfile } from "../../src/engine/profile.js";
import { createTextReader, walkProject } from "../../src/engine/files.js";
import { buildCodeModel } from "../../src/engine/project.js";

describe("config parsing", () => {
  it("reads JSONC with comments and trailing commas, leaving strings alone", () => {
    const text = `{ // a comment\n "url": "https://x.example.invalid//path", /* block */ "a": [1, 2,], }`;
    expect(stripJsonc(text)).not.toContain("comment");
    const parsed = parseJsonc(text);
    expect(parsed.ok && parsed.value).toEqual({
      url: "https://x.example.invalid//path",
      a: [1, 2],
    });
  });

  it("refuses YAML custom tags and alias bombs", () => {
    expect(parseYaml("a: !!js/function 'function(){}'").ok).toBe(false);
    const bomb = [
      "a: &a [x,x,x,x,x,x,x,x,x,x]",
      ...Array.from(
        { length: 12 },
        (_, i) =>
          `${"b" + i}: &${"b" + i} [${Array(10)
            .fill(i === 0 ? "*a" : `*b${i - 1}`)
            .join(",")}]`,
      ),
    ].join("\n");
    expect(parseYaml(bomb).ok).toBe(false);
  });
});

describe("SQL splitting", () => {
  it("splits on semicolons outside quotes, dollar quotes and comments, with line numbers", () => {
    const sql = `-- header; not a statement\ncreate table a (x text default ';');\n\ncreate function f() returns int language sql as $$ select 1; $$;\n/* c; */ select 'it''s';`;
    const st = splitSql(sql);
    expect(st.map((s) => s.line)).toEqual([2, 4, 5]);
    expect(st[1]?.text).toContain("select 1;");
  });
});

describe("profile", () => {
  it("requires a reason for every ignore", () => {
    const p = parseProfile(
      "# App\n\n```yaml\nrepo: public\nignore:\n  - check: HARD-04\n  - check: HARD-01\n    reason: fine\n```\n",
    );
    expect(p.repo).toBe("public");
    expect(p.ignore).toEqual([{ check: "HARD-01", reason: "fine" }]);
    expect(p.errors).toEqual(["The ignore entry for HARD-04 needs a reason."]);
  });

  it("reads role membership and notes unknown keys", () => {
    const p = parseProfile(
      "```yaml\nrole_membership:\n  doctor: { table: doctors, user_column: user_id }\n  analyst: { app_metadata: { role: analyst } }\nmystery: 1\n```",
    );
    expect(p.roleMembership).toEqual({
      doctor: { table: "doctors", userColumn: "user_id" },
      analyst: { appMetadata: { role: "analyst" } },
    });
    expect(p.notes).toEqual(['Unknown key "mystery" in himaya.md was ignored.']);
  });
});

describe("code model", () => {
  it("follows @/ imports to find code that reaches the browser, and records env reads", () => {
    const root = resolve(import.meta.dirname, "..", "..", "fixtures", "vulnerable-store");
    const { files } = walkProject(root);
    const model = buildCodeModel(files, createTextReader(), (f) => !f.path.startsWith("_planted/"));
    expect(model.clientReachable.has("app/account/OrderHistory.tsx")).toBe(true);
    expect(model.clientReachable.has("lib/supabase/admin.ts")).toBe(true);
    expect(model.clientReachable.has("lib/supabase/server.ts")).toBe(false);
    // The admin page imports a "use server" module: that stays on the server.
    expect(model.clientReachable.has("app/admin/actions.ts")).toBe(false);
    expect(
      model.envReads.some(
        (e) => e.name === "NEXT_PUBLIC_RAZORPAY_KEY_SECRET" && e.file === "lib/pay-client.ts",
      ),
    ).toBe(true);
  });
});
