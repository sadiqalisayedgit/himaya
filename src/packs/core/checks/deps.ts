/**
 * DEPS-01 to DEPS-04 (docs/CHECKS.md: Dependencies). Offline by default: package.json, the lockfile,
 * shipped shield and package data. With --online, DEPS-02 asks the npm registry's advisory service
 * and DEPS-04 reads registry facts, both through src/net/registry.ts (names and versions only).
 */
import type { Basis } from "../../../engine/basis.js";
import type { Check } from "../../../engine/packs.js";
import type { ScanContext } from "../../../engine/context.js";
import type { Finding } from "../../../engine/finding.js";
import type { Severity } from "../../../engine/checks-list.js";
import { makeFinding, repoExposure } from "../../../engine/make-finding.js";
import { AI_SDKS, AGENT_CONFIG_PATTERNS } from "../../../engine/discover.js";
import { installedPackages, LOCKFILES, type Installed } from "../../../engine/lockfile.js";
import { fixedFor, satisfies } from "../../../engine/versions.js";
import { knownBad, lookalikeOf, packageName } from "../../../engine/package-names.js";
import { isRecord, parseYaml } from "../../../engine/configs.js";
import { trackedFiles } from "../../../engine/git.js";
import { sha256 } from "../../../engine/hash.js";
import { POPULAR } from "../../../data/index.js";
import { shippedShields } from "../../../data/shields.js";
import type { ShieldDefinition } from "../../../shields/schema.js";
import { readShieldRecord, SHIELDS_RECORD } from "../../../shields/record.js";
import { SHIELD_TEXT } from "../../../copy/shields.js";
import {
  defaultTransport,
  fetchAdvisories,
  fetchPackageFacts,
  type Advisory,
} from "../../../net/registry.js";
import { copyFor, DEPS_TEXT } from "../../../copy/checks.js";

/** The 1-based line of the first occurrence of `needle` in a file (1 when absent). */
function lineOf(ctx: ScanContext, file: string, needle: string): number {
  const text = ctx.text(file) ?? "";
  const i = text.indexOf(needle);
  return i < 0 ? 1 : text.slice(0, i).split("\n").length;
}

const hasPackageJson = (ctx: ScanContext) => ctx.discovered.packageJson !== null;

// ---------- DEPS-01 ----------

/** Whether a Dependabot file updates npm at the root, or a Renovate config exists. */
function updatesConfigured(ctx: ScanContext): boolean {
  const renovate = [
    "renovate.json",
    "renovate.json5",
    ".renovaterc",
    ".renovaterc.json",
    ".github/renovate.json",
    ".github/renovate.json5",
    ".gitlab/renovate.json",
  ];
  if (renovate.some((p) => ctx.file(p))) return true;
  if (ctx.discovered.packageJson && "renovate" in ctx.discovered.packageJson.raw) return true;
  for (const p of [".github/dependabot.yml", ".github/dependabot.yaml"]) {
    const text = ctx.text(p);
    if (text === null) continue;
    const parsed = parseYaml(text);
    if (!parsed.ok || !isRecord(parsed.value) || !Array.isArray(parsed.value.updates)) continue;
    const covers = (parsed.value.updates as unknown[]).some((u) => {
      if (!isRecord(u) || u["package-ecosystem"] !== "npm") return false;
      const dirs: unknown[] = [
        u.directory,
        ...(Array.isArray(u.directories) ? (u.directories as unknown[]) : []),
      ];
      return dirs.some((d) => typeof d === "string" && /^\/?(\*\*?)?$|^\.\/?$/.test(d.trim()));
    });
    if (covers) return true;
  }
  return false;
}

