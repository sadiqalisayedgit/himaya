/**
 * `himaya init` (ROADMAP M10, AGENT.md, ARCHITECTURE: Prevention and Deployment gate).
 *
 * Sets Himaya up in a project: pins it as an exact devDependency, installs the skill, adds the
 * AGENTS.md section, writes himaya.md from five questions (in a terminal) with promises the owner
 * confirms, and, only after a yes, the security rules and Himaya Guard. `--ci` adds the workflow and
 * CODEOWNERS. Every change is planned first: if any part must be refused (a link, an unreadable
 * settings file, a missing yes), nothing is written. Files are created, appended to, or left alone
 * with a message; the only files rewritten in place are package.json (the himaya pin) and Himaya's
 * own skill, each with a message saying so. Running it twice changes nothing.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stringify } from "yaml";
import { isRecord, parseJson, parseJsonc } from "../engine/configs.js";
import { noLinks } from "../engine/links.js";
import { isExactVersion, shipped } from "../engine/shipped.js";

export { shipped };
import { PROFILE_FILE, parseProfile, type Profile } from "../engine/profile.js";
import { createContext } from "../engine/scan.js";
import { BUILDERS } from "../copy/platforms.js";
import { readBack } from "../promises/readback.js";
import type { PromiseSpec } from "../promises/schema.js";
import {
  GUARD_COMMAND,
  GUARD_MATCHER,
  STOP_COMMAND,
  hasCommand,
  hasGuard,
} from "../guard/install.js";
import { ensureReportsIgnored } from "../history/report.js";
import {
  RULES_FILE,
  RULES_IMPORT,
  ruleList,
  securityRules,
  type RulesFor,
} from "../rules/security-rules.js";
import { CODEOWNERS_PATHS, isGithubUser } from "../ci/codeowners.js";
import { CODEOWNERS_HEADER, WORKFLOW, WORKFLOW_FILE, codeownersLines } from "../ci/workflow.js";
import { INIT_TEXT, QUESTIONS, SUGGESTION } from "../copy/init.js";
import { INIT_CI_TEXT } from "../copy/ci.js";
import { VERSION } from "../version.js";

export type InitIO = {
  /** A person is at a terminal to answer questions. */
  interactive: boolean;
  ask(question: string): Promise<string>;
  say(text: string): void;
};

export type InitOptions = {
  /** The owner already agreed to every offer asked for (rules, Guard). */
  yes: boolean;
  /** Offer the security rules / Guard even without a terminal (they still need a yes). */
  rules: boolean;
  guard: boolean;
  ci: boolean;
  owner?: string;
};

export const SKILL_PATH = ".claude/skills/himaya/SKILL.md";
export const AGENTS_FILE = "AGENTS.md";
export const AGENTS_HEADING = "## Himaya security checks";
export const RULES_HEADING = "### Security rules (from Himaya)";
const SETTINGS = ".claude/settings.json";

/**
 * Adds Guard's two entries (the edit gate on PreToolUse, the done gate on Stop) to a settings
 * object; returns false when both were already there.
 */
export function addGuardEntry(settings: Record<string, unknown>): boolean {
  const hooks = isRecord(settings.hooks) ? settings.hooks : {};
  if (hasGuard(hooks)) return false;
  const pre: unknown[] = Array.isArray(hooks.PreToolUse) ? hooks.PreToolUse : [];
  const stop: unknown[] = Array.isArray(hooks.Stop) ? hooks.Stop : [];
  if (!hasCommand(pre, GUARD_COMMAND))
    pre.push({ matcher: GUARD_MATCHER, hooks: [{ type: "command", command: GUARD_COMMAND }] });
  if (!hasCommand(stop, STOP_COMMAND))
    stop.push({ hooks: [{ type: "command", command: STOP_COMMAND }] });
  settings.hooks = { ...hooks, PreToolUse: pre, Stop: stop };
  return true;
}

/** Whether package.json pins himaya to an exact version in devDependencies (AGENT-01). */
export function pinned(folder: string): boolean {
  const path = join(folder, "package.json");
  if (!existsSync(path)) return false;
  const parsed = parseJson(readFileSync(path, "utf8"));
  const dev = parsed.ok && isRecord(parsed.value) ? parsed.value.devDependencies : undefined;
  const v = isRecord(dev) ? dev.himaya : undefined;
  return typeof v === "string" && isExactVersion(v);
}

