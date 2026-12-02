/**
 * Reads and validates the app profile, `himaya.md`: a plain-English description followed by a
 * fenced YAML block. Promises are kept raw here and validated strictly in src/promises/schema.ts.
 */
import type { ProjectFile, TextReader } from "./files.js";
import { asString, asStringArray, isRecord, parseYaml } from "./configs.js";
import { FIXED_RULES, GUARD_RULES } from "../guard/rules.js";
import { CHECK_IDS } from "./checks-list.js";
import { oneLine } from "./text.js";
import { BUILDERS, isBuilder } from "../copy/platforms.js";

export type RoleMembership =
  | { table: string; userColumn: string; where?: Record<string, unknown> }
  | { appMetadata: Record<string, unknown> };

export type Reasoned<T> = T & { reason: string };

export type IgnoreEntry = { check: string; reason: string; file?: string; id?: string };

/**
 * The owner's answer to a "Needs your answer" question, keyed by the finding's stable ID. Not
 * intended: the rule is a promise for this finding, and while the finding is there it is Fix now.
 * Intended: it is listed as the owner's decision, with their reason.
 */
export type Answer = {
  id: string;
  check: string;
  intended: boolean;
  reason: string;
  /** Fingerprint of the rule as it was when answered (src/engine/rank.ts: ruleFingerprint). */
  rule?: string;
};

export type Profile = {
  found: boolean;
  file: string | null;
  description: string;
  handles: string[];
  payments?: string;
  builder?: string;
  repo: "public" | "private";
  roles: string[];
  roleMembership: Record<string, RoleMembership>;
  sensitiveTables: string[];
  publicTables: string[];
  publicWriteTables: string[];
  sharedTables: string[];
  multiTenantTables: string[];
  publicBuckets: string[];
  protectedColumns: string[];
  intentionalDefinerFunctions: string[];
  allowedExtensions: string[];
  allowedPackages: Reasoned<{ name: string }>[];
  approvedProxies: string[];
  publicChannels: Reasoned<{ topic: string }>[];
  publicFiles: Reasoned<{ path: string }>[];
  /** AI routes deliberately open to everyone as a demo (AI-01 still needs a rate limit and a usage cap). */
  publicAi: Reasoned<{ route: string }>[];
  accessGate?: Reasoned<{ type: "host" }>;
  intentionallyPublic: boolean;
  returnWindowDays?: number;
  ignore: IgnoreEntry[];
  answers: Answer[];
  guardIgnore: Reasoned<{ rule: string }>[];
  huntDismissed: unknown[];
  approvalRequired: "access-widening" | "any-access-change" | "none";
  watch: Record<string, unknown>;
  /** Owner-confirmed commands for the universal loop (argument text; parsed without a shell). */
  testCommand?: string;
  runCommand?: string;
  /** Raw `budget:` block; read by src/universal/budget.ts. */
  budget: unknown;
  /** Raw promise entries; validated in src/promises/schema.ts. */
  promises: unknown[];
  /** Test values for promise grids, by "table.column"; "{n}" becomes a 4-digit counter. */
  seed: Record<string, string | number | boolean>;
  /** Problems with the profile itself, shown at the top of every report. */
  errors: string[];
  notes: string[];
};

export const PROFILE_FILE = "himaya.md";

const KNOWN_KEYS = new Set([
  "format",
  "seed",
  "handles",
  "payments",
  "builder",
  "repo",
  "roles",
  "role_membership",
  "sensitive_tables",
  "public_tables",
  "public_write_tables",
  "shared_tables",
  "multi_tenant_tables",
  "public_buckets",
  "protected_columns",
  "intentional_definer_functions",
  "allowed_extensions",
  "allowed_packages",
  "approved_proxies",
  "public_channels",
  "public_files",
  "public_ai",
  "access_gate",
  "intentionally_public",
  "return_window_days",
  "ignore",
  "answers",
  "guard_ignore",
  "hunt_dismissed",
  "approval_required",
  "watch",
  "watch_retention_days",
  "watch_learning_days",
  "promises",
  "run",
  "test",
  "budget",
]);

