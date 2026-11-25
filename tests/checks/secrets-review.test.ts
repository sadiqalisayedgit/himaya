import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scan } from "../../src/engine/scan.js";
import { git } from "../../src/engine/git.js";
import { toJson } from "../../src/report/json.js";
import { toTerminal } from "../../src/report/terminal.js";

const S = ["SEC-01", "SEC-02", "SEC-03"];
const j = (...p: string[]) => p.join("");
// Fake keys, assembled at runtime so this repository holds none whole.
const OPENAI = j("sk-proj-", "HimayaReviewFake0000000000000000");
const RESEND = j("re_", "HimayaReviewFake00000000");

function project(files: Record<string, string>, opts: { git?: boolean } = {}): string {
  const d = mkdtempSync(join(tmpdir(), "himaya-sec-"));
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(dirname(join(d, p)), { recursive: true });
    writeFileSync(join(d, p), t);
  }
  if (opts.git ?? true) {
    const g = (...a: string[]) =>
      execFileSync(
        "git",
        [
          "-c",
          "user.name=T",
          "-c",
          "user.email=t@example.invalid",
          "-c",
          "commit.gpgsign=false",
          ...a,
        ],
        { cwd: d, stdio: "ignore" },
      );
    g("init", "-q");
    g("add", "-A");
    g("commit", "-q", "-m", "x");
  }
  return d;
}
const NEXT = {
  "package.json": JSON.stringify({
    dependencies: { next: "14.2.25", "@supabase/supabase-js": "2.45.0" },
  }),
};

