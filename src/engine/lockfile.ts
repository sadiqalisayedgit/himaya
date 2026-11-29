/**
 * Installed package versions for DEPS-02 and DEPS-04: from package-lock.json (lockfile versions 1
 * to 3), otherwise the exact versions written in package.json. Other lockfiles (pnpm, yarn, bun)
 * fall back to package.json for now. Read only; nothing is installed or run.
 */
import type { ScanContext } from "./context.js";
import { parseJson, isRecord } from "./configs.js";
import { parseVersion } from "./versions.js";

export type Installed = {
  name: string;
  version: string;
  /** Only needed while developing (`devDependencies`), per the lockfile or package.json. */
  dev: boolean;
  /** Named in package.json itself, not pulled in by another package. */
  direct: boolean;
  /** Where the version came from. */
  file: string;
};

export const LOCKFILES = [
  "package-lock.json",
  "npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
];

export function installedPackages(ctx: ScanContext): Installed[] {
  const pkg = ctx.discovered.packageJson;
  if (!pkg) return [];
  const prod = new Set(Object.keys(pkg.dependencies));
  const devOnly = new Set(Object.keys(pkg.devDependencies).filter((n) => !prod.has(n)));
  const direct = new Set([...prod, ...devOnly]);
  const lockPath = ["package-lock.json", "npm-shrinkwrap.json"].find((p) => ctx.file(p));
  const lockText = lockPath ? ctx.text(lockPath) : null;
  const parsed = lockText ? parseJson(lockText) : null;
  // A lockfile with neither `packages` nor `dependencies` (empty or unreadable) tells nothing.
  if (
    lockPath &&
    parsed?.ok &&
    isRecord(parsed.value) &&
    (isRecord(parsed.value.packages) || isRecord(parsed.value.dependencies))
  ) {
    const out: Installed[] = [];
    const seen = new Set<string>();
    const add = (name: string, entry: unknown) => {
      if (!isRecord(entry) || typeof entry.version !== "string") return;
      if (!parseVersion(entry.version)) return;
      const key = `${name}@${entry.version}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({
        name,
        version: entry.version,
        dev: entry.dev === true || (direct.has(name) && devOnly.has(name)),
        direct: direct.has(name),
        file: lockPath,
      });
    };
    const packages = parsed.value.packages;
    if (isRecord(packages)) {
      for (const [path, entry] of Object.entries(packages)) {
        const m = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)$/.exec(path);
        if (m?.[1]) add(m[1], entry);
      }
      return out;
    }
    // Lockfile version 1: nested `dependencies`.
    const walk = (deps: unknown) => {
      if (!isRecord(deps)) return;
      for (const [name, entry] of Object.entries(deps)) {
        add(name, entry);
        if (isRecord(entry)) walk(entry.dependencies);
      }
    };
    walk(parsed.value.dependencies);
    return out;
  }
  // No npm lockfile: only versions package.json pins exactly are known.
  return [...direct].flatMap((name) => {
    const spec = (pkg.dependencies[name] ?? pkg.devDependencies[name] ?? "").trim();
    const version = spec.replace(/^=/, "");
    return parseVersion(version)
      ? [{ name, version, dev: devOnly.has(name), direct: true, file: "package.json" }]
      : [];
  });
}
