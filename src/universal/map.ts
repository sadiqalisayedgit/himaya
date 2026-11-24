/**
 * The universal map (docs/UNIVERSAL.md step 1): languages, frameworks, entry points, data stores
 * and how to run the tests and the app, for any repository. Deterministic, read-only: it parses
 * files and never runs anything.
 */
import {
  closeSync,
  constants as fsConstants,
  existsSync,
  lstatSync,
  openSync,
  readFileSync,
  statSync,
  writeSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { createTextReader, walkProject, type ProjectFile, type ScanNote } from "../engine/files.js";
import { discover } from "../engine/discover.js";
import { parseProfile, splitProfile, PROFILE_FILE } from "../engine/profile.js";
import { PACKS } from "../packs/index.js";
import { entryPointsIn, grammarFor, type EntryPoint } from "./entrypoints.js";
import { MANIFEST_FILE, readManifest, type Manifest } from "./manifests.js";
import { detectCommands, parseCommand, showCommand, type Command } from "./commands.js";
import { findDataStores, type DataStore } from "./datastores.js";

const LANGUAGE_BY_EXT: [RegExp, string][] = [
  [/\.(ts|tsx|mts|cts)$/, "TypeScript"],
  [/\.(js|jsx|mjs|cjs)$/, "JavaScript"],
  [/\.py$/, "Python"],
  [/\.go$/, "Go"],
  [/\.rb$/, "Ruby"],
  [/\.php$/, "PHP"],
  [/\.java$/, "Java"],
  [/\.kts?$/, "Kotlin"],
  [/\.rs$/, "Rust"],
  [/\.dart$/, "Dart"],
  [/\.(cs|fs)$/, ".NET"],
  [/\.sql$/, "SQL"],
];

/** Folders that hold other people's code, build output or planted test material. */
const SKIP =
  /(^|\/)(vendor|venv|\.venv|env|__pycache__|site-packages|dist|build|target|out|_planted)\//;

export type CommandChoice = { confirmed: string[] | null; detected: Command[] };

export type ProjectMap = {
  root: string;
  /** Always empty: mapping never runs project code. */
  executed: string[];
  languages: { name: string; files: number }[];
  frameworks: string[];
  manifests: Manifest[];
  entryPoints: EntryPoint[];
  dataStores: DataStore[];
  served: string[];
  envFiles: string[];
  commands: { test: CommandChoice; run: CommandChoice };
  deepPacks: string[];
  notes: ScanNote[];
};

function frameworksFrom(manifests: readonly Manifest[], entries: readonly EntryPoint[]): string[] {
  const deps = new Set(manifests.flatMap((m) => m.dependencies));
  const out = new Set<string>();
  const known: [string, string][] = [
    ["next", "Next.js"],
    ["vite", "Vite"],
    ["express", "Express"],
    ["fastify", "Fastify"],
    ["hono", "Hono"],
    ["flask", "Flask"],
    ["fastapi", "FastAPI"],
    ["django", "Django"],
    ["rails", "Rails"],
    ["laravel/framework", "Laravel"],
    ["github.com/gin-gonic/gin", "Gin"],
    ["github.com/labstack/echo/v4", "Echo"],
    ["github.com/go-chi/chi/v5", "chi"],
    ["spring-boot-starter-web", "Spring"],
    ["flutter", "Flutter"],
    ["@supabase/supabase-js", "Supabase"],
    ["firebase", "Firebase"],
  ];
  for (const [dep, name] of known) if (deps.has(dep)) out.add(name);
  for (const e of entries)
    if (e.framework && e.framework !== "hand-written" && !/-style$/.test(e.framework))
      out.add(e.framework);
  return [...out].sort();
}

function confirmedCommand(value: unknown): string[] | null {
  return typeof value === "string" ? parseCommand(value) : null;
}

export async function buildMap(rootArg: string): Promise<ProjectMap> {
  const root = resolve(rootArg);
  if (!existsSync(root) || !statSync(root).isDirectory())
    throw new Error(`Not a folder: ${rootArg}`);
  const { files, notes } = walkProject(root);
  const read = createTextReader();
  const own = files.filter((f: ProjectFile) => !f.gitignored && !SKIP.test(f.path));

  const counts = new Map<string, number>();
  for (const f of own) {
    const lang = LANGUAGE_BY_EXT.find(([re]) => re.test(f.path))?.[1];
    if (lang) counts.set(lang, (counts.get(lang) ?? 0) + 1);
  }

  const manifests = own
    .filter((f) => MANIFEST_FILE.test(f.path))
    .map((f) => readManifest(f, read))
    .filter((m): m is Manifest => m !== null);

  const entryPoints: EntryPoint[] = [];
  for (const f of own) {
    if (
      !grammarFor(f.path) ||
      /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$/.test(f.path)
    )
      continue;
    const text = read(f);
    if (text !== null) entryPoints.push(...(await entryPointsIn(f.path, text)));
  }
  entryPoints.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);

  const profileFile = files.find((f) => f.path === PROFILE_FILE);
  const profileText = profileFile ? read(profileFile) : null;
  const profile = profileText !== null ? parseProfile(profileText) : null;
  const detected = detectCommands(own, manifests, read);
  const d = discover(files, read);

  return {
    root,
    executed: [],
    languages: [...counts]
      .map(([name, n]) => ({ name, files: n }))
      .sort((a, b) => b.files - a.files || a.name.localeCompare(b.name)),
    frameworks: frameworksFrom(manifests, entryPoints),
    manifests,
    entryPoints,
    dataStores: findDataStores(own, manifests, read),
    served: [
      ...new Set(
        own
          .map((f) => /^(public|static|www|htdocs)\//.exec(f.path)?.[1])
          .filter((x): x is string => !!x),
      ),
    ].map((x) => `${x}/`),
    envFiles: files.filter((f) => /(^|\/)\.env(\.[^/]+)?$/.test(f.path)).map((f) => f.path),
    commands: {
      test: { confirmed: confirmedCommand(profile?.testCommand), detected: detected.test },
      run: { confirmed: confirmedCommand(profile?.runCommand), detected: detected.run },
    },
    deepPacks: PACKS.filter((p) => p.id !== "core" && p.appliesTo(d)).map((p) => p.id),
    notes,
  };
}

/** Saves the owner-confirmed commands into himaya.md (only keys that aren't set yet). */
/** Writes a file without ever following a link: creates it exclusively, or rewrites a real file in place. */
function writeNoFollow(file: string, text: string, create: boolean): void {
  const flags = create
    ? fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL
    : fsConstants.O_WRONLY | fsConstants.O_TRUNC | fsConstants.O_NOFOLLOW;
  const fd = openSync(file, flags, 0o644);
  try {
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
}

/** Saves the owner-confirmed commands into himaya.md (only keys that aren't set yet). */
export function saveCommands(
  root: string,
  cmds: { test?: readonly string[]; run?: readonly string[] },
): string[] {
  const dir = resolve(root);
  if (!lstatSync(dir).isDirectory()) throw new Error("Not a folder.");
  const file = join(dir, PROFILE_FILE);
  const lines: string[] = [];
  if (cmds.test?.length) lines.push(`test: ${JSON.stringify(showCommand(cmds.test))}`);
  if (cmds.run?.length) lines.push(`run: ${JSON.stringify(showCommand(cmds.run))}`);
  if (!lines.length) return [];
  let st: ReturnType<typeof lstatSync> | null;
  try {
    st = lstatSync(file);
  } catch {
    st = null;
  }
  if (st && !st.isFile())
    throw new Error("himaya.md isn't a plain file (it may be a link); Himaya won't write to it.");
  if (!st) {
    writeNoFollow(file, `# About this app\n\n\`\`\`yaml\n${lines.join("\n")}\n\`\`\`\n`, true);
    return lines;
  }
  const text = readFileSync(file, "utf8");
  const { yaml } = splitProfile(text);
  if (yaml === null) {
    writeNoFollow(file, `${text.trimEnd()}\n\n\`\`\`yaml\n${lines.join("\n")}\n\`\`\`\n`, false);
    return lines;
  }
  const keyOf = (l: string) => l.slice(0, l.indexOf(":"));
  const missing = lines.filter((l) => !new RegExp(`^${keyOf(l)}:`, "m").test(yaml));
  if (!missing.length) return [];
  // Splice by position: never pass user text through String.replace patterns ($&, $\`, $').
  const at = text.indexOf(yaml);
  const updated =
    text.slice(0, at) + `${yaml.trimEnd()}\n${missing.join("\n")}\n` + text.slice(at + yaml.length);
  writeNoFollow(file, updated, false);
  return missing;
}

export function mapToText(m: ProjectMap): string {
  const out: string[] = [];
  out.push(
    `Himaya map: ${m.languages.map((l) => `${l.name} (${l.files})`).join(", ") || "no source files found"}`,
  );
  if (m.frameworks.length) out.push(`Frameworks: ${m.frameworks.join(", ")}`);
  out.push(`Manifests: ${m.manifests.map((x) => x.path).join(", ") || "none"}`);
  out.push(`Entry points (${m.entryPoints.length}):`);
  for (const e of m.entryPoints.slice(0, 60)) {
    out.push(
      `  ${[e.method, e.path ?? e.name ?? e.kind].filter(Boolean).join(" ")}  ${e.file}:${e.line}  [${e.kind}${e.framework ? `, ${e.framework}` : ""}]`,
    );
  }
  if (m.entryPoints.length > 60) out.push(`  … and ${m.entryPoints.length - 60} more (see --json)`);
  out.push(
    `Data stores: ${m.dataStores.map((s) => `${s.kind} (${s.paths.length})`).join(", ") || "none found"}`,
  );
  for (const k of ["test", "run"] as const) {
    const c = m.commands[k];
    const shown = c.confirmed
      ? `${showCommand(c.confirmed)} (confirmed in himaya.md)`
      : c.detected[0]
        ? `${showCommand(c.detected[0].argv)} (detected from ${c.detected[0].why}; not confirmed yet)`
        : "not found";
    out.push(`${k === "test" ? "Tests" : "Start the app"}: ${shown}`);
  }
  out.push(
    `Deep mode: ${m.deepPacks.length ? m.deepPacks.join(", ") : "no pack applies; universal mode only"}`,
  );
  out.push("Nothing was run: the map only reads files.");
  return out.join("\n") + "\n";
}