async function findings(files: Record<string, string>, opts: { git?: boolean } = {}) {
  const d = project({ ...NEXT, ...files }, opts);
  try {
    const r = await scan(d, { online: false, checks: S });
    return { r, list: r.findings.map((f) => `${f.checkId} ${f.location.file}`) };
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}

describe("M3 review: false alarms that must not happen", () => {
  it("Pages Router getServerSideProps is server code", async () => {
    const { list } = await findings({
      "lib/admin.ts": `import { createClient } from "@supabase/supabase-js";\nexport const admin = createClient("u", process.env.SUPABASE_SERVICE_ROLE_KEY!);\n`,
      "pages/orders.tsx": `import { admin } from "../lib/admin";\nexport default function P() { return null; }\nexport async function getServerSideProps() {\n  const k = process.env.STRIPE_SECRET_KEY;\n  const { data } = await admin.from("orders").select();\n  return { props: { n: data?.length ?? 0, k: !!k } };\n}\n`,
    });
    expect(list).toEqual([]);
  });

  it("publishable-by-design names and settings about secrets", async () => {
    const { list } = await findings({
      "app/Map.tsx": `"use client";\nexport const a = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN;\nexport const b = process.env.NEXT_PUBLIC_PASSWORD_MIN_LENGTH;\nexport const c = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;\n`,
      "lib/firebase.ts": `export const firebaseConfig = { apiKey: "${j("AIza", "SyHimayaReviewFake0000000000000000000")}", authDomain: "x.firebaseapp.com" };\n`,
    });
    expect(list).toEqual([]);
  });

  it("placeholders, test keys in test folders, and MCP settings that aren't credentials", async () => {
    const { list } = await findings({
      ".env.example": "OPENAI_API_KEY=your-key-here\nSTRIPE_SECRET_KEY=changeme\n",
      "__tests__/pay.test.ts": `const k = "${j("sk_test_", "HimayaReviewFake000000")}";\n`,
      ".mcp.json": JSON.stringify({
        mcpServers: {
          x: {
            command: "npx",
            args: ["-y", "pkg@1.0.0"],
            env: { AUTH_MODE: "oauth2", LOG_LEVEL: "debug" },
          },
        },
      }),
    });
    expect(list).toEqual([]);
  });

  it("server-only modules and *.server.ts files aren't browser code", async () => {
    const { list } = await findings({
      "lib/admin.ts": `import "server-only";\nimport { createClient } from "@supabase/supabase-js";\nexport const admin = createClient("u", process.env.SUPABASE_SERVICE_ROLE_KEY!);\n`,
      "app/api/x/route.ts": `import { admin } from "@/lib/admin";\nexport async function GET() { return Response.json(await admin.from("t").select()); }\n`,
      "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["./*"] } } }),
    });
    expect(list).toEqual([]);
  });
});

describe("M3 review: things that must be found", () => {
  it("SEC-03 with the key in a variable, and with the key passed in headers", async () => {
    const { list } = await findings({
      "lib/a.ts": `import { createClient } from "@supabase/supabase-js";\nconst serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;\nexport const a = createClient("u", serviceKey);\n`,
      "lib/b.ts": `import { createClient } from "@supabase/supabase-js";\nconst key = process.env.SUPABASE_SERVICE_ROLE_KEY;\nexport const b = createClient("u", "anon", { global: { headers: { Authorization: \`Bearer \${key}\` } } });\n`,
      "app/C.tsx": `"use client";\nimport { a } from "../lib/a";\nimport { b } from "../lib/b";\nexport const c = [a, b];\n`,
    });
    expect(list.filter((x) => x.startsWith("SEC-03")).sort()).toEqual([
      "SEC-03 lib/a.ts",
      "SEC-03 lib/b.ts",
    ]);
    expect(list.filter((x) => x.startsWith("SEC-01"))).toEqual([]);
  });

  it("SEC-01 for next.config env and for generic API keys with a browser prefix", async () => {
    const { list } = await findings({
      "next.config.js": `module.exports = { env: { OPENAI_API_KEY: process.env.OPENAI_API_KEY } };\n`,
      "app/Mail.tsx": `"use client";\nexport const k = process.env.NEXT_PUBLIC_RESEND_API_KEY;\n`,
    });
    expect(list.sort()).toEqual(["SEC-01 app/Mail.tsx", "SEC-01 next.config.js"]);
  });

  it("SEC-02 for a real key in .env.example, a private key file, a database URL with a password, and a token in MCP args", async () => {
    const { list, r } = await findings({
      ".env.example": `OPENAI_API_KEY=${OPENAI}\n`,
      "keys/server.key": `${j("-----BEGIN ", "PRIVATE KEY-----")}\nMIIEvgIBADANBgkqhkiG9w0BAQEFAASC\n${j("-----END ", "PRIVATE KEY-----")}\n`,
      ".env.production": `DATABASE_URL=postgres://app:${j("Himaya", "Review", "Pw123")}@db.example.invalid:5432/app\nRESEND_API_KEY=${RESEND}\n`,
      ".mcp.json": JSON.stringify({
        mcpServers: {
          x: {
            command: "npx",
            args: ["-y", "pkg@1.0.0", "--token", j("HimayaReview", "Token1234567890")],
          },
        },
      }),
    });
    expect(list.filter((x) => x.startsWith("SEC-02")).sort()).toEqual([
      "SEC-02 .env.example",
      "SEC-02 .env.production",
      "SEC-02 .mcp.json",
      "SEC-02 keys/server.key",
    ]);
    const out = toJson(r) + toTerminal(r, { verbose: true });
    for (const secret of [
      OPENAI,
      RESEND,
      j("Himaya", "Review", "Pw123"),
      j("HimayaReview", "Token1234567890"),
    ])
      expect(out).not.toContain(secret);
  });

  it("SEC-02 exposure follows repo: public, and without git it says so", async () => {
    const files = {
      "himaya.md": "```yaml\nrepo: public\n```\n",
      ".env": `OPENAI_API_KEY=${OPENAI}\n`,
    };
    const { r } = await findings(files);
    expect(r.findings.find((f) => f.checkId === "SEC-02")?.exposure).toBe("public");
    const noGit = await findings(files, { git: false });
    expect(noGit.r.findings.find((f) => f.checkId === "SEC-02")?.confidence).toBe("likely");
    expect(noGit.r.notes.some((n) => n.kind === "no-git")).toBe(true);
  });
});

describe("read-only git can't be made to run a program", () => {
  it("ignores a repository's text converter and external diff for show and log", () => {
    const d = project({ "a.txt": "x\n", ".gitattributes": "*.txt diff=evil\n" });
    const sentinel = join(d, "ran.txt");
    try {
      execFileSync("git", ["config", "diff.evil.textconv", `sh -c 'touch ${sentinel}; cat'`], {
        cwd: d,
      });
      execFileSync("git", ["config", "diff.external", `sh -c 'touch ${sentinel}'`], { cwd: d });
      git(d, "show", ["HEAD"]);
      git(d, "log", ["-p", "-1"]);
      expect(existsSync(sentinel)).toBe(false);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
