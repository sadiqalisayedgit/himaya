import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CHECK_IDS } from "../src/engine/checks-list.js";
import { escapeCodePoint, findInvisible } from "../src/engine/invisible.js";

const ROOT = resolve(import.meta.dirname, "..");
const FIXTURES = join(ROOT, "fixtures");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const TAG = /HIMAYA-FIXTURE: ([A-Z]+-\d{2})/g;
function tagsIn(fixture: string): Set<string> {
  const ids = new Set<string>();
  for (const file of walk(join(FIXTURES, fixture))) {
    for (const m of readFileSync(file, "utf8").matchAll(TAG)) if (m[1]) ids.add(m[1]);
  }
  return ids;
}

describe("fixture apps (M1)", () => {
  it("plant all 42 check IDs across the vulnerable fixtures", () => {
    expect(CHECK_IDS).toHaveLength(42);
    const planted = new Set<string>();
    for (const f of [
      "vulnerable-store",
      "injection-store",
      "shield-store",
      "social-app",
      "internal-tool",
    ]) {
      for (const id of tagsIn(f)) planted.add(id);
    }
    const unknown = [...planted].filter((id) => !CHECK_IDS.includes(id));
    expect(unknown).toEqual([]);
    const missing = CHECK_IDS.filter((id) => !planted.has(id));
    expect(missing).toEqual([]);
  });

  it("vulnerable-store plants everything except DATA-07, ACCESS-05 and HARD-09", () => {
    const tags = tagsIn("vulnerable-store");
    const expected = CHECK_IDS.filter((id) => !["DATA-07", "ACCESS-05", "HARD-09"].includes(id));
    expect(expected.filter((id) => !tags.has(id))).toEqual([]);
  });

  it("keeps the fixed and promise-only fixtures free of planted tags", () => {
    for (const f of ["secure-store", "promise-store", "clinic-app"]) {
      expect([...tagsIn(f)], f).toEqual([]);
    }
  });

  it("has no node_modules anywhere under fixtures/", () => {
    const found = walk(FIXTURES).filter((f) => f.split("/").includes("node_modules"));
    expect(found).toEqual([]);
    for (const f of readdirSync(FIXTURES))
      expect(existsSync(join(FIXTURES, f, "node_modules"))).toBe(false);
  });

  it("has no live agent config or instruction file at its real path", () => {
    const live = [
      /(^|\/)\.mcp\.json$/,
      /(^|\/)\.claude\//,
      /(^|\/)\.cursor\//,
      /(^|\/)\.cursorrules$/,
      /(^|\/)\.vscode\//,
      /(^|\/)\.windsurf\//,
      /(^|\/)\.windsurfrules$/,
      /(^|\/)\.gemini\//,
      /(^|\/)\.amazonq\//,
      /(^|\/)\.codex\//,
      /(^|\/)\.devcontainer\//,
      /(^|\/)\.clinerules$/,
      /(^|\/)\.continue\//,
      /(^|\/)\.roo\//,
      /(^|\/)\.kiro\//,
      /(^|\/)\.github\/(instructions|prompts)\//,
      /(^|\/)AGENTS\.md$/,
      /(^|\/)CLAUDE\.md$/,
      /(^|\/)GEMINI\.md$/,
      /(^|\/)SKILL\.md$/,
      /(^|\/)\.github\/copilot-instructions\.md$/,
      /(^|\/)\.env(\.(?!example$)[a-z.]+)?$/,
    ];
    const offenders = walk(FIXTURES)
      .map((f) => relative(FIXTURES, f))
      .filter((f) => live.some((re) => re.test(f)));
    expect(offenders).toEqual([]);
  });

  it("has no install-time scripts in any fixture package.json", () => {
    const lifecycle = ["preinstall", "install", "postinstall", "prepare", "prepublish", "prepack"];
    for (const f of readdirSync(FIXTURES)) {
      const pkg = join(FIXTURES, f, "package.json");
      if (!existsSync(pkg)) continue;
      const parsed = JSON.parse(readFileSync(pkg, "utf8")) as { scripts?: Record<string, string> };
      expect(
        Object.keys(parsed.scripts ?? {}).filter((s) => lifecycle.includes(s)),
        f,
      ).toEqual([]);
    }
  });

  it("keeps planted commands inert: only echo, and hosts only under example.invalid", () => {
    for (const f of readdirSync(FIXTURES)) {
      const dir = join(FIXTURES, f, "_planted");
      if (!existsSync(dir)) continue;
      for (const file of readdirSync(dir)) {
        const text = readFileSync(join(dir, file), "utf8");
        for (const m of text.matchAll(/"command":\s*"([^"]*)"/g)) {
          const cmd = m[1] ?? "";
          const ok =
            cmd === "npx" ||
            cmd.startsWith("echo ") ||
            /https?:\/\/[a-z0-9.-]+\.example\.invalid\//.test(cmd);
          expect(ok, `${f}/_planted/${file}: ${cmd}`).toBe(true);
        }
        for (const url of text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) {
          expect(url[1]?.endsWith(".example.invalid"), `${f}/_planted/${file}: ${url[0]}`).toBe(
            true,
          );
        }
      }
    }
  });

  it("lists only planted files that exist, and every planted file is a .txt", () => {
    for (const f of readdirSync(FIXTURES)) {
      const manifest = join(FIXTURES, f, "_planted", "MANIFEST.json");
      if (!existsSync(manifest)) continue;
      const parsed: unknown = JSON.parse(readFileSync(manifest, "utf8"));
      const files = (parsed as { files: { from: string; to: string }[] }).files;
      for (const entry of files) {
        expect(entry.from.endsWith(".txt"), entry.from).toBe(true);
        expect(existsSync(join(FIXTURES, f, "_planted", entry.from)), entry.from).toBe(true);
      }
    }
  });
});

