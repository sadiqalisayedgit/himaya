/** Works out what the project is: framework, database, payments, AI SDKs, agent configs, CI. */
import { importedPackages } from "./specifiers.js";
import type { ProjectFile, TextReader } from "./files.js";
import { isRecord, parseJson } from "./configs.js";

export const AI_SDKS = [
  "openai",
  "@anthropic-ai/sdk",
  "@google/genai",
  "@google/generative-ai",
  "ai",
  "@ai-sdk/openai",
  "@ai-sdk/anthropic",
  "@ai-sdk/google",
  "langchain",
  "@langchain/core",
  "@langchain/openai",
  "groq-sdk",
  "@mistralai/mistralai",
];

/** Frameworks that run on Vite with server code of their own (not a React single-page app). */
const VITE_FRAMEWORKS = [
  "@sveltejs/kit",
  "@tanstack/start",
  "@tanstack/react-start",
  "vike",
  "vite-plugin-ssr",
  "@remix-run/dev",
  "@react-router/dev",
  "astro",
  "nuxt",
  "@solidjs/start",
  "@analogjs/platform",
  "waku",
];

/** Agent, MCP, IDE and instruction files read by the AGENT checks (CHECKS.md). */
export const AGENT_CONFIG_PATTERNS: RegExp[] = [
  /^\.mcp\.json$/,
  /^\.cursor\/mcp\.json$/,
  /^\.cursor\/rules(\/.*)?$/,
  /^\.cursorrules$/,
  /^\.vscode\/(mcp|settings|tasks)\.json$/,
  /^\.amazonq\/.*$/,
  /^\.claude\/settings(\.local)?\.json$/,
  /^\.claude\/skills\/.*$/,
  /^\.claude\/commands\/.*$/,
  /^\.claude\/agents\/.*$/,
  /^\.windsurf\/.*$/,
  /^\.windsurfrules$/,
  /^\.gemini\/.*$/,
  /^\.codex\/.*$/,
  /^(.*\/)?AGENTS\.md$/,
  /^(.*\/)?CLAUDE\.md$/,
  /^GEMINI\.md$/,
  /^\.github\/copilot-instructions\.md$/,
  /^\.github\/instructions\/.*$/,
];

export type PackageJson = {
  name?: string;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  scripts: Record<string, string>;
  raw: Record<string, unknown>;
};

export type Discovered = {
  packageJson: PackageJson | null;
  /** dependencies and devDependencies together. */
  dependencies: Record<string, string>;
  nextjs: {
    present: boolean;
    router: "app" | "pages" | "both" | null;
    configFile: string | null;
    middleware: string | null;
    appDir: string | null;
  };
  vite: { present: boolean; configFile: string | null };
  supabase: { present: boolean; migrations: string[]; functions: string[] };
  razorpay: boolean;
  stripe: boolean;
  aiSdks: string[];
  agentConfigs: string[];
  ciWorkflows: string[];
  lockfiles: string[];
  hostingConfigs: string[];
};

