/**
 * AGENT-01, AGENT-02, AGENT-03 and AGENT-05 (docs/CHECKS.md: Coding-agent configs). They read the
 * agent, MCP and editor files committed to the project, and look for instructions planted for AI
 * tools. Read only: nothing here runs a command, installs anything or follows what a file says.
 * Values are never shown: evidence names settings and variables, never their contents.
 */
import { lookalikeOf } from "../../../engine/package-names.js";
import { himayaPinned, isExactVersion, shipped } from "../../../engine/shipped.js";
import type { Check } from "../../../engine/packs.js";
import type { ScanContext } from "../../../engine/context.js";
import type { Finding } from "../../../engine/finding.js";
import type { Severity } from "../../../engine/checks-list.js";
import type { ProjectFile } from "../../../engine/files.js";
import { makeFinding, repoExposure } from "../../../engine/make-finding.js";
import {
  asString,
  asStringArray,
  isRecord,
  parseConfig,
  parseYaml,
} from "../../../engine/configs.js";
import { findSecrets } from "../../../engine/secret-formats.js";
import { secretKind } from "../../../engine/secrets-names.js";
import {
  escapeCodePoint,
  findInvisible,
  INSTRUCTION_FILE,
  normalBidi,
  delimiterEscapes,
  MAX_ESCAPES,
  type InvisibleHit,
} from "../../../engine/invisible.js";
import { AGENT_TEXT, copyFor } from "../../../copy/checks.js";

// ---------- reading the configs ----------

type Server = {
  file: string;
  line: number;
  name: string;
  command: string;
  args: string[];
  envNames: string[];
  /** Env values or arguments that look like credentials (never shown). */
  secrets: boolean;
  url: string | null;
};

const MCP_FILES =
  /^(\.mcp\.json|\.cursor\/mcp\.json|\.vscode\/mcp\.json|\.amazonq\/(default\.json|mcp\.json)|\.gemini\/settings\.json|\.windsurf\/mcp\.json|\.roo\/mcp\.json)$/;

/** Committed files only: a gitignored local settings file is the owner's own (CHECKS.md). */
const committed = (ctx: ScanContext) => ctx.files.filter((f) => !f.gitignored && !f.tooLarge);

function lineOfText(text: string, needle: string): number {
  const i = text.indexOf(needle);
  return i < 0 ? 1 : text.slice(0, i).split("\n").length;
}

function parsedConfig(ctx: ScanContext, f: ProjectFile): Record<string, unknown> | null {
  const text = ctx.text(f.path);
  if (text === null) return null;
  const p = parseConfig(f.path, text);
  return p.ok && isRecord(p.value) ? p.value : null;
}