class Refused extends Error {}

type Write = { path: string; content: string; message: string };

const read = (root: string, rel: string): string | null => {
  const abs = join(root, rel);
  return existsSync(abs) && lstatSync(abs).isFile() ? readFileSync(abs, "utf8") : null;
};

const withNewline = (text: string) => (text && !text.endsWith("\n") ? `${text}\n` : text);

const yesAnswer = (a: string, fallback: boolean) =>
  a.trim() === "" ? fallback : /^y(es)?$/i.test(a.trim());

/** The pin: devDependencies.himaya set to this exact version, keeping the file's indentation. */
function pinWrite(root: string, out: string[]): Write | null {
  const text = read(root, "package.json");
  if (text === null) {
    out.push(INIT_TEXT.noPackageJson);
    return null;
  }
  const parsed = parseJson(text);
  if (!parsed.ok || !isRecord(parsed.value)) {
    out.push(INIT_TEXT.badPackageJson);
    return null;
  }
  const pkg = parsed.value;
  const dev = isRecord(pkg.devDependencies) ? pkg.devDependencies : {};
  const before = typeof dev.himaya === "string" ? dev.himaya : null;
  if (before === VERSION) {
    out.push(INIT_TEXT.pinSame(VERSION));
    return null;
  }
  pkg.devDependencies = { ...dev, himaya: VERSION };
  const indent = /^(\s+)"/m.exec(text)?.[1] ?? "  ";
  return {
    path: "package.json",
    content: JSON.stringify(pkg, null, indent.includes("\t") ? "\t" : indent.length) + "\n",
    message: INIT_TEXT.pinned(VERSION, before),
  };
}

function skillWrite(root: string, out: string[]): Write | null {
  const skill = shipped("skill/SKILL.md");
  const now = read(root, SKILL_PATH);
  if (now === skill) {
    out.push(INIT_TEXT.skillSame);
    return null;
  }
  if (now !== null && !/^---\r?\nname: himaya\r?\n/.test(now)) {
    out.push(INIT_TEXT.skillOther);
    return null;
  }
  return {
    path: SKILL_PATH,
    content: skill,
    message: now === null ? INIT_TEXT.skillWritten : INIT_TEXT.skillUpdated,
  };
}

/** The rules block inside the AGENTS.md section. */
const rulesBlock = (f: RulesFor) => `${RULES_HEADING}\n\n${ruleList(f)}\n`;