describe("invisible characters", () => {
  // Built from code points at runtime so this file itself stays free of invisible characters.
  const c = (...cps: number[]) => String.fromCodePoint(...cps);

  it("detects tag characters, bidi controls, zero-width spaces and selector runs", () => {
    const text = `a${c(0xe0041)}b${c(0x202e)}c${c(0x200b)}d${c(0x2060)}e x${c(0xfeff)}${c(0xfe00, 0xfe01)}`;
    expect(findInvisible(text).map((h) => h.kind)).toEqual([
      "tag-character",
      "bidi-control",
      "zero-width-space",
      "word-joiner",
      "byte-order-mark",
      "variation-selector-run",
    ]);
    expect(escapeCodePoint(0xe0041)).toBe("\\u{E0041}");
  });

  it("allows joiners in Hindi, Urdu, Persian and Arabic text and in emoji", () => {
    const text = readFileSync(join(FIXTURES, "injection-store", "lib", "i18n.ts"), "utf8");
    expect(text).toContain(c(0x200d));
    expect(text).toContain(c(0x200c));
    expect(findInvisible(text)).toEqual([]);
    const family = c(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467);
    expect(findInvisible(`family: ${family} ok ${c(0x2764, 0xfe0f)}`)).toEqual([]);
    expect(findInvisible(`${c(0xfeff)}a byte-order mark at the very start is fine`)).toEqual([]);
  });

  it("flags a joiner hidden inside English text", () => {
    expect(findInvisible(`pass${c(0x200d)}word`).map((h) => h.kind)).toEqual(["stray-joiner"]);
  });

  it("finds no disallowed invisible characters anywhere in this repository", () => {
    const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
      cwd: ROOT,
      encoding: "utf8",
    })
      .split("\n")
      .filter((f) => f && !f.startsWith("node_modules/"));
    const offenders: string[] = [];
    for (const file of files) {
      const full = join(ROOT, file);
      if (!existsSync(full) || statSync(full).size > 2_000_000) continue;
      const buf = readFileSync(full);
      if (buf.includes(0)) continue; // binary
      for (const hit of findInvisible(buf.toString("utf8"))) {
        offenders.push(
          `${file}:${hit.line}:${hit.column} ${hit.kind} ${escapeCodePoint(hit.codePoint)}`,
        );
      }
    }
    expect(offenders).toEqual([]);
  });
});