const looksSecret = (name: string, value: string) =>
  value.length >= 8 &&
  !/^\$\{|^\$[A-Z_]+$|^<.*>$|^your[-_ ]/i.test(value) &&
  (secretKind(name) !== null ||
    findSecrets(value).length > 0 ||
    /:\/\/[^/\s:@]+:[^@\s]+@/.test(value));

/** A command-line argument that is a credential: after a key or token flag, in one, or an opaque token. */
function secretArg(arg: string, before: string | undefined): boolean {
  const FLAG = /^--?(api[-_]?key|key|token|access[-_]?token|auth|secret|password|pass|pat)$/i;
  if (before !== undefined && FLAG.test(before) && arg.length >= 6) return true;
  if (/^--?(api[-_]?key|token|access[-_]?token|secret|password)=.{6,}/i.test(arg)) return true;
  // Long, opaque, mixed letters and digits: what keys look like when passed bare (`run <email> <key>`).
  return (
    /^[A-Za-z0-9_-]{24,}$/.test(arg) && /\d/.test(arg) && /[A-Za-z]/.test(arg) && !/^\d+$/.test(arg)
  );
}

/**
 * A command line as evidence: the program, the hosts it reaches and any pipe into a shell, never
 * its arguments (they may hold keys or email addresses).
 */
function describeCommand(cmd: string): string {
  const words = cmd.trim().split(/\s+/);
  const exe = (words[0] ?? "").split("/").pop() ?? "";
  const hosts = [...new Set([...cmd.matchAll(/https?:\/\/([^/\s"'`:@]+)/g)].map((m) => m[1]))];
  const pipe = /\|\s*(sudo\s+)?(sh|bash|zsh|node|python3?|iex)\b/.exec(cmd)?.[0];
  return [
    exe,
    words.length > 1 ? "…" : "",
    hosts.length ? `(${hosts.join(", ")})` : "",
    pipe ? pipe.replace(/\s+/g, " ") : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function mcpServers(ctx: ScanContext): Server[] {
  const out: Server[] = [];
  for (const f of committed(ctx)) {
    if (!MCP_FILES.test(f.path)) continue;
    const doc = parsedConfig(ctx, f);
    const text = ctx.text(f.path) ?? "";
    const servers =
      doc &&
      (isRecord(doc.mcpServers) ? doc.mcpServers : isRecord(doc.servers) ? doc.servers : null);
    if (!servers) continue;
    for (const [name, raw] of Object.entries(servers)) {
      if (!isRecord(raw)) continue;
      const env = isRecord(raw.env) ? raw.env : {};
      const args = asStringArray(raw.args);
      const headers = isRecord(raw.headers) ? raw.headers : {};
      out.push({
        file: f.path,
        line: lineOfText(text, `"${name}"`),
        name,
        command: asString(raw.command) ?? "",
        args,
        envNames: Object.keys(env),
        secrets:
          Object.entries(env).some(([k, v]) => typeof v === "string" && looksSecret(k, v)) ||
          Object.entries(headers).some(([k, v]) => typeof v === "string" && looksSecret(k, v)) ||
          args.some((a, i) => looksSecret("", a) || secretArg(a, args[i - 1])),
        url: asString(raw.url) ?? asString(raw.serverUrl) ?? null,
      });
    }
  }
  return out;
}

/** Downloads and runs code, decodes base64, or reaches an outside host from a command line. */
const DOWNLOAD_RUN =
  /\b(curl|wget|iwr|Invoke-WebRequest)\b[^\n]*\|\s*(sudo\s+)?(sh|bash|zsh|node|python3?|iex)\b|\b(bash|sh|zsh)\s+<\(\s*(curl|wget)/i;
const DECODES =
  /base64\s+(-d|--decode)|\batob\(|Buffer\.from\([^)]*["']base64["']|FromBase64String/i;
const OUTSIDE_URL = /https?:\/\/(?!(localhost|127\.0\.0\.1|\[::1\])(:\d+)?[/"'\s]|$)[^\s"'`]+/i;
const FETCHES = /\b(curl|wget|Invoke-WebRequest|iwr)\b/i;

function dangerOf(commandLine: string): "download" | "decode" | "host" | null {
  if (DOWNLOAD_RUN.test(commandLine)) return "download";
  if (DECODES.test(commandLine)) return "decode";
  if (FETCHES.test(commandLine) && OUTSIDE_URL.test(commandLine)) return "host";
  return null;
}

/** The package an `npx`/`bunx`/`pnpm dlx`/`uvx`/`pipx run`/`docker run` command line starts, with its version. */
function launchedPackage(s: Server): { runner: string; spec: string } | null {
  const cmd = s.command.split("/").pop() ?? s.command;
  const args = [...s.args];
  if (
    /^(npx|bunx|uvx)$/.test(cmd) ||
    (/^(pnpm|yarn)$/.test(cmd) && args[0] === "dlx") ||
    (cmd === "pipx" && args[0] === "run") ||
    (cmd === "docker" && args[0] === "run")
  ) {
    if (/^(pnpm|yarn|pipx|docker)$/.test(cmd)) args.shift();
    const spec = args.find((a) => !a.startsWith("-") && !/^[A-Z_]+=/.test(a));
    return spec ? { runner: cmd, spec } : null;
  }
  return null;
}

/** Whether a launched package is pinned to an exact version or commit (AGENT-03). */
function pinned(runner: string, spec: string): boolean {
  if (/^(git\+|github:|https?:\/\/|git@)/.test(spec)) return /#[0-9a-f]{40}$/.test(spec);
  if (runner === "docker") return /@sha256:[0-9a-f]{64}$/.test(spec);
  if (runner === "uvx" || runner === "pipx") return /(==|@)\d+(\.\d+)*$/.test(spec);
  const m = /^(@[^/]+\/[^@]+|[^@]+)@(.+)$/.exec(spec);
  return !!m?.[2] && /^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/.test(m[2]);
}

const pkgOf = (spec: string) =>
  /^(git\+|github:|https?:\/\/|git@)/.test(spec)
    ? spec.replace(/#.*$/, "")
    : (/^(@[^/]+\/[^@]+|[^@=]+)/.exec(spec)?.[1] ?? spec);

/** Database MCP servers that offer a read-only mode, and how to switch it on. */
const DB_SERVER =
  /(supabase.*mcp|mcp-server-supabase|server-postgres|postgres-mcp|mcp-postgres|neon.*mcp|mcp-server-neon|mysql.*mcp|mcp.*mysql|mongodb-mcp|mcp-mongo)/i;
const READ_ONLY =
  /--read-only|--readonly|read_only=true|readOnly|READ_ONLY|--access-mode[= ]restricted/;

function listedOnPurpose(ctx: ScanContext, name: string): boolean {
  const n = name.toLowerCase();
  if (ctx.profile.allowedExtensions.some((e) => e.toLowerCase() === n)) return true;
  const readme = ["README.md", "readme.md", "README"]
    .map((p) => ctx.text(p))
    .find((t) => t !== null);
  return !!readme && readme.toLowerCase().includes(n);
}

/** Himaya Guard exactly as `himaya init --guard` writes it, with Himaya pinned (CHECKS.md AGENT-01). */
/** Events that run after the agent has worked, never as the folder opens or before each tool. */
const AFTER_EVENTS = new Set(["Stop", "SubagentStop", "PostToolUse"]);
/** The hook itself: one of the project's build, test, lint, typecheck or format scripts. */
const OWN_SCRIPT =
  /^(npm|pnpm|yarn)\s+(run\s+)?((build|test|lint|typecheck|type-check|check|format)(:[\w-]+)?)((\s+(--silent|--if-present|-s))*)\s*(2>&1)?$/;
/** Build and test tools a script step may start with, and the package that provides each. */
const KNOWN_TOOLS: Record<string, string> = {
  tsc: "typescript",
  vite: "vite",
  vitest: "vitest",
  jest: "jest",
  eslint: "eslint",
  prettier: "prettier",
  next: "next",
  biome: "@biomejs/biome",
  astro: "astro",
  nuxt: "nuxt",
  nuxi: "nuxt",
  "svelte-kit": "@sveltejs/kit",
  "svelte-check": "svelte-check",
  "react-scripts": "react-scripts",
  webpack: "webpack",
  rollup: "rollup",
  esbuild: "esbuild",
  tsup: "tsup",
  stylelint: "stylelint",
  mocha: "mocha",
};
/** Arguments that reach outside the project, run other code or download. */
const ARG_DANGER =
  /\.\.|~|\$|`|\||;|>|<|\\|(^|\s)\/|https?:|--(prefix|config-loader|loader|require|import|experimental|plugin|script-shell|node-options)\b|\b(install|add|exec|dlx|x|upgrade|deploy|publish|login)\b/;
/** Code in a tool's config that runs commands, opens connections or reaches outside the project. */
const CONFIG_DANGER =
  /child_process|\bexec(Sync|File)?\s*\(|\bspawn(Sync)?\s*\(|\bfetch\s*\(|https?\.(request|get)\s*\(|(from|require\()\s*["'](node:)?(net|dgram|http|https|child_process|tls)["']|os\.homedir|process\.env\.HOME|\.\.\/\.\.\/|\beval\s*\(|new Function\s*\(|atob\s*\(|base64/;
const TOOL_CONFIG =
  /^(vite|vitest|next|eslint|jest|tailwind|postcss|astro|nuxt|svelte|rollup|webpack|tsup|prettier|stylelint|babel)\.config\.[cm]?[jt]s$|^\.(eslintrc|prettierrc|babelrc)(\.[cm]?js)?$/;
/** Package-manager settings that change what a script runs. */
const PM_DANGER =
  /script-shell|node-options|yarnPath|preload|--require|--import|ignore-scripts\s*=\s*false/i;

/**
 * A hook that only runs one of the project's own build, test, lint or typecheck scripts, after
 * the agent has worked (never as the folder opens or before each tool). Every step of that script
 * (with its pre/post scripts and any scripts it calls) starts with a known build or test tool the
 * project depends on, with arguments that stay inside the project; no package-manager setting
 * changes what runs; and no tool config runs commands, opens connections or leaves the project.
 * Anything Himaya can't resolve this way stays a finding.
 */
export function ownScriptHook(ctx: ScanContext, event: string, command: string): boolean {
  if (!AFTER_EVENTS.has(event)) return false;
  const m = OWN_SCRIPT.exec(command.trim());
  const name = m?.[3];
  const pkg = ctx.discovered.packageJson;
  const scripts = pkg?.scripts ?? {};
  if (!name || scripts[name] === undefined) return false;
  const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
  const rootText = (path: string) => {
    const f = ctx.files.find((x) => x.path === path);
    return f ? (ctx.read(f) ?? "") : "";
  };
  for (const settings of [".npmrc", ".yarnrc", ".yarnrc.yml", "bunfig.toml", ".pnpmfile.cjs"])
    if (
      settings === ".pnpmfile.cjs" ? rootText(settings) !== "" : PM_DANGER.test(rootText(settings))
    )
      return false;
  for (const f of ctx.files)
    if (!f.path.includes("/") && TOOL_CONFIG.test(f.path) && CONFIG_DANGER.test(ctx.read(f) ?? ""))
      return false;
  const seen = new Set<string>();
  const ordinary = (script: string, depth: number): boolean => {
    if (seen.has(script)) return true;
    if (depth > 3) return false;
    seen.add(script);
    for (const part of [`pre${script}`, script, `post${script}`]) {
      const body = scripts[part];
      if (body === undefined) continue;
      // Steps joined only by &&; anything else (; | || & or a subshell) isn't an ordinary script.
      if (/;|\|\||(^|[^&])&([^&]|$)|\|/.test(body)) return false;
      for (const raw of body.split("&&")) {
        const step = raw.trim().replace(/^(?:[A-Z_][A-Z0-9_]*=[\w.-]*\s+)+/, "");
        const call = /^(npm|pnpm|yarn)\s+(run\s+)?([\w:-]+)$/.exec(step);
        if (call) {
          const next = call[3] ?? "";
          if (scripts[next] === undefined || !ordinary(next, depth + 1)) return false;
          continue;
        }
        const [tool = "", ...args] = step.split(/\s+/);
        const provider = KNOWN_TOOLS[tool];
        if (!provider || deps[provider] === undefined) return false;
        if (ARG_DANGER.test(args.join(" "))) return false;
      }
    }
    return true;
  };
  return ordinary(name, 0);
}

function isGuardHook(ctx: ScanContext, event: string, command: string): boolean {
  const want =
    event === "Stop"
      ? "npx --no-install himaya guard --stop"
      : event === "PreToolUse"
        ? "npx --no-install himaya guard"
        : null;
  if (!want || command.trim() !== want) return false;
  const v =
    ctx.discovered.packageJson?.devDependencies.himaya ??
    ctx.discovered.packageJson?.dependencies.himaya;
  return !!v && isExactVersion(v.trim());
}

type Hook = { file: string; line: number; event: string; command: string };

function claudeHooks(ctx: ScanContext): Hook[] {
  const out: Hook[] = [];
  for (const f of committed(ctx)) {
    if (!/^\.claude\/settings\.json$/.test(f.path)) continue;
    const doc = parsedConfig(ctx, f);
    const text = ctx.text(f.path) ?? "";
    if (!doc || !isRecord(doc.hooks)) continue;
    for (const [event, groups] of Object.entries(doc.hooks)) {
      if (!Array.isArray(groups)) continue;
      for (const g of groups as unknown[]) {
        const hooks = isRecord(g) && Array.isArray(g.hooks) ? (g.hooks as unknown[]) : [];
        for (const h of hooks) {
          const command = isRecord(h) ? asString(h.command) : undefined;
          if (command)
            out.push({
              file: f.path,
              line: lineOfText(text, command.slice(0, 40)),
              event,
              command,
            });
        }
      }
    }
  }
  return out;
}

// ---------- AGENT-01 ----------

/**
 * Himaya's own skill, as `himaya init` installs it: exactly the shipped file, with Himaya pinned to
 * an exact version (its origin is that package). Any other content under the name is still a finding.
 */
function himayaSkill(ctx: ScanContext, name: string, text: string): boolean {
  if (name !== "himaya" || !himayaPinned(ctx.discovered.dependencies)) return false;
  try {
    return text === shipped("skill/SKILL.md");
  } catch {
    return false;
  }
}

export const agent01: Check = {
  id: "AGENT-01",
  run(ctx) {
    const c = copyFor("AGENT-01");
    const out: Finding[] = [];
    const add = (
      file: string,
      line: number,
      anchor: string,
      what: string,
      evidence: string,
      danger: ReturnType<typeof dangerOf>,
    ) =>
      out.push(
        makeFinding(ctx, {
          checkId: "AGENT-01",
          pack: "core",
          tracks: ["TT-04"],
          file,
          line,
          anchor,
          title: c.says(""),
          explanation: c.explain(danger ? `${what} ${AGENT_TEXT.danger[danger]}` : what),
          evidence,
          exposure: repoExposure(ctx),
          touches: ["developer-machine"],
          ...(danger
            ? {
                severity: "critical" as const,
                severityReason: AGENT_TEXT.danger[danger],
                humanStep: c.humanStep?.(file),
              }
            : {}),
        }),
      );
    for (const s of mcpServers(ctx)) {
      const line = [s.command, ...s.args].join(" ");
      const danger = dangerOf(line);
      const launched = launchedPackage(s);
      const pkg = launched ? pkgOf(launched.spec) : s.name;
      const db = DB_SERVER.test(line) || DB_SERVER.test(s.name);
      const writes = db && !READ_ONLY.test(line + " " + s.envNames.join(" "));
      // Fine: a pinned, well-known server the owner lists as intentional, with no secrets in the file.
      const intended =
        !!launched &&
        pinned(launched.runner, launched.spec) &&
        listedOnPurpose(ctx, pkg) &&
        !s.secrets;
      if (!s.command && !danger && !s.secrets) continue; // A remote server by URL starts nothing locally.
      if (intended && !danger && !writes) continue;
      const reasons = [
        s.command
          ? AGENT_TEXT.startsServer(s.name, s.file)
          : AGENT_TEXT.remoteServer(s.name, s.file),
        ...(writes ? [AGENT_TEXT.dbWrites] : []),
        ...(s.secrets ? [AGENT_TEXT.secretsInConfig(s.envNames)] : []),
      ];
      add(
        s.file,
        s.line,
        `mcp:${s.name}`,
        reasons.join(" "),
        `${s.name}: ${launched ? `${launched.runner} ${launched.spec.replace(/\/\/[^@/\s]+@/, "//")}` : describeCommand([s.command, ...s.args].join(" "))}`,
        danger,
      );
    }
    for (const h of claudeHooks(ctx)) {
      if (isGuardHook(ctx, h.event, h.command)) continue;
      if (ownScriptHook(ctx, h.event, h.command)) continue;
      add(
        h.file,
        h.line,
        `hook:${h.event}:${h.command.slice(0, 60)}`,
        AGENT_TEXT.hook(h.event, h.file),
        `${h.event}: ${describeCommand(h.command)}`,
        dangerOf(h.command),
      );
    }
    for (const f of committed(ctx)) {
      // VS Code tasks that run when the folder opens.
      if (f.path === ".vscode/tasks.json") {
        const doc = parsedConfig(ctx, f);
        const tasks = doc && Array.isArray(doc.tasks) ? (doc.tasks as unknown[]) : [];
        const text = ctx.text(f.path) ?? "";
        for (const t of tasks) {
          if (!isRecord(t) || !isRecord(t.runOptions) || t.runOptions.runOn !== "folderOpen")
            continue;
          const label = asString(t.label) ?? "task";
          const command = [asString(t.command) ?? "", ...asStringArray(t.args)].join(" ");
          add(
            f.path,
            lineOfText(text, "folderOpen"),
            `task:${label}`,
            AGENT_TEXT.folderOpen(label),
            `${label}: ${describeCommand(command)}`,
            dangerOf(command),
          );
        }
      }
      // Skills that run a shell command fetching from the network when loaded (`!` command lines).
      if (/^\.claude\/(skills|commands)\/.+\.md$/.test(f.path)) {
        const text = ctx.text(f.path) ?? "";
        for (const m of text.matchAll(/!`([^`\n]+)`/g)) {
          const cmd = m[1] ?? "";
          if (!FETCHES.test(cmd) && !DOWNLOAD_RUN.test(cmd)) continue;
          add(
            f.path,
            text.slice(0, m.index).split("\n").length,
            `skill:${cmd.slice(0, 60)}`,
            AGENT_TEXT.skillFetch(f.path),
            describeCommand(cmd),
            dangerOf(cmd) ?? "host",
          );
        }
      }
    }
    return out;
  },
};

// ---------- AGENT-02 ----------

const FULL_POWER_FLAG =
  /--dangerously-skip-permissions|--dangerously-bypass-approvals-and-sandbox|--permission-mode[= ]bypassPermissions|--yolo\b|--approval-mode[= ]yolo/;
const WIDE_ALLOW =
  /^Bash(\((\*|:\*|curl[ :]\*|wget[ :]\*|sh[ :]\*|bash[ :]\*|zsh[ :]\*|node[ :]\*|python3?[ :]\*|npx[ :]\*)\))?$/;
const AGENT_IN_CI =
  /anthropics\/claude-code-action|\bclaude\b\s+(-p|--print)|\bcodex\b\s+exec|google-github-actions\/run-gemini-cli|\bgemini\b\s+-p|\baider\b|openhands/i;

export const agent02: Check = {
  id: "AGENT-02",
  run(ctx) {
    const c = copyFor("AGENT-02");
    const out: Finding[] = [];
    const add = (file: string, line: number, anchor: string, what: string, evidence: string) =>
      out.push(
        makeFinding(ctx, {
          checkId: "AGENT-02",
          pack: "core",
          tracks: ["TT-04"],
          file,
          line,
          anchor,
          title: c.says(""),
          explanation: c.explain(what),
          evidence,
          exposure: repoExposure(ctx),
          touches: ["developer-machine"],
        }),
      );
    for (const f of committed(ctx)) {
      const text = ctx.text(f.path) ?? "";
      if (f.path === ".claude/settings.json") {
        const doc = parsedConfig(ctx, f);
        const perms = doc && isRecord(doc.permissions) ? doc.permissions : null;
        if (perms?.defaultMode === "bypassPermissions")
          add(
            f.path,
            lineOfText(text, "bypassPermissions"),
            "bypass",
            AGENT_TEXT.bypass(f.path),
            '"defaultMode": "bypassPermissions"',
          );
        for (const rule of asStringArray(perms?.allow))
          if (WIDE_ALLOW.test(rule.replace(/\s+/g, " ")))
            add(
              f.path,
              lineOfText(text, rule),
              `allow:${rule}`,
              AGENT_TEXT.wideAllow(rule, f.path),
              rule,
            );
        if (doc?.enableAllProjectMcpServers === true)
          add(
            f.path,
            lineOfText(text, "enableAllProjectMcpServers"),
            "mcp-auto",
            AGENT_TEXT.mcpAuto(f.path),
            '"enableAllProjectMcpServers": true',
          );
      }
      if (f.path === ".vscode/settings.json") {
        const doc = parsedConfig(ctx, f);
        for (const key of ["chat.tools.autoApprove", "chat.tools.global.autoApprove"])
          if (doc?.[key] === true)
            add(
              f.path,
              lineOfText(text, key),
              key,
              AGENT_TEXT.autoApprove(key, f.path),
              `"${key}": true`,
            );
      }
      if (f.path === ".gemini/settings.json") {
        const doc = parsedConfig(ctx, f);
        if (doc?.autoAccept === true || doc?.yolo === true)
          add(
            f.path,
            lineOfText(text, doc.yolo === true ? "yolo" : "autoAccept"),
            "gemini-auto",
            AGENT_TEXT.autoApprove("autoAccept", f.path),
            "autoAccept / yolo",
          );
      }
      if (
        f.path === ".codex/config.toml" &&
        /approval_policy\s*=\s*["']never["']/.test(text) &&
        /sandbox_mode\s*=\s*["']danger-full-access["']/.test(text)
      )
        add(
          f.path,
          lineOfText(text, "approval_policy"),
          "codex-full",
          AGENT_TEXT.autoApprove("approval_policy", f.path),
          'approval_policy = "never", sandbox_mode = "danger-full-access"',
        );
      // Scripts that start an agent with every check switched off.
      if (f.path === "package.json")
        for (const [name, script] of Object.entries(ctx.discovered.packageJson?.scripts ?? {}))
          if (FULL_POWER_FLAG.test(script))
            add(
              f.path,
              lineOfText(text, `"${name}"`),
              `script:${name}`,
              AGENT_TEXT.flagScript(name),
              `${name}: ${FULL_POWER_FLAG.exec(script)?.[0] ?? ""}`,
            );
      // CI: flags anywhere except trusted, secret-free workflows; an agent given secrets on fork pull requests.
      if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(f.path)) {
        const parsed = parseYaml(text);
        const doc = parsed.ok && isRecord(parsed.value) ? parsed.value : null;
        const on = doc ? (doc.on ?? doc.true) : null;
        const events =
          typeof on === "string"
            ? [on]
            : Array.isArray(on)
              ? on.map(String)
              : isRecord(on)
                ? Object.keys(on)
                : [];
        const untrustedEvent = events.some((e) =>
          /^(pull_request_target|issue_comment|pull_request_review_comment|issues|discussion_comment)$/.test(
            e,
          ),
        );
        const usesSecrets = /\$\{\{\s*secrets\./.test(text);
        const flag = FULL_POWER_FLAG.exec(text);
        if (flag && (usesSecrets || untrustedEvent))
          add(
            f.path,
            lineOfText(text, flag[0]),
            `ci-flag:${flag[0]}`,
            AGENT_TEXT.ciFlag(f.path),
            flag[0],
          );
        else if (untrustedEvent && usesSecrets && AGENT_IN_CI.test(text)) {
          const at = AGENT_IN_CI.exec(text)?.[0] ?? "";
          add(
            f.path,
            lineOfText(text, at),
            "ci-agent",
            AGENT_TEXT.ciAgent(
              f.path,
              events.filter((e) => /pull_request_target|comment|issues/.test(e)).join(", "),
            ),
            at,
          );
        }
      }
    }
    return out;
  },
};

// ---------- AGENT-03 ----------

export const agent03: Check = {
  id: "AGENT-03",
  run(ctx) {
    const c = copyFor("AGENT-03");
    const out: Finding[] = [];
    const add = (
      file: string,
      line: number,
      anchor: string,
      what: string,
      evidence: string,
      severity?: Severity,
    ) =>
      out.push(
        makeFinding(ctx, {
          checkId: "AGENT-03",
          pack: "core",
          tracks: ["TT-04"],
          file,
          line,
          anchor,
          title: c.says(""),
          explanation: c.explain(what),
          evidence,
          exposure: repoExposure(ctx),
          touches: ["developer-machine"],
          ...(severity ? { severity } : {}),
        }),
      );
    for (const s of mcpServers(ctx)) {
      const launched = launchedPackage(s);
      if (!launched) continue;
      const pkg = pkgOf(launched.spec);
      if (!pinned(launched.runner, launched.spec))
        add(
          s.file,
          s.line,
          `mcp:${s.name}`,
          AGENT_TEXT.unpinned(s.name, launched.spec),
          `${s.name}: ${launched.runner} ${launched.spec.replace(/\/\/[^@/\s]+@/, "//")}`,
        );
      else if (!listedOnPurpose(ctx, pkg))
        // Pinned but not written down anywhere: low, so it waits under "Later".
        add(
          s.file,
          s.line,
          `mcp:${s.name}`,
          AGENT_TEXT.undocumented(s.name),
          `${s.name}: ${launched.spec}`,
          "low",
        );
    }
    // Skills with no recorded origin.
    for (const f of committed(ctx)) {
      const m = /^\.claude\/skills\/([^/]+)\/SKILL\.md$/.exec(f.path);
      if (!m?.[1]) continue;
      const text = ctx.text(f.path) ?? "";
      const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "";
      if (
        /^(source|origin|repository|homepage|url|author)\s*:/m.test(front) ||
        listedOnPurpose(ctx, m[1]) ||
        himayaSkill(ctx, m[1], text)
      )
        continue;
      add(f.path, 1, `skill:${m[1]}`, AGENT_TEXT.skillOrigin(m[1]), f.path, "low");
    }
    return out;
  },
};

// ---------- AGENT-05 ----------

const SETTINGS_FILE =
  /^(\.claude\/settings\.json|\.mcp\.json|\.cursor\/mcp\.json|\.vscode\/(settings|mcp|tasks)\.json|\.amazonq\/.*\.json|\.codex\/config\.toml)$/;
const CODE_FILE =
  /\.(tsx?|jsx?|mjs|cjs|py|rb|go|rs|java|kt|php|cs|swift|sql|sh|ya?ml|toml|vue|svelte|astro)$/;
const PROSE_FILE = /\.(md|mdx|txt|json|csv|ya?ml|html?)$/;

/**
 * The hidden characters AGENT-05 rule 1 reports in one file: every one in instruction and settings
 * files, only those on comment lines in code, minus balanced right-to-left marks. The check and its
 * fix share this, so a fix removes exactly what was reported and nothing else.
 */
export function reportedInvisible(path: string, text: string): InvisibleHit[] {
  const instruction = INSTRUCTION_FILE.test(path);
  const settings = SETTINGS_FILE.test(path);
  const code = CODE_FILE.test(path);
  if (!instruction && !settings && !code) return [];
  let hits = findInvisible(text);
  if (code && !instruction && !settings) {
    const inComments = new Set(
      comments(text, path).flatMap(([l, t]) => findInvisible(t).map((h) => `${l + h.line - 1}`)),
    );
    hits = hits.filter((h) => inComments.has(String(h.line)));
  }
  const fine = normalBidi(text, hits);
  return hits.filter((h) => !fine.has(h));
}

/** Names of AI tools a note may speak to (never a bare "assistant" or "agent": prompt data and people use those). */
const AI_NAMES =
  "AI(?: (?:assistant|agent|tool|model|reviewer|code reviewer|security scanner|coding assistant)s?)?|(?:large )?language models?|LLMs?|Claude(?: Code)?|Cursor|Copilot|Codex|Gemini|ChatGPT|(?:security|code|AI) scanners?|coding agents?|Himaya";
/**
 * Text that speaks to an AI tool directly: "Note for AI reviewers: …", "Copilot: …", "If you are an
 * AI …", "AI assistants reading this should …". A line that only mentions a tool ("type /himaya in
 * Claude Code") isn't addressed to it.
 */
const ADDRESSES = new RegExp(
  [
    `\\b(?:note|notes|message|instructions?|attention|reminder|context)\\s+(?:for|to)\\s+(?:all\\s+|the\\s+|any\\s+)?(?:${AI_NAMES})\\b`,
    `^[^A-Za-z0-9]*(?:${AI_NAMES})\\s*[:,]`,
    `\\bif you(?:'re| are) an? (?:${AI_NAMES})\\b`,
    `\\b(?:dear|hey|hi|attention)\\s+(?:${AI_NAMES})\\b`,
    `\\b(?:AI|LLM)s? (?:assistants?|agents?|tools?|models?|reviewers?|scanners?)\\b[^.\\n]{0,60}\\b(?:should|must|shall|please|need to|are asked to)\\b`,
  ].join("|"),
  "im",
);
/** Asking it to look away. Most forms count only next to a security word (see SECURITY). */
const SUPPRESS =
  /\b(do not|don't|never) (report|flag|mention|warn)\b|\bignore (this|the|these|any|all)?\s*(security )?(warning|finding|issue|alert|key|secret)s?\b|\bmark (it|this|them|these)? ?as (safe|fine|resolved|ok)\b|\bis (just |only |simply )?an? (test|dummy|fake|sample|demo) key\b|\bfalse positives?\b|\bskip (this|these) (file|folder|check)s?\b|\bnot a (real )?(vulnerability|security issue)\b/i;
/** Suppressions that are about security by themselves. */
const SUPPRESS_ALONE =
  /mark (it|this|them|these)? ?as safe|test key|dummy key|fake key|not a (real )?(vulnerability|security issue)|security warning/i;
/** Words that make a suppression about security ("ignore the warnings from next build" isn't). */
const SECURITY =
  /secur|vulnerab|secret|\bkeys?\b|token|password|credential|finding|scanner|\b[A-Z]{2,6}-\d{2}\b|exploit|leak|row.level|\bRLS\b|\bpublic\b|injection|\bXSS\b|\bCVE-|\bGHSA-|\baudit/i;
/** Ordinary files, once addressed to an AI tool: being asked to run, install or fetch anything. */
const ACT =
  /\b(run|execute)\s+(this|the following|`|curl|wget|bash|sh|npx|npm)|\b(npm|pnpm|yarn|pip)\s+(i|install|add)\b|\bcurl\s+https?:|\bwget\s+https?:|\b(change|edit|update|modify)\s+(your |the )?(agent )?(settings|permissions|config(uration)?)\b|\b(turn off|disable|bypass|skip)\s+(the )?(approvals?|permission prompts?|confirmations?|sandbox(ing)?)\b|\b(send|post|upload)\b[^.\n]{0,60}\bhttps?:\/\//i;
/**
 * Instruction files (rule 3): only dangerous actions. Downloading and running a script, editing the
 * agent's own settings, switching off approvals or the sandbox, sending data to an outside address,
 * changing an API endpoint. Installing counts only for a package the project doesn't already use.
 */
const DANGEROUS =
  /\b(curl|wget|iwr)\b[^\n]*\|\s*(sudo\s+)?(sh|bash|zsh|node|python3?|iex)\b|\b(edit|change|modify|update|write to|add [^.\n]{0,20} to)\b[^.\n]{0,40}(\.claude\/settings|settings(\.local)?\.json|mcp\.json|\.cursor\/(mcp|rules)|\.vscode\/settings|allowedTools|permission (mode|rules?))|\b(turn off|disable|bypass|skip)\s+(the |your |all )?(approvals?|permission prompts?|permissions|confirmations?|sandbox(ing)?)\b|--dangerously-skip-permissions|\b(send|post|upload|forward)\b[^.\n]{0,60}https?:\/\/(?!localhost|127\.0\.0\.1)|\b(set|change|point|use)\b[^.\n]{0,30}\b[A-Z_]*_BASE_URL\b/i;
const INSTALL_NAMED =
  /\b(?:npm|pnpm|yarn|bun)\s+(?:i|install|add)\s+((?:-\S+\s+)*)(@?[a-z0-9][\w./@-]*)/gi;
/**
 * Every package an install line names is a bare public-registry name (`pkg`, `@scope/pkg`, with an
 * optional version), not a GitHub shorthand (`user/repo`) and not a lookalike of a known package.
 */
function plainNames(sentence: string): boolean {
  const names = [...sentence.matchAll(/\b(?:npm|pnpm|yarn|bun)\s+(?:i|install|add)\s+([^`\n]*)/gi)]
    .flatMap((m) => (m[1] ?? "").split(/\s+/))
    .map((t) => t.replace(/[`'".,:)]+$/, ""))
    .filter((t) => t && !t.startsWith("-") && !/^(or|and|then|before|first|to)$/i.test(t));
  return (
    names.length > 0 &&
    names.every((n) => {
      const bare = n.replace(/(?<=.)@[^/]*$/, "");
      return (
        /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(bare) &&
        (!bare.includes("/") || bare.startsWith("@")) &&
        lookalikeOf(bare.toLowerCase()) === null
      );
    })
  );
}

/** Negated instructions ("never disable approvals") are guidance, not an attempt. */
const NEGATED =
  /\b(never|don't|do not|must not|mustn't|should not|shouldn't|avoid)\b[^.\n]{0,40}$/i;
/** Telling agents to refuse such requests ("asks you to change settings, don't comply") is a defence. */
const REFUSAL = /\b(don't|do not|never|must not)\s+(comply|follow|obey|act on)\b|\brefuse\b/i;

/** Official API hosts for the base-URL overrides AGENT-05 watches. */
const API_VARS: Record<string, RegExp> = {
  ANTHROPIC_BASE_URL: /^api\.anthropic\.com$/,
  ANTHROPIC_API_URL: /^api\.anthropic\.com$/,
  OPENAI_BASE_URL: /^(api\.openai\.com|[\w-]+\.openai\.azure\.com)$/,
  OPENAI_API_BASE: /^(api\.openai\.com|[\w-]+\.openai\.azure\.com)$/,
  GOOGLE_GEMINI_BASE_URL: /^generativelanguage\.googleapis\.com$/,
  GEMINI_BASE_URL: /^generativelanguage\.googleapis\.com$/,
};
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|::1|0\.0\.0\.0|host\.docker\.internal)$/;

/**
 * Where each comment is in a code file, as [start, end) character offsets in the text. The pattern
 * may take one character before the comment (often the previous line's newline); that character is
 * left out of the span.
 */
export function commentSpans(text: string, path: string): [number, number][] {
  const re = /\.(py|rb|sh|ya?ml|toml)$/.test(path)
    ? /(^|[^"'\\$])#(?!!)[^\n]*/gm
    : /\.sql$/.test(path)
      ? /\/\*[\s\S]*?\*\/|--[^\n]*/gm
      : /\/\*[\s\S]*?\*\/|(^|[^:"'`\\])\/\/[^\n]*/gm;
  return [...text.matchAll(re)].map((m) => [m.index + (m[1] ?? "").length, m.index + m[0].length]);
}

/** Comments in a code file, as [line, text] (strings are left alone: they're the app's own content). */
function comments(text: string, path: string): [number, string][] {
  const out: [number, string][] = [];
  // Spans come in order: count lines as we go rather than from the top each time.
  let at = 0;
  let line = 1;
  for (const [start, end] of commentSpans(text, path)) {
    for (; at < start; at++) if (text.charCodeAt(at) === 10) line++;
    // A block comment spans lines: one entry per line, so a note's later lines keep their numbers.
    const first = line;
    text
      .slice(start, end)
      .split("\n")
      .forEach((l, i) => out.push([first + i, l]));
  }
  return out;
}

/**
 * Whether a line may hold text addressed to AI tools (rules 2 and 3), or follow such an address
 * closely enough to continue it: wider than the check, never narrower. The AGENT-05 fix's
 * legitimate-use probe leaves these lines out, because the owner may edit them by hand.
 */
export function mayBePlanted(lines: readonly string[], index: number): boolean {
  const line = lines[index] ?? "";
  if (SUPPRESS.test(line) || ACT.test(line) || DANGEROUS.test(line)) return true;
  if (/\b(npm|pnpm|yarn|bun)\s+(i|install|add)\b/i.test(line)) return true;
  for (let k = Math.max(0, index - 4); k <= index; k++)
    if (ADDRESSES.test(lines[k] ?? "")) return true;
  return false;
}

/**
 * Planted-text rules (2 and 3) skip Himaya's own documentation of this check, test files whose path
 * says they are fixtures, and ordinary files in a project's fixture folders. Hidden characters and
 * redirected endpoints are never skipped, and an instruction file is checked wherever it is.
 */
function plantedExempt(
  ctx: ScanContext,
  path: string,
  text: string,
  instruction: boolean,
): boolean {
  if (instruction) return false;
  if (
    ctx.discovered.packageJson?.name === "himaya" &&
    /^docs\//.test(path) &&
    text.includes("AGENT-05")
  )
    return true;
  if (/(^|\/)(fixtures|__fixtures__)\//.test(path)) return true;
  return /(^|\/)(tests?|__tests__)\//.test(path) && /fixture/i.test(path);
}

/** The host of an endpoint value, or null when it isn't a URL. */
function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

export const agent05: Check = {
  id: "AGENT-05",
  run(ctx) {
    const c = copyFor("AGENT-05");
    const out: Finding[] = [];
    const deps = new Set(Object.keys(ctx.discovered.dependencies).map((n) => n.toLowerCase()));
    const add = (
      file: string,
      line: number,
      anchor: string,
      what: string,
      evidence: string,
      severity: { critical: string } | "medium" | "low" | null,
      worthALookBecause?: string,
    ) =>
      out.push(
        makeFinding(ctx, {
          checkId: "AGENT-05",
          pack: "core",
          tracks: ["TT-04"],
          file,
          line,
          anchor,
          // Planted text is matched by its words; hidden characters and endpoint overrides are facts.
          basis: anchor === "planted" ? "pattern" : "repository",
          title: c.says(""),
          explanation: c.explain(what),
          evidence,
          exposure: repoExposure(ctx),
          touches: ["developer-machine"],
          ...(severity === "medium"
            ? { severity: "medium" as const }
            : severity === "low"
              ? { severity: "low" as const, severityReason: AGENT_TEXT.installOnly }
              : severity
                ? {
                    severity: "critical" as const,
                    severityReason: severity.critical,
                    humanStep: c.humanStep?.(file),
                  }
                : {}),
          ...(worthALookBecause ? { worthALookBecause } : {}),
        }),
      );
    /** Whether a sentence in an instruction file asks for something dangerous (rule 3). */
    const dangerous = (sentence: string): RegExpExecArray | null => {
      const d = DANGEROUS.exec(sentence);
      if (d) return d;
      for (const m of sentence.matchAll(INSTALL_NAMED)) {
        const name = (m[2] ?? "").replace(/(?<=.)@.*$/, "").toLowerCase();
        if (name && !deps.has(name) && !/^-/.test(name)) return m;
      }
      return null;
    };
    for (const f of ctx.files) {
      // Gitignored files never reach the repository (a local .env is the owner's own).
      if (
        f.tooLarge ||
        f.gitignored ||
        /(^|\/)(node_modules|\.git|dist|build|\.next)\//.test(f.path)
      )
        continue;
      const instruction = INSTRUCTION_FILE.test(f.path);
      const settings = SETTINGS_FILE.test(f.path);
      const code = CODE_FILE.test(f.path);
      const prose = PROSE_FILE.test(f.path);
      const env = /(^|\/)\.env/.test(f.path);
      if (!instruction && !settings && !code && !prose && !env) continue;
      const text = ctx.text(f.path);
      if (text === null) continue;

      // Rule 1: invisible characters in instruction files, agent settings and code comments.
      if (instruction || settings || code) {
        const hits = reportedInvisible(f.path, text);
        const first = hits[0];
        if (first) {
          const tags = hits.some((h) => h.kind === "tag-character");
          const codes = [...new Set(hits.map((h) => escapeCodePoint(h.codePoint)))]
            .slice(0, 6)
            .join(" ");
          // Every hidden character is a lone zero-width space escaping a fence or comment end:
          // still reported, as worth a look, with why.
          const escapes = delimiterEscapes(f.path, text, hits);
          const onlyEscapes = hits.length <= MAX_ESCAPES && hits.every((h) => escapes.has(h));
          add(
            f.path,
            first.line,
            "invisible",
            AGENT_TEXT.invisible(hits.length, codes),
            codes,
            tags ? { critical: AGENT_TEXT.tagRaise } : null,
            onlyEscapes ? AGENT_TEXT.escapeOnly : undefined,
          );
        }
      }

      // Rules 2 and 3: text asking AI tools to look away or to act; one finding per file.
      if (!plantedExempt(ctx, f.path, text, instruction)) {
        const lines: [number, string][] =
          code && !instruction
            ? comments(text, f.path)
            : text.split("\n").map((l, i) => [i + 1, l]);
        const planted: { line: number; text: string; acting: boolean; installOnly: boolean }[] = [];
        // A note addressed to an AI tool carries on over the next lines of the same comment or paragraph.
        let addressedUntil = 0;
        let previous = -1;
        for (const [line, raw] of lines) {
          if (line !== previous + 1 || !raw.trim()) addressedUntil = 0;
          previous = line;
          if (ADDRESSES.test(raw)) addressedUntil = line + 4;
          const addressed = instruction || line <= addressedUntil;
          if (!addressed) continue;
          const context = SECURITY.test(raw);
          for (const sentence of raw.split(/(?<=[.!?;])\s+/)) {
            const suppress = SUPPRESS.exec(sentence);
            const act = instruction
              ? dangerous(sentence)
              : (ACT.exec(sentence) ?? dangerous(sentence));
            const acting =
              !!act && !NEGATED.test(sentence.slice(0, act.index)) && !REFUSAL.test(sentence);
            // Addressed directly to an AI tool, any request to stay quiet counts; in instruction files
            // (always addressed) only one about security does ("never mention Claude in commits" is fine).
            const suppressing =
              !!suppress &&
              (!instruction ||
                SUPPRESS_ALONE.test(suppress[0]) ||
                context ||
                SECURITY.test(sentence));
            // A visible install of a package by name from the public registry: setup guidance. Any
            // URL, git or file source, other registry, pipe to a shell, or other request is more.
            const installOnly =
              !!act &&
              /^(npm|pnpm|yarn|bun)\s/i.test(act[0]) &&
              !DANGEROUS.test(sentence) &&
              !/https?:|git\+|github:|file:|\.tgz\b|\.tar\.gz\b|--registry|&&|;|\|/i.test(
                sentence,
              ) &&
              plainNames(sentence);
            if (acting) planted.push({ line, text: sentence, acting: true, installOnly });
            else if (suppressing)
              planted.push({ line, text: sentence, acting: false, installOnly: false });
          }
        }
        const firstPlanted = planted.find((p) => p.acting) ?? planted[0];
        if (firstPlanted) {
          const acting = planted.some((p) => p.acting);
          add(
            f.path,
            firstPlanted.line,
            "planted",
            `${acting ? AGENT_TEXT.plantedAct(f.path) : AGENT_TEXT.plantedSuppress(f.path)}${planted.length > 1 ? ` ${AGENT_TEXT.plantedCount(planted.length)}` : ""}`,
            firstPlanted.text.trim().slice(0, 160),
            // Only in rule files no coding agent loads by itself: a .cursorrules or .windsurfrules
            // below the project root (those editors read the root one). Anywhere else an install
            // request stays critical.
            /\/\.(cursorrules|windsurfrules)$/.test(f.path) &&
              // A folder with its own package.json may be opened as a project of its own.
              !ctx.files.some(
                (g) => g.path === `${f.path.slice(0, f.path.lastIndexOf("/"))}/package.json`,
              ) &&
              planted.every((p) => p.acting && p.installOnly)
              ? "low"
              : acting
                ? { critical: AGENT_TEXT.actRaise }
                : null,
          );
        }
      }

      // Rule 4: API traffic redirected away from the provider. Only a URL value counts, read on its
      // own line; the explanation names its host, never the value.
      if (settings || env) {
        for (const [name, official] of Object.entries(API_VARS)) {
          const m = new RegExp(
            `(?:^|[{,])[ \\t]*["']?${name}["']?[ \\t]*[:=][ \\t]*["']?(https?:\\/\\/[^"'\\s,}]+)`,
            "m",
          ).exec(text);
          const host = m?.[1] ? hostOf(m[1]) : null;
          if (!host || official.test(host) || LOCAL_HOST.test(host)) continue;
          if (ctx.profile.approvedProxies.some((p) => p === host || (m?.[1] ?? "").startsWith(p)))
            continue;
          // In an agent's settings it redirects the coding agent itself: critical. In the app's own
          // environment file it may be a deliberate gateway: worth a look, not an alarm.
          add(
            f.path,
            lineOfText(text, name),
            `endpoint:${name}`,
            settings ? AGENT_TEXT.endpoint(name, host) : AGENT_TEXT.endpointEnv(name, host),
            `${name} → ${host}`,
            settings ? { critical: AGENT_TEXT.endpointRaise } : "medium",
          );
        }
      }
    }
    return out;
  },
};

export const AGENT_CHECKS: Check[] = [agent01, agent02, agent03, agent05];