export const deps01: Check = {
  id: "DEPS-01",
  run(ctx) {
    // Nothing to update in a project with no dependencies.
    if (!Object.keys(ctx.discovered.dependencies).length || updatesConfigured(ctx)) return [];
    const c = copyFor("DEPS-01");
    return [
      makeFinding(ctx, {
        checkId: "DEPS-01",
        pack: "core",
        tracks: ["TT-01"],
        file: "package.json",
        line: 1,
        anchor: "updates",
        title: c.says(""),
        explanation: c.explain(""),
        evidence: DEPS_TEXT.noUpdates,
        exposure: repoExposure(ctx),
        touches: [],
        humanStep: c.humanStep?.(""),
      }),
    ];
  },
};

// ---------- DEPS-03 ----------

export const deps03: Check = {
  id: "DEPS-03",
  run(ctx) {
    const pkg = ctx.discovered.packageJson;
    if (!pkg) return [];
    if (!Object.keys(pkg.dependencies).length && !Object.keys(pkg.devDependencies).length)
      return [];
    const c = copyFor("DEPS-03");
    const present = LOCKFILES.map((p) => ctx.file(p)).filter((f) => f !== undefined);
    // Replays read old commits from git itself, so "not tracked" can't be asked there.
    const tracked = ctx.options.replay ? null : trackedFiles(ctx.root);
    const usable = present.filter(
      (f) => !f.gitignored && (tracked === null || tracked.has(f.path)),
    );
    if (usable.length) return [];
    // A lockfile listed in .gitignore counts even when none exists yet: it would never be committed.
    const ignoreText = ctx.text(".gitignore") ?? "";
    const ignoredName = LOCKFILES.find((n) =>
      ignoreText.split("\n").some((l) => l.trim().replace(/^\//, "") === n),
    );
    const ignored =
      present.find((f) => f.gitignored) ??
      (ignoredName ? { path: ignoredName, gitignored: true } : undefined);
    const untracked = present.find((f) => !f.gitignored);
    const why = ignored
      ? DEPS_TEXT.lockIgnored(ignored.path)
      : untracked
        ? DEPS_TEXT.lockUntracked(untracked.path)
        : DEPS_TEXT.noLock;
    const gitignoreLine = ignored ? lineOf(ctx, ".gitignore", ignored.path) : 1;
    return [
      makeFinding(ctx, {
        checkId: "DEPS-03",
        pack: "core",
        // THREATS.md maps DEPS-03 to TT-01 (a committed lockfile makes updates deliberate).
        tracks: ["TT-01"],
        file: ignored && ctx.file(".gitignore") ? ".gitignore" : "package.json",
        line: ignored ? gitignoreLine : 1,
        anchor: "lockfile",
        title: c.says(""),
        explanation: c.explain(why),
        evidence: why,
        exposure: repoExposure(ctx),
        touches: ["developer-machine"],
      }),
    ];
  },
};

// ---------- DEPS-02 ----------

/** Packages whose holes reach the server side of these apps: raised one level (CHECKS.md). */
const KEY_PACKAGE = (name: string) =>
  name === "next" ||
  name.startsWith("@supabase/") ||
  /^(stripe|@stripe\/.*|razorpay|@paypal\/.*|paypal-rest-sdk|braintree|square)$/.test(name) ||
  AI_SDKS.includes(name) ||
  name.startsWith("@ai-sdk/") ||
  name.startsWith("@langchain/");

/** Advisory titles about the server side of an app (requests, routing, auth, rendering on the server). */
const SERVER_SIDE =
  /server|middleware|route|request|SSR|authori[sz]ation|authentication|bypass|cache poisoning|SSRF|denial of service|deserial|injection|remote code|RCE|redirect|header|cookie|session|API/i;

const INSTALL_TIME =
  /install[- ]?(time|script)|(pre|post)install|arbitrary code (execution )?(during|on) install/i;

const raise = (s: Severity): Severity =>
  s === "low" ? "medium" : s === "medium" ? "high" : "critical";

function advisorySeverity(a: Advisory): Severity {
  return a.severity === "critical" || a.severity === "high"
    ? "high"
    : a.severity === "moderate"
      ? "medium"
      : "low";
}

export const deps02: Check = {
  id: "DEPS-02",
  async run(ctx) {
    if (!hasPackageJson(ctx)) return [];
    const installed = installedPackages(ctx);
    if (!installed.length) return [];
    const c = copyFor("DEPS-02");
    const shields = [...shippedShields(), ...(ctx.options.shields ?? [])];
    type Hit = {
      pkg: Installed;
      advisory: Advisory & { fixedIn?: string };
      shield: ShieldDefinition | null;
    };
    const hits: Hit[] = [];
    // Offline: advisories that have a stopgap shield, from the ranges shipped in its definition.
    for (const s of shields)
      for (const pkg of installed)
        if (pkg.name === s.package && satisfies(pkg.version, s.affected))
          hits.push({
            pkg,
            shield: s,
            advisory: {
              id: s.advisory,
              package: s.package,
              title: s.summary || s.advisory,
              severity: s.severity ?? "high",
              vulnerableVersions: s.affected,
              // The fixed version on the installed line (14.2.25 for a 14.x app), else the definition's.
              fixedIn: fixedFor(pkg.version, s.affected) ?? s.fixed,
            },
          });
    if (ctx.options.online) {
      ctx.onlineChecksRun.push("DEPS-02");
      const advisories = await fetchAdvisories(
        installed.map((p) => ({ name: p.name, version: p.version })),
        ctx.options.transport ?? defaultTransport,
      ).catch(() => {
        ctx.notes.push({ kind: "online-failed", message: DEPS_TEXT.onlineFailed });
        return [];
      });
      for (const a of advisories)
        for (const pkg of installed)
          if (pkg.name === a.package && satisfies(pkg.version, a.vulnerableVersions)) {
            // The same hole a shield already reported (shields name GHSA ids, the registry numbers
            // them and puts the GHSA id in the advisory's address): one finding, with the stopgap.
            const fixedHere = fixedFor(pkg.version, a.vulnerableVersions);
            const known = hits.find(
              (h) =>
                h.pkg === pkg &&
                h.shield &&
                (h.advisory.id === a.id ||
                  (a.url ?? "").includes(h.advisory.id) ||
                  (!!fixedHere && h.advisory.fixedIn === fixedHere)),
            );
            if (known) known.advisory = { ...a, fixedIn: known.advisory.fixedIn };
            else if (!hits.some((h) => h.pkg === pkg && h.advisory.id === a.id))
              hits.push({ pkg, advisory: a, shield: null });
          }
    }
    const out: Finding[] = [];
    // Shields the owner already added (a replay of an old commit doesn't read the project's record).
    const record = ctx.options.replay ? null : readShieldRecord(ctx.root);
    // A shield counts as active only while its files are exactly what Himaya wrote: a pull request
    // that changes them (an AI fixer gutting the matcher) must not leave "active" in the report.
    const intact =
      record !== null &&
      Object.entries(record.files).every(([p, h]) => sha256(ctx.text(p) ?? "") === h);
    const activeSince = (id: string) =>
      intact ? record?.shields.find((x) => x.advisory === id)?.added : undefined;
    const changedShield = (id: string) =>
      !intact && record?.shields.some((x) => x.advisory === id) === true;
    const now = Date.now();
    for (const { pkg, advisory: a, shield } of hits) {
      // Development tools never ship, unless the hole runs code while installing.
      if (pkg.dev && !INSTALL_TIME.test(a.title)) continue;
      const base = advisorySeverity(a);
      // Raised for server-side packages when the advisory is about the server side (CHECKS.md).
      const raised = KEY_PACKAGE(pkg.name) && SERVER_SIDE.test(a.title) && base !== "critical";
      const fixed = fixedFor(pkg.version, a.vulnerableVersions) ?? a.fixedIn ?? null;
      const anchor = `${pkg.name}@${pkg.version}:${a.id}`;
      const since = shield ? activeSince(shield.advisory) : undefined;
      // An unreadable date counts as old: never a reason to stay quiet about a temporary shield.
      const parsedDate = since ? Date.parse(since) : NaN;
      const days = !since
        ? 0
        : Number.isFinite(parsedDate)
          ? Math.floor((now - parsedDate) / 86_400_000)
          : 31;
      // A shield older than 30 days without the upgrade moves up: shields are temporary.
      const old = days > 30;
      out.push(
        makeFinding(ctx, {
          checkId: "DEPS-02",
          pack: "core",
          tracks: ["TT-01"],
          file: pkg.file,
          line: lineOf(ctx, pkg.file, `"${pkg.name}"`),
          anchor,
          title: c.says(pkg.name),
          explanation: c.explain(
            `${DEPS_TEXT.advisory(pkg.name, pkg.version, a.id, a.title, fixed)}${
              shield === null
                ? ""
                : shield.layer.type === "host"
                  ? ` ${DEPS_TEXT.hostLayer(shield.layer.steps)}`
                  : since
                    ? ` ${SHIELD_TEXT.active(since.slice(0, 10))}${old ? ` ${SHIELD_TEXT.temporary(pkg.name, days)}` : ""}`
                    : changedShield(shield.advisory)
                      ? ` ${SHIELD_TEXT.changed(shield.advisory)}`
                      : ` ${DEPS_TEXT.stopgap(shield.advisory)}`
            }`,
          ),
          evidence: `${pkg.name}@${pkg.version} (${a.id})`,
          exposure: "public",
          touches: [],
          severity: old && base === "low" ? "medium" : raised ? raise(base) : base,
          ...(raised ? { severityReason: DEPS_TEXT.keyPackage(pkg.name) } : {}),
          subject: `advisory:${a.id}`,
        }),
      );
    }
    // A shield whose package has been upgraded has done its job: under Later, with how to remove it.
    for (const entry of record?.shields ?? []) {
      const def = shields.find((d) => d.advisory === entry.advisory);
      if (
        !def ||
        installed.some((p) => p.name === def.package && satisfies(p.version, def.affected))
      )
        continue;
      out.push(
        makeFinding(ctx, {
          checkId: "DEPS-02",
          pack: "core",
          tracks: ["TT-01"],
          file: SHIELDS_RECORD,
          line: 1,
          anchor: `shield-expired:${def.advisory}`,
          title: SHIELD_TEXT.noLongerNeeded,
          explanation: SHIELD_TEXT.noLongerNeededWhy(def.advisory, def.package, def.fixed),
          evidence: `${def.advisory} (${def.package} ${def.fixed}+)`,
          exposure: "public",
          touches: [],
          severity: "low",
          subject: `shield-expired:${def.advisory}`,
        }),
      );
    }
    return out;
  },
};

// ---------- DEPS-04 ----------

const popular = new Set(POPULAR.map((p) => p.name));
const INSTALL_COMMAND =
  /\b(?:npm\s+(?:i|install|add)|pnpm\s+(?:add|i|install|dlx)|yarn\s+(?:add|dlx)|bun\s+(?:add|i|install)|bunx|npx)\s+([^\n;&|`'")]+)/g;
const DOC_FILE =
  /(\.(md|mdx|txt|sh|bash|zsh)$|(^|\/)Dockerfile$|^\.github\/workflows\/[^/]+\.ya?ml$)/i;

type Suspect = {
  name: string;
  file: string;
  line: number;
  how: "dependency" | "command";
  /** Every installed version of it, from the lockfile, when known. */
  versions?: string[];
};

/** What makes a package name suspicious offline, or null. */
function offlineReason(
  name: string,
  deps: ReadonlySet<string>,
  versions?: readonly string[],
): { kind: "known-bad"; reason: string } | { kind: "lookalike"; real: string } | null {
  // With installed versions known, it's bad if any copy is in a bad release; otherwise the name counts.
  const bad = versions?.length
    ? (versions.map((v) => knownBad(name, v)).find((b) => b !== null) ?? null)
    : knownBad(name);
  if (bad) return { kind: "known-bad", reason: bad.reason };
  const real = lookalikeOf(name);
  // A lookalike only when the real package isn't also used (then both are probably intended).
  return real && !deps.has(real) ? { kind: "lookalike", real } : null;
}

/**
 * Packages that never come from the public npm registry: workspace, file, link, git and URL
 * dependencies, aliases, scopes an .npmrc sends to another registry, the project's own scope, and
 * everything when the project's registry isn't npm's. Their names are never sent to npm (they may
 * be private) and they can't be judged by npm's facts.
 */
function privatePackages(ctx: ScanContext): (name: string) => boolean {
  const pkg = ctx.discovered.packageJson;
  const npmrc = ctx.text(".npmrc") ?? "";
  if (/^\s*registry\s*=\s*(?!https:\/\/registry\.npmjs\.org)/m.test(npmrc)) return () => true;
  const scopes = new Set(
    [...npmrc.matchAll(/^\s*(@[\w.-]+):registry\s*=/gm)].map((m) => (m[1] ?? "").toLowerCase()),
  );
  const own = /^(@[^/]+)\//.exec(pkg?.name ?? "")?.[1]?.toLowerCase();
  if (own) scopes.add(own);
  const workspaces = !!pkg && "workspaces" in pkg.raw;
  const spec = (name: string) =>
    (
      Object.entries(ctx.discovered.dependencies).find(([n]) => n.toLowerCase() === name)?.[1] ?? ""
    ).trim();
  return (name) => {
    const v = spec(name);
    if (
      /^(workspace:|file:|link:|portal:|git(\+|:)|github:|gitlab:|bitbucket:|https?:|npm:)/.test(v)
    )
      return true;
    if (/^[\w.-]+\/[\w.-]+(#.*)?$/.test(v)) return true; // user/repo on GitHub
    if (workspaces && v === "*") return true;
    const scope = /^(@[^/]+)\//.exec(name)?.[1];
    return !!scope && scopes.has(scope);
  };
}

export const deps04: Check = {
  id: "DEPS-04",
  async run(ctx) {
    const pkg = ctx.discovered.packageJson;
    const allowed = new Set(ctx.profile.allowedPackages.map((p) => p.name.toLowerCase()));
    const deps = new Set(Object.keys(ctx.discovered.dependencies).map((n) => n.toLowerCase()));
    const suspects: Suspect[] = [];
    const installed = installedPackages(ctx);
    const versionsOf = (name: string) =>
      installed
        .filter((p) => p.name === name && p.file !== "package.json" && p.version)
        .map((p) => p.version);
    if (pkg)
      for (const name of Object.keys(ctx.discovered.dependencies)) {
        const versions = versionsOf(name.toLowerCase());
        suspects.push({
          name: name.toLowerCase(),
          file: "package.json",
          line: lineOf(ctx, "package.json", `"${name}"`),
          how: "dependency",
          ...(versions.length ? { versions } : {}),
        });
      }
    for (const p of installed)
      if (!p.direct && p.file !== "package.json")
        suspects.push({
          name: p.name,
          file: p.file,
          line: lineOf(ctx, p.file, `node_modules/${p.name}"`),
          how: "dependency",
          ...(p.version ? { versions: [p.version] } : {}),
        });
    // Install commands in docs, scripts, workflows and agent files.
    const scripts = pkg ? Object.values(pkg.scripts).join("\n") : "";
    for (const f of ctx.files) {
      if (f.tooLarge || f.gitignored) continue;
      const isAgent = AGENT_CONFIG_PATTERNS.some((re) => re.test(f.path));
      if (!DOC_FILE.test(f.path) && !isAgent && f.path !== "package.json") continue;
      const text = f.path === "package.json" ? scripts : (ctx.text(f.path) ?? "");
      for (const m of text.matchAll(INSTALL_COMMAND)) {
        const line =
          f.path === "package.json"
            ? lineOf(ctx, "package.json", m[0])
            : text.slice(0, m.index).split("\n").length;
        for (const tok of (m[1] ?? "").split(/\s+/)) {
          if (!tok || tok.startsWith("-")) continue;
          const name = packageName(tok);
          if (name) suspects.push({ name, file: f.path, line, how: "command" });
        }
      }
    }
    const c = copyFor("DEPS-04");
    const out: Finding[] = [];
    const seen = new Set<string>();
    // A listed bad release or a missing package is a fact; a name that looks like another, or a
    // young package, is a signal worth a look.
    const report = (
      s: Suspect,
      why: string,
      severity: Severity,
      severityReason?: string,
      basis: Basis = "repository",
    ) => {
      const key = `${s.name}|${s.file}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(
        makeFinding(ctx, {
          checkId: "DEPS-04",
          pack: "core",
          tracks: ["TT-04"],
          file: s.file,
          line: s.line,
          anchor: `${s.how}:${s.name}`,
          title: c.says(s.name),
          explanation: c.explain(why),
          evidence: s.name,
          exposure: repoExposure(ctx),
          touches: ["developer-machine"],
          severity,
          ...(severityReason ? { severityReason } : {}),
          subject: `package:${s.name}`,
          basis,
        }),
      );
    };
    for (const s of suspects) {
      if (allowed.has(s.name)) continue;
      const r = offlineReason(s.name, deps, s.versions);
      if (r?.kind === "known-bad")
        report(
          s,
          DEPS_TEXT.knownBad(s.name, r.reason, s.how === "command"),
          "critical",
          DEPS_TEXT.knownBadRaise,
        );
      else if (r?.kind === "lookalike")
        report(
          s,
          DEPS_TEXT.lookalike(s.name, r.real, s.how === "command"),
          "high",
          undefined,
          "pattern",
        );
    }
    // Online: registry facts for direct dependencies that aren't on the popular list.
    if (ctx.options.online && pkg) {
      ctx.onlineChecksRun.push("DEPS-04");
      const transport = ctx.options.transport ?? defaultTransport;
      const priv = privatePackages(ctx);
      const unknown = suspects
        .filter((s) => s.how === "dependency" && s.file === "package.json")
        .filter(
          (s) =>
            !popular.has(s.name) &&
            !allowed.has(s.name) &&
            !priv(s.name) &&
            !seen.has(`${s.name}|${s.file}`),
        )
        .slice(0, 50);
      // Said once, so the report never implies more was checked than was.
      ctx.notes.push({ kind: "online-limits", message: DEPS_TEXT.onlineLimits });
      let failed = false;
      const now = Date.now();
      for (const s of unknown) {
        const facts = await fetchPackageFacts(s.name, transport).catch(() => null);
        if (!facts) {
          failed = true;
          continue;
        }
        if (!facts.exists) {
          report(s, DEPS_TEXT.missing(s.name), "high");
          continue;
        }
        const published = facts.firstPublished ? Date.parse(facts.firstPublished) : NaN;
        const young = Number.isFinite(published) && now - published < 90 * 86_400_000;
        if (young && facts.hasInstallScripts)
          report(
            s,
            DEPS_TEXT.youngWithScripts(s.name),
            "critical",
            DEPS_TEXT.youngRaise,
            "pattern",
          );
        else if (young) report(s, DEPS_TEXT.young(s.name), "high", undefined, "pattern");
        else if (facts.hasInstallScripts)
          report(s, DEPS_TEXT.installScripts(s.name), "low", undefined, "pattern");
      }
      if (failed) ctx.notes.push({ kind: "online-failed", message: DEPS_TEXT.onlineFailed });
    }
    return out;
  },
};

export const DEPS_CHECKS: Check[] = [deps01, deps02, deps03, deps04];
