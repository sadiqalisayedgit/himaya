/**
 * Package-name rules shared by DEPS-04 and Guard (docs/CHECKS.md: DEPS-04, offline rules 1 and 2):
 * the shipped known-bad list, and lookalikes of the shipped popular-packages list. Deliberately
 * narrow, because Guard blocks on it: one edit away (for names of five or more characters), hyphens
 * or dots moved, a `-js`/`-node` suffix, or a fake scope. Data only; nothing is fetched.
 */
import { KNOWN_BAD, POPULAR } from "../data/index.js";
import { satisfies } from "./versions.js";

const popularNames = new Set(POPULAR.map((p) => p.name));

/** The package name from an install spec: `name`, `name@1.2.3`, `@scope/name@^1`. */
export function packageName(spec: string): string | null {
  const s = spec.trim();
  const m = /^(@[a-z0-9][\w.-]*\/[a-z0-9][\w.-]*|[a-z0-9][\w.-]*)(?:@.*)?$/i.exec(s);
  return m?.[1]?.toLowerCase() ?? null;
}

/**
 * A package on the shipped known-bad list. When only some releases were bad (a hijacked
 * `ua-parser-js`) and the installed version is known, other versions don't count; without a known
 * version (an install command, no lockfile) the name alone counts, to stay on the safe side.
 */
export function knownBad(name: string, version?: string): { reason: string } | null {
  const hit = KNOWN_BAD.find((k) => k.name === name.toLowerCase());
  if (!hit) return null;
  if (version && hit.versions.trim() !== "*" && !satisfies(version, hit.versions)) return null;
  return { reason: hit.reason };
}

/**
 * Organisations whose npm scopes are verified and widely used; a package under one of them is never
 * a lookalike (`@vitejs/plugin-react`, `@stripe/stripe-js`, `@next/env`).
 */
const OFFICIAL_SCOPES = new Set([
  "angular",
  "anthropic-ai",
  "apollo",
  "astrojs",
  "auth",
  "aws-amplify",
  "aws-sdk",
  "babel",
  "chakra-ui",
  "clerk",
  "emotion",
  "esbuild",
  "eslint",
  "expo",
  "fastify",
  "firebase",
  "floating-ui",
  "google",
  "google-cloud",
  "headlessui",
  "heroicons",
  "hono",
  "hookform",
  "jest",
  "langchain",
  "mistralai",
  "modelcontextprotocol",
  "mui",
  "nestjs",
  "neondatabase",
  "next",
  "nuxt",
  "octokit",
  "openai",
  "parcel",
  "planetscale",
  "playwright",
  "prettier",
  "prisma",
  "radix-ui",
  "react-native",
  "redis",
  "reduxjs",
  "remix-run",
  "rollup",
  "sendgrid",
  "sentry",
  "stripe",
  "supabase",
  "sveltejs",
  "swc",
  "tailwindcss",
  "tanstack",
  "testing-library",
  "trpc",
  "types",
  "typescript-eslint",
  "upstash",
  "vercel",
  "vitejs",
  "vitest",
  "vue",
]);

/**
 * How `a` differs from `b` by a single typing slip, or null: two neighbouring letters swapped
 * ("lodahs"), or a letter doubled or un-doubled ("expresss"). Other one-letter differences are too
 * often real, separate packages (`mysql`/`mysql2`, `tslint`/`eslint`, `openapi`/`openai`).
 */
function typingSlip(a: string, b: string): boolean {
  if (a.length === b.length) {
    const diff = [...a].map((ch, i) => (ch === b[i] ? -1 : i)).filter((i) => i >= 0);
    const [i, j] = diff;
    return diff.length === 2 && i !== undefined && j === i + 1 && a[i] === b[j] && a[j] === b[i];
  }
  const [long, short] = a.length > b.length ? [a, b] : [b, a];
  if (long.length !== short.length + 1) return false;
  for (let i = 0; i < long.length; i++) {
    if (long.slice(0, i) + long.slice(i + 1) !== short) continue;
    const ch = long[i];
    if (ch !== undefined && /[a-z]/.test(ch) && (long[i - 1] === ch || long[i + 1] === ch))
      return true;
  }
  return false;
}

const squash = (n: string) => n.replace(/[-._]/g, "");
const scopeOf = (n: string) => (n.startsWith("@") ? n.slice(1, n.indexOf("/")) : null);

/** The popular package this name imitates, or null. Popular names never count as lookalikes. */
export function lookalikeOf(name: string): string | null {
  const n = name.toLowerCase();
  if (popularNames.has(n)) return null;
  const scope = scopeOf(n);
  if (scope && OFFICIAL_SCOPES.has(scope)) return null;
  for (const real of popularNames) {
    if (squash(n) === squash(real)) return real;
    if (n.length >= 4 && typingSlip(n, real)) return real;
    if (/(-js|\.js|js)$/.test(n) && n.replace(/(-js|\.js|js)$/, "") === real) return real;
    // A near-copy of a popular scope: "@supabase-js/client" for @supabase/*.
    const realScope = scopeOf(real);
    if (scope && realScope && scope !== realScope && scope.replace(/-?js$/, "") === realScope)
      return real;
  }
  return null;
}