/** AGENTS.md: the section appended (with the rules when they were accepted), never anything replaced. */
function agentsWrite(root: string, rules: RulesFor | null, out: string[]): Write | null {
  const section = shipped("AGENTS.section.md");
  const now = read(root, AGENTS_FILE);
  if (now === null)
    return {
      path: AGENTS_FILE,
      content: section + (rules ? `\n${rulesBlock(rules)}` : ""),
      message: INIT_TEXT.agentsCreated,
    };
  const at = now.indexOf(AGENTS_HEADING);
  if (at === -1)
    return {
      path: AGENTS_FILE,
      content: `${withNewline(now)}\n${section}${rules ? `\n${rulesBlock(rules)}` : ""}`,
      message: INIT_TEXT.agentsAppended,
    };
  if (!rules || now.includes(RULES_HEADING)) {
    out.push(INIT_TEXT.agentsSame);
    return null;
  }
  // The rules go at the end of Himaya's section: before the next heading of the same level.
  const next = now.slice(at + AGENTS_HEADING.length).search(/^## /m);
  const end = next === -1 ? now.length : at + AGENTS_HEADING.length + next;
  const head = withNewline(now.slice(0, end));
  return {
    path: AGENTS_FILE,
    content: `${head}\n${rulesBlock(rules)}${end < now.length ? `\n${now.slice(end)}` : ""}`,
    message: INIT_TEXT.rulesWritten,
  };
}

function rulesWrites(root: string, f: RulesFor, out: string[]): Write[] {
  const text = securityRules(f);
  const now = read(root, RULES_FILE);
  if (now !== null && now !== text) {
    out.push(INIT_TEXT.rulesOther);
    return [];
  }
  const writes: Write[] = [];
  if (now === null)
    writes.push({ path: RULES_FILE, content: text, message: INIT_TEXT.rulesWritten });
  if (!noLinks(root, "CLAUDE.md")) {
    out.push(INIT_TEXT.claudeLinked);
    return writes;
  }
  const claude = read(root, "CLAUDE.md");
  if (claude === null)
    writes.push({
      path: "CLAUDE.md",
      content: `${RULES_IMPORT}\n`,
      message: INIT_TEXT.claudeCreated,
    });
  else if (!claude.split(/\r?\n/).some((l) => l.trim() === RULES_IMPORT))
    writes.push({
      path: "CLAUDE.md",
      content: `${withNewline(claude)}\n${RULES_IMPORT}\n`,
      message: INIT_TEXT.claudeAppended,
    });
  if (!writes.length) out.push(INIT_TEXT.rulesSame);
  return writes;
}

/** The settings file with Guard added, or a refusal (link, unreadable, comments). */
function guardWrite(root: string, out: string[]): Write | null {
  if (!noLinks(root, SETTINGS)) throw new Refused(INIT_TEXT.settingsLink);
  const text = read(root, SETTINGS);
  let settings: Record<string, unknown> = {};
  if (text !== null) {
    const parsed = parseJsonc(text);
    if (!parsed.ok || !isRecord(parsed.value)) throw new Refused(INIT_TEXT.settingsBroken);
    if (!parseJson(text).ok)
      throw new Refused(INIT_TEXT.settingsComments(GUARD_MATCHER, GUARD_COMMAND));
    settings = parsed.value;
  }
  if (!addGuardEntry(settings)) {
    out.push(INIT_TEXT.guardSame);
    return null;
  }
  return {
    path: SETTINGS,
    content: JSON.stringify(settings, null, 2) + "\n",
    message: INIT_TEXT.guardWritten(GUARD_MATCHER, GUARD_COMMAND, STOP_COMMAND),
  };
}

function ciWrites(root: string, owner: string, out: string[]): Write[] {
  const writes: Write[] = [];
  const workflow = read(root, WORKFLOW_FILE);
  if (workflow === null)
    writes.push({ path: WORKFLOW_FILE, content: WORKFLOW, message: INIT_CI_TEXT.workflowWritten });
  else out.push(workflow === WORKFLOW ? INIT_CI_TEXT.workflowSame : INIT_CI_TEXT.workflowDiffers);
  const path = CODEOWNERS_PATHS.find((p) => read(root, p) !== null) ?? CODEOWNERS_PATHS[0];
  const now = read(root, path) ?? "";
  const have = new Set(now.split(/\r?\n/).map((l) => l.trim()));
  const missing = codeownersLines(owner, path).filter((l) => !have.has(l));
  if (!missing.length) out.push(INIT_CI_TEXT.codeownersSame(path));
  else
    writes.push({
      path,
      content: `${withNewline(now)}${now ? "\n" : ""}${CODEOWNERS_HEADER}\n${missing.join("\n")}\n`,
      message: INIT_CI_TEXT.codeownersWritten(path, owner, missing.length),
    });
  return writes;
}

/** Tables a signed-in user owns (a column pointing at auth.users, or user_id / owner_id). */
async function ownedTables(root: string): Promise<{ table: string; owner: string }[]> {
  const { ctx, dispose } = createContext(root, { online: false, checks: [] });
  try {
    const schema = await ctx.schema();
    if (!schema) return [];
    const out: { table: string; owner: string }[] = [];
    for (const t of schema.tables) {
      if (t.schema !== "public") continue;
      const fk = t.foreignKeys.find(
        (k) => k.refSchema === "auth" && k.refTable === "users" && k.columns.length === 1,
      )?.columns[0];
      const named = t.columns.find((c) => c.name === "user_id" || c.name === "owner_id")?.name;
      const owner = fk ?? named;
      if (owner && owner !== "id") out.push({ table: t.name, owner });
    }
    return out.sort((a, b) => a.table.localeCompare(b.table));
  } finally {
    await dispose();
  }
}

type Answers = { yaml: Record<string, unknown>; description: string };

const ROLE = /^[a-z][a-z0-9_-]{0,30}$/;
function rolesFrom(text: string): string[] {
  return [
    ...new Set(
      text
        .toLowerCase()
        .split(/,|\band\b|\/|;|\bor\b/)
        .map((w) => w.trim().replace(/\s+/g, "_"))
        .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w))
        .filter((w) => ROLE.test(w)),
    ),
  ].slice(0, 8);
}