function stringRecord(v: unknown): Record<string, string> {
  if (!isRecord(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) if (typeof val === "string") out[k] = val;
  return out;
}

export function readPackageJson(text: string): PackageJson | null {
  const parsed = parseJson(text);
  if (!parsed.ok || !isRecord(parsed.value)) return null;
  const raw = parsed.value;
  return {
    ...(typeof raw.name === "string" ? { name: raw.name } : {}),
    dependencies: stringRecord(raw.dependencies),
    devDependencies: stringRecord(raw.devDependencies),
    scripts: stringRecord(raw.scripts),
    raw,
  };
}

export function discover(files: readonly ProjectFile[], read: TextReader): Discovered {
  const paths = new Set(files.map((f) => f.path));
  const byPath = (p: string) => files.find((f) => f.path === p);
  const first = (candidates: string[]) => candidates.find((c) => paths.has(c)) ?? null;

  const pkgFile = byPath("package.json");
  const pkgText = pkgFile ? read(pkgFile) : null;
  const packageJson = pkgText ? readPackageJson(pkgText) : null;
  const dependencies = {
    ...(packageJson?.devDependencies ?? {}),
    ...(packageJson?.dependencies ?? {}),
  };
  const has = (name: string) => name in dependencies;

  const nextConfig = first([
    "next.config.ts",
    "next.config.mjs",
    "next.config.js",
    "next.config.cjs",
  ]);
  const anyIn = (prefix: string) => files.some((f) => f.path.startsWith(prefix));
  const appDir = anyIn("app/") ? "app" : anyIn("src/app/") ? "src/app" : null;
  const pagesDir = anyIn("pages/") ? "pages" : anyIn("src/pages/") ? "src/pages" : null;
  const viteConfig = first([
    "vite.config.ts",
    "vite.config.js",
    "vite.config.mjs",
    "vite.config.mts",
  ]);

  // A next.config left in a project that builds with Vite and doesn't install Next.js (common
  // after a builder switches templates) doesn't make it a Next.js app.
  // A vite.config that only sets up Vitest (imports vitest/config, no Vite plugin) configures tests,
  // not the app.
  const viteFile = viteConfig ? byPath(viteConfig) : undefined;
  const viteText = viteFile ? (read(viteFile) ?? "") : "";
  const vitestOnly = /from\s+["']vitest\/config["']/.test(viteText) && !/@vitejs\//.test(viteText);
  const nextPresent = has("next") || (nextConfig !== null && (viteConfig === null || vitestOnly));
  const router = !nextPresent
    ? null
    : appDir && pagesDir
      ? "both"
      : appDir
        ? "app"
        : pagesDir
          ? "pages"
          : null;

  const migrations = files
    .filter((f) => /^supabase\/migrations\/[^/]+\.sql$/.test(f.path))
    .map((f) => f.path)
    .sort();
  const functions = files
    .filter((f) => /^supabase\/functions\/.+\.(ts|js|tsx|mjs)$/.test(f.path))
    .map((f) => f.path)
    .sort();
  // Edge functions import packages by URL, "npm:" or "jsr:" specifier, not through package.json.
  const functionsText = functions
    .map((p) => byPath(p))
    .map((f) => (f ? (read(f) ?? "") : ""))
    .join("\n");
  const functionPackages = importedPackages(functionsText);
  // A webhook verified by hand (WebCrypto, no SDK) still names its provider in its path or headers.
  const fromFunctions = (pkg: "stripe" | "razorpay") =>
    functionPackages.has(pkg) ||
    functions.some((p) => p.toLowerCase().includes(pkg)) ||
    new RegExp(pkg === "stripe" ? "stripe-signature" : "x-razorpay-signature", "i").test(
      functionsText,
    );
  const supabasePresent =
    Object.keys(dependencies).some((d) => d.startsWith("@supabase/")) || anyIn("supabase/");

  return {
    packageJson,
    dependencies,
    nextjs: {
      present: nextPresent,
      router,
      configFile: nextConfig,
      middleware: first([
        "middleware.ts",
        "middleware.js",
        "src/middleware.ts",
        "src/middleware.js",
        "proxy.ts",
        "proxy.js",
        "src/proxy.ts",
        "src/proxy.js",
      ]),
      appDir,
    },
    // The vite pack is for React single-page apps: another framework on Vite has its own server code.
    vite: {
      present:
        viteConfig !== null &&
        !nextPresent &&
        (has("react") || has("react-dom")) &&
        !VITE_FRAMEWORKS.some(has),
      configFile: viteConfig,
    },
    supabase: { present: supabasePresent, migrations, functions },
    razorpay: has("razorpay") || fromFunctions("razorpay"),
    stripe: has("stripe") || fromFunctions("stripe"),
    aiSdks: AI_SDKS.filter((n) => has(n) || functionPackages.has(n)),
    agentConfigs: files
      .filter((f) => AGENT_CONFIG_PATTERNS.some((re) => re.test(f.path)))
      .map((f) => f.path),
    ciWorkflows: files
      .filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f.path))
      .map((f) => f.path),
    lockfiles: [
      "package-lock.json",
      "pnpm-lock.yaml",
      "yarn.lock",
      "bun.lock",
      "bun.lockb",
      "npm-shrinkwrap.json",
    ].filter((p) => paths.has(p)),
    hostingConfigs: ["vercel.json", "netlify.toml", "_headers", "public/_headers"].filter((p) =>
      paths.has(p),
    ),
  };
}

export function describeStack(d: Discovered): string[] {
  const parts: string[] = [];
  if (d.nextjs.present) {
    const router =
      d.nextjs.router === "app"
        ? "App Router"
        : d.nextjs.router === "pages"
          ? "Pages Router"
          : d.nextjs.router === "both"
            ? "App and Pages Routers"
            : "no routes found";
    parts.push(`Next.js (${router})`);
  }
  if (d.vite.present) parts.push("React (Vite)");
  if (d.supabase.present)
    parts.push(
      `Supabase (${d.supabase.migrations.length} migration${d.supabase.migrations.length === 1 ? "" : "s"})`,
    );
  if (d.razorpay) parts.push("Razorpay");
  if (d.stripe) parts.push("Stripe");
  if (d.aiSdks.length) parts.push(`AI: ${d.aiSdks.join(", ")}`);
  return parts;
}