export function emptyProfile(): Profile {
  return {
    found: false,
    file: null,
    description: "",
    handles: [],
    repo: "private",
    roles: [],
    roleMembership: {},
    sensitiveTables: [],
    publicTables: [],
    publicWriteTables: [],
    sharedTables: [],
    multiTenantTables: [],
    publicBuckets: [],
    protectedColumns: [],
    intentionalDefinerFunctions: [],
    allowedExtensions: [],
    allowedPackages: [],
    approvedProxies: [],
    publicChannels: [],
    publicFiles: [],
    publicAi: [],
    intentionallyPublic: false,
    ignore: [],
    answers: [],
    guardIgnore: [],
    huntDismissed: [],
    approvalRequired: "access-widening",
    watch: {},
    promises: [],
    seed: {},
    budget: undefined,
    errors: [],
    notes: [],
  };
}

/** Splits himaya.md into its description and the text of its first fenced YAML block. */
export function splitProfile(markdown: string): {
  description: string;
  yaml: string | null;
  yamlLine: number;
} {
  const match = /^```ya?ml[ \t]*\r?\n([\s\S]*?)^```[ \t]*$/m.exec(markdown);
  if (!match) return { description: markdown.trim(), yaml: null, yamlLine: 0 };
  const before = markdown.slice(0, match.index);
  const yamlLine = before.split("\n").length + 1;
  return { description: before.replace(/^#.*$/m, "").trim(), yaml: match[1] ?? "", yamlLine };
}

function reasoned<K extends string>(
  raw: unknown,
  key: K,
  label: string,
  errors: string[],
): Reasoned<Record<K, string>>[] {
  const out: Reasoned<Record<K, string>>[] = [];
  if (raw === undefined) return out;
  if (!Array.isArray(raw)) {
    errors.push(`${label} must be a list.`);
    return out;
  }
  for (const item of raw) {
    const value = isRecord(item) ? asString(item[key]) : asString(item);
    const reason = isRecord(item) ? asString(item.reason) : undefined;
    if (!value) {
      errors.push(`An entry in ${label} has no ${key}.`);
      continue;
    }
    if (!reason || !reason.trim()) {
      errors.push(`${label} entry "${value}" needs a reason.`);
      continue;
    }
    out.push({ [key]: value, reason } as Reasoned<Record<K, string>>);
  }
  return out;
}

export function parseProfile(markdown: string, file: string | null = PROFILE_FILE): Profile {
  const profile = emptyProfile();
  profile.found = true;
  profile.file = file;
  const { description, yaml } = splitProfile(markdown);
  profile.description = description;
  if (yaml === null) {
    profile.errors.push("himaya.md has no ```yaml block.");
    return profile;
  }
  const parsed = parseYaml(yaml);
  if (!parsed.ok) {
    profile.errors.push(`The YAML block in himaya.md can't be read: ${parsed.error}`);
    return profile;
  }
  const y = parsed.value ?? {};
  if (!isRecord(y)) {
    profile.errors.push("The YAML block in himaya.md must be a set of keys.");
    return profile;
  }
  for (const key of Object.keys(y)) {
    if (!KNOWN_KEYS.has(key)) profile.notes.push(`Unknown key "${key}" in himaya.md was ignored.`);
  }
  const e = profile.errors;

  profile.handles = asStringArray(y.handles);
  profile.payments = asString(y.payments);
  profile.builder = asString(y.builder)?.trim().toLowerCase();
  if (profile.builder !== undefined && !isBuilder(profile.builder)) {
    e.push(`builder must be one of ${BUILDERS.join(", ")}.`);
    delete profile.builder;
  }
  const repo = asString(y.repo);
  if (repo !== undefined && repo !== "public" && repo !== "private")
    e.push('repo must be "public" or "private".');
  profile.repo = repo === "public" ? "public" : "private";
  profile.roles = Array.isArray(y.roles)
    ? asStringArray(y.roles)
    : isRecord(y.roles)
      ? Object.keys(y.roles)
      : [];

  if (isRecord(y.role_membership)) {
    for (const [role, def] of Object.entries(y.role_membership)) {
      if (!isRecord(def)) {
        e.push(`role_membership.${role} must be a set of keys.`);
        continue;
      }
      if (isRecord(def.app_metadata)) {
        profile.roleMembership[role] = { appMetadata: def.app_metadata };
      } else if (asString(def.table) && asString(def.user_column)) {
        profile.roleMembership[role] = {
          table: asString(def.table) ?? "",
          userColumn: asString(def.user_column) ?? "",
          ...(isRecord(def.where) ? { where: def.where } : {}),
        };
      } else {
        e.push(`role_membership.${role} needs either table and user_column, or app_metadata.`);
      }
    }
  }

  profile.sensitiveTables = asStringArray(y.sensitive_tables);
  profile.publicTables = asStringArray(y.public_tables);
  profile.publicWriteTables = asStringArray(y.public_write_tables);
  profile.sharedTables = asStringArray(y.shared_tables);
  profile.multiTenantTables = asStringArray(y.multi_tenant_tables);
  profile.publicBuckets = asStringArray(y.public_buckets);
  profile.protectedColumns = asStringArray(y.protected_columns);
  profile.intentionalDefinerFunctions = asStringArray(y.intentional_definer_functions);
  profile.allowedExtensions = asStringArray(y.allowed_extensions);
  profile.approvedProxies = asStringArray(y.approved_proxies);
  profile.allowedPackages = reasoned(y.allowed_packages, "name", "allowed_packages", e);
  profile.publicChannels = reasoned(y.public_channels, "topic", "public_channels", e);
  profile.publicFiles = reasoned(y.public_files, "path", "public_files", e);
  profile.publicAi = reasoned(y.public_ai, "route", "public_ai", e);
  profile.guardIgnore = reasoned(y.guard_ignore, "rule", "guard_ignore", e).filter((g) => {
    const rule = g.rule.toUpperCase();
    if (!(GUARD_RULES as readonly string[]).includes(rule)) {
      e.push(
        `guard_ignore names "${g.rule}", which isn't a Guard red line (${GUARD_RULES.join(", ")}).`,
      );
      return false;
    }
    if (FIXED_RULES.has(rule)) {
      e.push(`guard_ignore can't switch off ${rule}: it protects Himaya's own files.`);
      return false;
    }
    return true;
  });

  if (y.access_gate !== undefined) {
    const gate = isRecord(y.access_gate) ? y.access_gate : { type: y.access_gate };
    const reason = asString(gate.reason);
    if (asString(gate.type) !== "host") e.push('access_gate must be "host".');
    else if (!reason) e.push("access_gate needs a reason.");
    else profile.accessGate = { type: "host", reason };
  }
  profile.intentionallyPublic = y.intentionally_public === true;

  if (y.return_window_days !== undefined) {
    if (typeof y.return_window_days === "number" && y.return_window_days >= 0)
      profile.returnWindowDays = y.return_window_days;
    else e.push("return_window_days must be a number.");
  }

  if (y.ignore !== undefined) {
    if (!Array.isArray(y.ignore)) e.push("ignore must be a list.");
    else
      for (const item of y.ignore) {
        if (!isRecord(item) || !asString(item.check)) {
          e.push("Each ignore entry needs a check.");
          continue;
        }
        const check = (asString(item.check) ?? "").trim().toUpperCase();
        if (!CHECK_IDS.includes(check)) {
          e.push(`The ignore entry for ${oneLine(check, 40)} names a check Himaya doesn't have.`);
          continue;
        }
        const reason = asString(item.reason);
        if (!reason || !reason.trim()) {
          e.push(`The ignore entry for ${check} needs a reason.`);
          continue;
        }
        const entry: IgnoreEntry = { check, reason };
        const f = asString(item.file);
        const id = asString(item.id);
        if (f) entry.file = f;
        if (id) entry.id = id;
        profile.ignore.push(entry);
      }
  }

  if (y.answers !== undefined) {
    if (!Array.isArray(y.answers)) e.push("answers must be a list.");
    else
      for (const item of y.answers) {
        const id = isRecord(item) ? asString(item.id) : undefined;
        const m = id ? /^([A-Z]+-\d{2}):[0-9a-f]{6,}$/.exec(id.trim()) : null;
        const check = m?.[1];
        if (!isRecord(item) || !id || !check || !CHECK_IDS.includes(check)) {
          e.push("Each answer needs the id of the finding it answers (shown in the report).");
          continue;
        }
        if (!check.startsWith("DATA-")) {
          e.push(
            `${oneLine(id, 40)}: answers are only for database questions; use ignore (with a reason) for anything else.`,
          );
          continue;
        }
        if (profile.answers.some((a) => a.id === id.trim())) {
          e.push(`${oneLine(id, 40)} has more than one answer; keep one.`);
          continue;
        }
        if (typeof item.intended !== "boolean") {
          e.push(`The answer for ${oneLine(id, 40)} needs intended: true or intended: false.`);
          continue;
        }
        const reason = asString(item.reason)?.trim() ?? "";
        if (item.intended && !reason) {
          e.push(`The answer for ${oneLine(id, 40)} says it is intended; add a reason.`);
          continue;
        }
        const rule = asString(item.rule)?.trim();
        profile.answers.push({
          id: id.trim(),
          check,
          intended: item.intended,
          reason,
          ...(rule && /^[0-9a-f]{6,64}$/.test(rule) ? { rule } : {}),
        });
      }
  }
  profile.huntDismissed = Array.isArray(y.hunt_dismissed) ? y.hunt_dismissed : [];
  const approval = asString(y.approval_required);
  if (approval === "access-widening" || approval === "any-access-change" || approval === "none") {
    profile.approvalRequired = approval;
  } else if (approval !== undefined) {
    e.push("approval_required must be access-widening, any-access-change or none.");
  }
  profile.watch = isRecord(y.watch) ? y.watch : {};
  const testCmd = asString(y.test);
  const runCmd = asString(y.run);
  if (testCmd) profile.testCommand = testCmd;
  if (runCmd) profile.runCommand = runCmd;
  profile.budget = y.budget;
  if (y.seed !== undefined) {
    if (!isRecord(y.seed)) e.push('seed must map "table.column" to a value.');
    else
      for (const [k, v] of Object.entries(y.seed)) {
        if (!/^[A-Za-z_]\w*\.[A-Za-z_]\w*$/.test(k))
          e.push(`seed key "${k}" must look like table.column.`);
        else if (typeof v === "string" || typeof v === "number" || typeof v === "boolean")
          profile.seed[k] = typeof v === "string" ? v.slice(0, 200) : v;
        else e.push(`seed value for "${k}" must be text, a number or true/false.`);
      }
  }
  if (y.promises !== undefined) {
    if (Array.isArray(y.promises)) profile.promises = y.promises;
    else e.push("promises must be a list.");
  }
  return profile;
}

/** Loads himaya.md through the project walker's safe reader (no links outside, size-limited). */
export function loadProfile(files: readonly ProjectFile[], read: TextReader): Profile {
  const file = files.find((f) => f.path === PROFILE_FILE);
  if (!file) {
    const p = emptyProfile();
    p.notes.push(
      "No himaya.md profile yet: results use defaults. Run `himaya init` to describe your app.",
    );
    return p;
  }
  const text = read(file);
  if (text === null) {
    const p = emptyProfile();
    p.errors.push("himaya.md is too large or not a text file.");
    return p;
  }
  return parseProfile(text, PROFILE_FILE);
}