/** The five questions (AGENT.md rule 1), turned into a profile the owner confirms. */
async function askProfile(
  owned: { table: string; owner: string }[],
  io: InitIO,
): Promise<Answers | null> {
  const what = (await io.ask(QUESTIONS.what)).trim();
  const roles = rolesFrom(await io.ask(QUESTIONS.who));
  const pay = (await io.ask(QUESTIONS.pay)).trim().toLowerCase();
  const ai = yesAnswer(await io.ask(QUESTIONS.ai), false);
  const builder = (await io.ask(QUESTIONS.builder)).trim().toLowerCase();
  const handles: string[] = [];
  const takesPayments = pay !== "" && !/^no?$|^none$/.test(pay);
  if (takesPayments) handles.push("payments");
  if (roles.length) handles.push("personal-data", "logins");
  if (ai) handles.push("ai");
  const yaml: Record<string, unknown> = {
    handles,
    ...(pay === "razorpay" || pay === "stripe" ? { payments: pay } : {}),
    ...((BUILDERS as readonly string[]).includes(builder) ? { builder } : {}),
    repo: "private",
    roles,
    sensitive_tables: owned.map((o) => o.table),
  };
  io.say(`\n${stringify(yaml).trimEnd()}\n`);
  if (!yesAnswer(await io.ask(QUESTIONS.looksRight), true)) return null;
  return { yaml, description: what };
}

/** Up to five promises the engine can check here, each saved only after a yes. */
async function askPromises(
  owned: { table: string; owner: string }[],
  io: InitIO,
): Promise<Record<string, unknown>[]> {
  const offers: { entry: Record<string, unknown>; spec: PromiseSpec }[] = owned
    .slice(0, 4)
    .map(({ table, owner }) => ({
      entry: {
        id: `${table.replace(/_/g, "-")}-private`,
        says: SUGGESTION.ownRows(table),
        kind: "own-rows",
        table,
        owner,
      },
      spec: { id: `${table}-private`, kind: "own-rows", table, owner: { column: owner } },
    }));
  offers.push({
    entry: { id: "no-secrets", says: SUGGESTION.noSecrets, kind: "no-secrets-in-browser" },
    spec: { id: "no-secrets", kind: "no-secrets-in-browser" },
  });
  io.say(INIT_TEXT.suggestHeader);
  const saved: Record<string, unknown>[] = [];
  for (const o of offers) {
    io.say(INIT_TEXT.youSaid(String(o.entry.says)));
    io.say(INIT_TEXT.willCheck(readBack(o.spec)));
    if (yesAnswer(await io.ask(QUESTIONS.promise), false)) saved.push(o.entry);
  }
  return saved;
}

function profileText(a: Answers, promises: Record<string, unknown>[]): string {
  const yaml = { ...a.yaml, promises };
  return `# About this app\n\n${a.description || "(Describe your app here.)"}\n\n\`\`\`yaml\n${stringify(yaml, { lineWidth: 0 })}\`\`\`\n`;
}

/** Which tagged rules apply: from what the project uses and what its profile says it handles. */
async function rulesFor(root: string, profile: Profile | null): Promise<RulesFor> {
  const { ctx, dispose } = createContext(root, { online: false, checks: [] });
  const d = ctx.discovered;
  const p = profile ?? ctx.profile;
  await dispose();
  return {
    payments: d.razorpay || d.stripe || p.handles.includes("payments"),
    ai: d.aiSdks.length > 0 || p.handles.includes("ai"),
    supabase: d.supabase.present,
  };
}

