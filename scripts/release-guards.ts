/**
 * Release guards (ROADMAP M13, SELF-DEFENCE §2), run by CI after the build:
 * 1. Neither Himaya's package.json nor any runtime dependency in package-lock.json has a script
 *    that runs when a user installs Himaya.
 * 2. `npm pack --dry-run` lists exactly the files in `package-files.allowlist`: anything new in the
 *    published package fails until a person adds it to the list in a reviewed pull request.
 * 3. Every workflow pins its actions to a full commit SHA, sets top-level permissions and never
 *    uses `pull_request_target`.
 * 4. No tracked or shipped file holds an invisible character AGENT-05 disallows.
 * Exit 0 when all hold, 1 otherwise (each problem printed on its own line).
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse as parseYaml } from "yaml";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
/** Scripts npm runs when someone installs the package (from the registry or from git). */
export const LIFECYCLE = [
  "preinstall",
  "install",
  "postinstall",
  "preprepare",
  "prepare",
  "postprepare",
  "prepublish",
] as const;

/** Lifecycle scripts that would run when someone installs Himaya. */
export function lifecycleProblems(pkg: unknown): string[] {
  if (typeof pkg !== "object" || pkg === null) return ["package.json isn't an object"];
  const scripts = "scripts" in pkg ? pkg.scripts : undefined;
  if (typeof scripts !== "object" || scripts === null) return [];
  return LIFECYCLE.filter((k) => k in scripts).map(
    (k) => `package.json has a "${k}" script, which would run on every user's machine`,
  );
}

/**
 * A pre-release (a version with "-", such as 0.2.0-beta.1) must not be published as `latest`, or it
 * replaces the stable version `npx himaya` installs: change the workflow's tag (next) first.
 */
export function distTagProblems(version: string, releaseWorkflow: string): string[] {
  return version.includes("-") && /--tag\s+latest\b/.test(releaseWorkflow)
    ? [
        `version ${version} is a pre-release, but release.yml publishes as "latest": change it to another tag (next) first`,
      ]
    : [];
}

/** Files the package would ship that aren't on the allow-list, and listed files it no longer ships. */
export function packProblems(shipped: readonly string[], allowed: readonly string[]): string[] {
  const a = new Set(allowed);
  const s = new Set(shipped);
  return [
    ...[...s]
      .filter((f) => !a.has(f))
      .map((f) => `the package would ship ${f}, which isn't in package-files.allowlist`),
    ...[...a]
      .filter((f) => !s.has(f))
      .map((f) => `package-files.allowlist lists ${f}, which the package no longer ships`),
  ];
}

/** The allow-list's paths: one per line, blank lines and `#` comments ignored. */
export function readAllowlist(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
}

/** The files `npm pack --dry-run --json` says it would publish. */
export function packedFiles(packJson: string): string[] {
  const parsed: unknown = JSON.parse(packJson);
  const first: unknown = Array.isArray(parsed) ? parsed[0] : parsed;
  const files =
    typeof first === "object" && first !== null && "files" in first && Array.isArray(first.files)
      ? (first.files as unknown[])
      : [];
  return files
    .map((f) => (typeof f === "object" && f !== null && "path" in f ? String(f.path) : ""))
    .filter(Boolean)
    .sort();
}

/** Write scopes each workflow may hold (SELF-DEFENCE §2): everything else is read or none. */
export const ALLOWED_WRITES: Readonly<Record<string, readonly string[]>> = {
  "release.yml": ["id-token"],
  "threat-review.yml": ["issues"],
};
const BANNED_TRIGGERS = ["pull_request_target", "workflow_run"];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function permissionProblems(where: string, perms: unknown, allowed: readonly string[]): string[] {
  if (typeof perms === "string") {
    return perms === "read-all" || perms === "write-all"
      ? [`${where} sets permissions: ${perms}; list each scope instead`]
      : [`${where} sets permissions to "${perms}"`];
  }
  if (!isRecord(perms)) return [`${where} has a permissions block that isn't a list of scopes`];
  return Object.entries(perms)
    .filter(([scope, level]) => level !== "read" && level !== "none" && !allowed.includes(scope))
    .map(
      ([scope, level]) =>
        `${where} gives ${scope}: ${String(level)}, which this workflow isn't allowed`,
    );
}

function pinProblems(where: string, uses: unknown): string[] {
  if (typeof uses !== "string") return [];
  if (uses.startsWith("./")) return [];
  return /@[0-9a-f]{40}$/.test(uses)
    ? []
    : [`${where} uses ${uses}, which isn't pinned to a full commit SHA`];
}

/**
 * Workflow rules (SELF-DEFENCE §2), read from the parsed YAML: every action pinned to a full commit
 * SHA, a top-level `permissions` block with write scopes only from ALLOWED_WRITES (job blocks too),
 * and no `pull_request_target` or `workflow_run` trigger (they run with this repo's secrets on
 * events others can cause).
 */
