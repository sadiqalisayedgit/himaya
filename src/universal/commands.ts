/**
 * Detects how to run a project's tests and start its app. Commands are argument lists, never
 * shell strings: Himaya runs them (in M2b, after the owner confirms) without a shell.
 */
import type { ProjectFile, TextReader } from "../engine/files.js";
import type { Manifest } from "./manifests.js";
import { isRecord, parseJson } from "../engine/configs.js";

export type Command = { argv: string[]; why: string };

/** Characters that would mean "use a shell"; commands containing them are refused. */
export const SHELL_META = /[;&|`$<>(){}\\\n]/;

/** Programs a test or start command may begin with. Shells, downloaders and interpreters of arbitrary text are not on it. */
export const ALLOWED_PROGRAMS = new Set([
  "python3",
  "python",
  "node",
  "npm",
  "npx",
  "pnpm",
  "yarn",
  "bun",
  "deno",
  "go",
  "cargo",
  "mvn",
  "gradle",
  "./gradlew",
  "dotnet",
  "bundle",
  "bin/rails",
  "rails",
  "php",
  "vendor/bin/phpunit",
  "flutter",
  "dart",
  "pytest",
]);

/**
 * Commands that download something and run it: `pnpm dlx`, `yarn dlx`, `bun x`, `bunx`,
 * `npm exec`/`npm x` without `--no`, `deno run https://…`, `pip install`, `go run pkg@version`,
 * and any argument that is a URL.
 */
function DOWNLOADS_AND_RUNS(argv: readonly string[]): boolean {
  const [p = "", a1 = ""] = argv;
  if (argv.some((a) => /^[a-z][a-z0-9+.-]*:\/\//i.test(a) || /^(npm|jsr|github):/i.test(a)))
    return true;
  if ((p === "pnpm" || p === "yarn") && a1 === "dlx") return true;
  if (p === "bun" && a1 === "x") return true;
  if (p === "npm" && (a1 === "exec" || a1 === "x")) return true;
  if ((p === "python3" || p === "python") && argv.includes("pip")) return true;
  if (p === "go" && a1 === "run" && argv.some((a) => /@/.test(a))) return true;
  return false;
}

/** Splits a command into arguments. Returns null for shell syntax or a program not on the allow-list. */
export function parseCommand(text: string): string[] | null {
  const t = text.trim();
  if (!t || t.length > 300 || SHELL_META.test(t)) return null;
  const argv: string[] = [];
  for (const m of t.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) argv.push(m[1] ?? m[2] ?? m[3] ?? "");
  const program = argv[0] ?? "";
  if (!ALLOWED_PROGRAMS.has(program)) return null;
  // npx may only run something already installed, never download.
  if (program === "npx" && argv[1] !== "--no-install") return null;
  // Nor may anything else fetch and run a package, or run code from an address.
  if (DOWNLOADS_AND_RUNS(argv)) return null;
  return argv;
}

export function showCommand(argv: readonly string[]): string {
  return argv
    .map((a) => (/[\s"]/.test(a) && !a.includes("'") ? `'${a}'` : /\s|'/.test(a) ? `"${a}"` : a))
    .join(" ");
}

export function detectCommands(
  root: readonly ProjectFile[],
  manifests: readonly Manifest[],
  read: TextReader,
): { test: Command[]; run: Command[] } {
  const test: Command[] = [];
  const run: Command[] = [];
  const has = (p: string) => root.some((f) => f.path === p);
  const top = manifests.filter((m) => !m.path.includes("/"));

  for (const m of top) {
    if (m.ecosystem === "npm") {
      const pkg = root.find((f) => f.path === m.path);
      const parsed = pkg ? parseJson(read(pkg) ?? "") : null;
      const scripts =
        parsed?.ok && isRecord(parsed.value) && isRecord(parsed.value.scripts)
          ? parsed.value.scripts
          : {};
      if (typeof scripts.test === "string" && !/no test specified/.test(scripts.test)) {
        // A plain `node ...` script runs directly: no package manager, no pre/post scripts.
        const direct = parseCommand(scripts.test);
        test.push(
          direct && direct[0] === "node"
            ? { argv: direct, why: "package.json scripts.test, run directly with node" }
            : {
                argv: ["npm", "test"],
                why: `package.json scripts.test, which runs: ${scripts.test.slice(0, 120)}`,
              },
        );
      }
      const startDirect = typeof scripts.start === "string" ? parseCommand(scripts.start) : null;
      if (startDirect && startDirect[0] === "node")
        run.push({ argv: startDirect, why: "package.json scripts.start, run directly with node" });
      else if (typeof scripts.start === "string")
        run.push({
          argv: ["npm", "start"],
          why: `package.json scripts.start, which runs: ${scripts.start.slice(0, 120)}`,
        });
      else if (typeof scripts.dev === "string")
        run.push({
          argv: ["npm", "run", "dev"],
          why: `package.json scripts.dev, which runs: ${scripts.dev.slice(0, 120)}`,
        });
    }
    if (m.ecosystem === "go") {
      test.push({ argv: ["go", "test", "./..."], why: "go.mod" });
      run.push({ argv: ["go", "run", "."], why: "go.mod" });
    }
    if (m.ecosystem === "cargo") {
      test.push({ argv: ["cargo", "test"], why: "Cargo.toml" });
      run.push({ argv: ["cargo", "run"], why: "Cargo.toml" });
    }
    if (m.ecosystem === "rubygems") {
      test.push(
        has("spec/spec_helper.rb") || m.dependencies.includes("rspec-rails")
          ? { argv: ["bundle", "exec", "rspec"], why: "spec/ folder" }
          : { argv: ["bin/rails", "test"], why: "Gemfile" },
      );
      if (m.dependencies.includes("rails"))
        run.push({ argv: ["bin/rails", "server"], why: "Rails in Gemfile" });
    }
    if (m.ecosystem === "composer") {
      if (m.dependencies.some((d) => d.includes("phpunit")))
        test.push({ argv: ["vendor/bin/phpunit"], why: "phpunit in composer.json" });
      if (has("artisan")) run.push({ argv: ["php", "artisan", "serve"], why: "Laravel artisan" });
    }
    if (m.ecosystem === "maven") test.push({ argv: ["mvn", "test"], why: "pom.xml" });
    if (m.ecosystem === "gradle")
      test.push({ argv: [has("gradlew") ? "./gradlew" : "gradle", "test"], why: m.path });
    if (m.ecosystem === "pub")
      test.push({
        argv: [m.dependencies.includes("flutter") ? "flutter" : "dart", "test"],
        why: "pubspec.yaml",
      });
    if (m.ecosystem === "nuget") {
      test.push({ argv: ["dotnet", "test"], why: m.path });
      run.push({ argv: ["dotnet", "run"], why: m.path });
    }
  }

  // Python: pytest when configured, otherwise unittest when test files use it.
  const pyTests = root.filter((f) => /(^|\/)(test_[^/]*|[^/]*_test)\.py$/.test(f.path));
  const usesPytest =
    has("pytest.ini") ||
    has("conftest.py") ||
    manifests.some((m) => m.ecosystem === "pypi" && m.dependencies.includes("pytest"));
  if (usesPytest) test.push({ argv: ["python3", "-m", "pytest"], why: "pytest configured" });
  else if (pyTests.some((f) => /\bimport unittest\b|\bfrom unittest\b/.test(read(f) ?? ""))) {
    test.push({ argv: ["python3", "-m", "unittest", "discover"], why: "unittest test files" });
  }
  if (has("manage.py"))
    run.push({ argv: ["python3", "manage.py", "runserver"], why: "Django manage.py" });
  for (const candidate of ["server.py", "app.py", "main.py"]) {
    const f = root.find((x) => x.path === candidate);
    if (f && /if __name__ == ["']__main__["']/.test(read(f) ?? ""))
      run.push({ argv: ["python3", candidate], why: `${candidate} starts the app` });
  }

  // Plain Node test files without a test script.
  if (
    !test.some((c) => c.argv[0] === "npm") &&
    root.some((f) => /(^|\/)test\/.*\.test\.(mjs|js|cjs)$/.test(f.path))
  ) {
    test.push({ argv: ["node", "--test"], why: "node:test files" });
  }
  return { test, run };
}