export async function runInit(root: string, opts: InitOptions, io: InitIO): Promise<number> {
  const out: string[] = [];
  try {
    // Which offers to make: in a terminal, both; otherwise only the ones asked for, with a yes.
    const offerRules = io.interactive || opts.rules;
    const offerGuard = io.interactive || opts.guard;
    if (!io.interactive && !opts.yes && (opts.rules || opts.guard)) {
      // Show the rules first, so the agent can put them in front of the owner before asking.
      if (opts.rules)
        io.say(`${INIT_TEXT.rulesShow}\n\n${securityRules(await rulesFor(root, null))}`);
      throw new Refused(
        INIT_TEXT.needsYes(
          opts.rules && opts.guard
            ? "the security rules and Guard"
            : opts.guard
              ? "Guard"
              : "the security rules",
        ),
      );
    }
    let owner = opts.owner?.replace(/^@/, "");
    if (opts.ci && owner === undefined) {
      if (!io.interactive) throw new Refused(INIT_CI_TEXT.needOwner);
      owner = (await io.ask(INIT_CI_TEXT.askOwner)).trim().replace(/^@/, "");
    }
    if (opts.ci && (owner === undefined || !isGithubUser(owner)))
      throw new Refused(INIT_CI_TEXT.badOwner(owner ?? ""));

    const writes: Write[] = [];
    const add = (w: Write | null) => {
      if (w) writes.push(w);
    };
    add(pinWrite(root, out));
    add(skillWrite(root, out));

    // The profile: kept as it is, or from the five questions in a terminal.
    const hadProfile = read(root, PROFILE_FILE) !== null;
    let profile = hadProfile ? parseProfile(read(root, PROFILE_FILE) ?? "") : null;
    if (hadProfile) out.push(INIT_TEXT.profileKept);
    else if (io.interactive) {
      const owned = await ownedTables(root);
      const answers = await askProfile(owned, io);
      if (answers) {
        const promises = await askPromises(owned, io);
        const text = profileText(answers, promises);
        writes.push({
          path: PROFILE_FILE,
          content: text,
          message:
            INIT_TEXT.profileWritten +
            (promises.length ? ` ${INIT_TEXT.promisesSaved(promises.length)}` : ""),
        });
        profile = parseProfile(text);
      } else out.push(INIT_TEXT.profileNotWritten);
    } else out.push(INIT_TEXT.profileLater);

    // The security rules, tailored to the project, after the owner has seen them.
    let rules: RulesFor | null = null;
    if (offerRules) {
      const f = await rulesFor(root, profile);
      io.say(`${INIT_TEXT.rulesShow}\n\n${securityRules(f)}`);
      if (opts.yes || yesAnswer(await io.ask(QUESTIONS.rules), false)) rules = f;
      else out.push(INIT_TEXT.rulesSkipped);
    }
    if (rules) {
      const r = rulesWrites(root, rules, out);
      // A different rules file of the owner's own stays theirs: nothing is copied anywhere.
      if (out.includes(INIT_TEXT.rulesOther)) rules = null;
      writes.push(...r);
    }
    add(agentsWrite(root, rules, out));

    if (offerGuard) {
      if (opts.yes || yesAnswer(await io.ask(QUESTIONS.guard), false)) {
        add(guardWrite(root, out));
        const pinNow = writes.some((w) => w.path === "package.json") || pinned(root);
        if (!pinNow) out.push(INIT_TEXT.pinFirst);
      } else out.push(INIT_TEXT.guardSkipped);
    }
    if (opts.ci && owner) writes.push(...ciWrites(root, owner, out));

    // Nothing goes through a link; any refusal stops everything before the first write.
    for (const w of writes) if (!noLinks(root, w.path)) throw new Refused(INIT_TEXT.linked(w.path));
    if (!noLinks(root, ".gitignore")) throw new Refused(INIT_TEXT.linked(".gitignore"));

    const merged = new Map<string, Write>();
    for (const w of writes) {
      const before = merged.get(w.path);
      // Two changes to one file (AGENTS.md section and rules): the later one already holds both.
      merged.set(w.path, before ? { ...w, message: `${before.message} ${w.message}` } : w);
    }
    const said = new Set<string>();
    for (const w of merged.values()) {
      if (read(root, w.path) === w.content) continue;
      mkdirSync(dirname(join(root, w.path)), { recursive: true });
      writeFileSync(join(root, w.path), w.content);
      said.add(w.message);
    }
    const gitignore = read(root, ".gitignore") ?? "";
    if (!/^\/?\.himaya\/reports\/?$/m.test(gitignore) && ensureReportsIgnored(root))
      said.add(INIT_TEXT.reportsIgnored);
    for (const m of said) io.say(m);
    for (const m of out) io.say(m);
    if (!said.size) io.say(INIT_TEXT.nothing);
    if (opts.ci && owner) io.say(INIT_CI_TEXT.branchProtection);
    io.say(INIT_TEXT.tripwires);
    return 0;
  } catch (e) {
    if (e instanceof Refused) {
      io.say(e.message);
      return 1;
    }
    throw e;
  }
}