export function workflowProblems(file: string, text: string): string[] {
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch {
    return [`${file} isn't valid YAML`];
  }
  if (!isRecord(doc)) return [`${file} isn't a workflow`];
  const out: string[] = [];
  const name = file.split("/").pop() ?? file;
  const allowed = ALLOWED_WRITES[name] ?? [];

  const on = doc.on ?? doc.true; // YAML 1.1 reads a bare `on` key as true
  const triggers =
    typeof on === "string"
      ? [on]
      : Array.isArray(on)
        ? on.map(String)
        : isRecord(on)
          ? Object.keys(on)
          : [];
  for (const t of triggers.filter((t) => BANNED_TRIGGERS.includes(t)))
    out.push(
      `${file} is triggered by ${t}, which runs with this repo's secrets on events others can cause`,
    );

  if (!("permissions" in doc)) out.push(`${file} has no top-level permissions block`);
  else out.push(...permissionProblems(file, doc.permissions, allowed));

  const jobs = isRecord(doc.jobs) ? doc.jobs : {};
  for (const [id, job] of Object.entries(jobs)) {
    if (!isRecord(job)) continue;
    const where = `${file} job ${id}`;
    if ("permissions" in job) out.push(...permissionProblems(where, job.permissions, allowed));
    out.push(...pinProblems(where, job.uses));
    const steps = Array.isArray(job.steps) ? (job.steps as unknown[]) : [];
    for (const step of steps) if (isRecord(step)) out.push(...pinProblems(where, step.uses));
  }
  return out;
}

/** Runtime dependencies (not dev-only) whose install script would run on every user's machine. */
export function dependencyScriptProblems(lock: unknown): string[] {
  if (!isRecord(lock) || !isRecord(lock.packages))
    return ["package-lock.json has no packages list"];
  return Object.entries(lock.packages)
    .filter(
      ([path, p]) => path !== "" && isRecord(p) && p.hasInstallScript === true && p.dev !== true,
    )
    .map(
      ([path]) =>
        `${path.replace(/^node_modules\//, "")} runs an install script and would run it on every user's machine`,
    );
}

type Hit = { codePoint: number; line: number };
type Finder = (text: string) => Hit[];

/** Tracked text files holding a disallowed invisible character, as "file:line U+XXXX". */
export function invisibleProblems(
  files: readonly { path: string; text: string }[],
  find: Finder,
): string[] {
  return files.flatMap((f) =>
    find(f.text).map(
      (h) =>
        `${f.path}:${h.line} holds an invisible character (U+${h.codePoint.toString(16).toUpperCase()})`,
    ),
  );
}

async function main(): Promise<number> {
  const problems: string[] = [];
  const pkgJson: unknown = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  problems.push(...lifecycleProblems(pkgJson));
  const version =
    typeof pkgJson === "object" && pkgJson !== null && "version" in pkgJson
      ? String(pkgJson.version)
      : "";
  problems.push(
    ...distTagProblems(
      version,
      readFileSync(join(ROOT, ".github", "workflows", "release.yml"), "utf8"),
    ),
  );

  const pack = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  const shipped = packedFiles(pack);
  problems.push(
    ...dependencyScriptProblems(JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8"))),
  );
  problems.push(
    ...packProblems(
      shipped,
      readAllowlist(readFileSync(join(ROOT, "package-files.allowlist"), "utf8")),
    ),
  );

  const wfDir = join(ROOT, ".github", "workflows");
  for (const f of readdirSync(wfDir).filter((n) => /\.ya?ml$/.test(n)))
    problems.push(
      ...workflowProblems(`.github/workflows/${f}`, readFileSync(join(wfDir, f), "utf8")),
    );

  // The built detector (dist/engine/invisible.js), so this script and AGENT-05 agree exactly.
  const mod: unknown = await import(
    pathToFileURL(join(ROOT, "dist", "engine", "invisible.js")).href
  );
  const find =
    typeof mod === "object" &&
    mod !== null &&
    "findInvisible" in mod &&
    typeof mod.findInvisible === "function"
      ? (mod.findInvisible as Finder)
      : null;
  if (!find)
    problems.push("couldn't load the invisible-character detector: run npm run build first");
  else {
    // Every tracked file, plus what the package actually ships (dist/ isn't tracked).
    const tracked = [
      ...new Set([
        ...execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" }).split("\0"),
        ...shipped,
      ]),
    ].filter((p) => p && !/\.(png|jpe?g|gif|ico|wasm|pdf|zip|gz)$/i.test(p));
    const files = tracked.flatMap((p) => {
      try {
        return [{ path: p, text: readFileSync(join(ROOT, p), "utf8") }];
      } catch {
        return [];
      }
    });
    problems.push(...invisibleProblems(files, find));
  }

  for (const p of problems) process.stderr.write(`release guard: ${p}\n`);
  if (!problems.length) process.stdout.write("Release guards passed.\n");
  return problems.length ? 1 : 0;
}

if ((process.argv[1] ?? "").endsWith("release-guards.js")) process.exitCode = await main();
