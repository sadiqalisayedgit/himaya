/**
 * The stopgap shield definition format (docs/ARCHITECTURE.md: Stopgap shields), validated strictly.
 * A definition is data: every field has a fixed type, a length limit and a pattern, unknown keys are
 * refused, and nothing in it is ever evaluated as code. Header and query rules are plain text
 * comparisons (no regular expressions from a definition, so none can be made to run forever).
 */
import { isRecord } from "../engine/configs.js";
import { parseVersion, satisfies } from "../engine/versions.js";

export type ShieldLayer =
  | { type: "middleware" }
  | { type: "route"; route: string }
  /** Can't be held inside the app: the owner gets manual steps, never a shield. */
  | { type: "host"; steps: string[] };

export type ShieldMatch = {
  methods?: string[];
  /** A path pattern: "/api/files/*" (one segment) and "/api/**" (any rest); default every path. */
  path?: string;
  header?: { name: string; equals?: string; contains?: string };
  query?: { name: string; equals?: string; contains?: string };
  contentType?: string;
};

export type ShieldDefinition = {
  advisory: string;
  summary: string;
  package: string;
  affected: string;
  fixed: string;
  severity?: "critical" | "high" | "moderate" | "low";
  layer: ShieldLayer;
  match: ShieldMatch;
  response: { status: 400 | 403 | 404 | 413 };
  remove_when: string;
  sources: string[];
};

export type Parsed = { ok: true; def: ShieldDefinition } | { ok: false; errors: string[] };

const ADVISORY =
  /^(GHSA(-[23456789cfghjmpqrvwx]{4}){3}|CVE-\d{4}-\d{4,7}|HIMAYA-FIXTURE-SHIELD-\d{1,3})$/;
const PACKAGE = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const METHOD = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/;
const PATH = /^\/([A-Za-z0-9._~-]+|\*|\*\*)?(\/([A-Za-z0-9._~-]+|\*|\*\*))*$/;
const TOKEN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/; // an HTTP header or query parameter name
const PLAIN = /^[\x20-\x7e]{1,200}$/; // printable ASCII: no control or invisible characters
/** One line of prose: no control, zero-width, bidirectional or tag characters. */
const PROSE = {
  test: (v: string) =>
    v.length >= 1 &&
    v.length <= 400 &&
    ![...v].some((ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      return (
        cp < 0x20 ||
        cp === 0x7f ||
        (cp >= 0x200b && cp <= 0x200f) ||
        (cp >= 0x202a && cp <= 0x202e) ||
        (cp >= 0x2060 && cp <= 0x2069) ||
        cp === 0xfeff ||
        (cp >= 0xe0000 && cp <= 0xe007f)
      );
    }),
};
const CONTENT_TYPE = /^[a-z0-9.+-]+\/[a-z0-9.+*-]+$/;
const STATUSES = new Set([400, 403, 404, 413]);

function only(obj: Record<string, unknown>, keys: readonly string[], at: string, errors: string[]) {
  for (const k of Object.keys(obj))
    if (!keys.includes(k)) errors.push(`${at}: unknown field "${k}"`);
}

function textRule(
  v: unknown,
  at: string,
  errors: string[],
  /** Header names are case-insensitive; query parameter names are not. */
  lower: boolean,
): { name: string; equals?: string; contains?: string } | null {
  if (!isRecord(v)) {
    errors.push(`${at} must be an object`);
    return null;
  }
  only(v, ["name", "equals", "contains"], at, errors);
  const out: { name: string; equals?: string; contains?: string } = { name: "" };
  if (typeof v.name !== "string" || !TOKEN.test(v.name))
    errors.push(`${at}.name must be a header or parameter name`);
  else out.name = lower ? v.name.toLowerCase() : v.name;
  for (const k of ["equals", "contains"] as const) {
    const x = v[k];
    if (x === undefined) continue;
    if (typeof x !== "string" || !PLAIN.test(x))
      errors.push(`${at}.${k} must be plain text up to 200 characters`);
    else out[k] = x;
  }
  if (out.equals !== undefined && out.contains !== undefined)
    errors.push(`${at}: use equals or contains, not both`);
  return out;
}

/** Validates one definition. Every problem is listed, so a bad definition is never half-used. */
export function parseShield(raw: unknown): Parsed {
  const errors: string[] = [];
  if (!isRecord(raw)) return { ok: false, errors: ["a definition must be an object"] };
  only(
    raw,
    [
      "advisory",
      "summary",
      "package",
      "affected",
      "fixed",
      "severity",
      "layer",
      "match",
      "response",
      "remove_when",
      "sources",
    ],
    "definition",
    errors,
  );
  const str = (k: string, re: { test: (v: string) => boolean }, what: string): string => {
    const v = raw[k];
    if (typeof v !== "string" || !re.test(v)) {
      errors.push(`${k} must be ${what}`);
      return "";
    }
    return v;
  };
  const advisory = str("advisory", ADVISORY, "a GHSA or CVE id");
  const summary = str("summary", PROSE, "one line of plain text up to 400 characters");
  const pkg = str("package", PACKAGE, "an npm package name");
  const affected = str("affected", PLAIN, "a version range");
  const fixed = str("fixed", PLAIN, "a version");
  if (fixed && !parseVersion(fixed)) errors.push("fixed must be a version like 1.2.3");
  // The range must be readable, and the fixed version outside it.
  if (affected && fixed && parseVersion(fixed) && satisfies(fixed, affected))
    errors.push("fixed must be outside the affected range");
  if (affected && !/\d/.test(affected)) errors.push("affected must name versions");
  const sev = raw.severity;
  const severity =
    sev === "critical" || sev === "high" || sev === "moderate" || sev === "low" ? sev : undefined;
  if (sev !== undefined && severity === undefined)
    errors.push("severity must be critical, high, moderate or low");
  const removeWhen = str("remove_when", PLAIN, "text");
  if (fixed && removeWhen && removeWhen !== `installed version >= ${fixed}`)
    errors.push(`remove_when must be "installed version >= ${fixed}"`);

  let layer: ShieldLayer = { type: "middleware" };
  if (!isRecord(raw.layer)) errors.push("layer must be an object");
  else if (raw.layer.type === "middleware") {
    only(raw.layer, ["type"], "layer", errors);
    layer = { type: "middleware" };
  } else if (raw.layer.type === "route") {
    only(raw.layer, ["type", "route"], "layer", errors);
    const route = raw.layer.route;
    if (typeof route !== "string" || !PATH.test(route) || route.includes("*"))
      errors.push("layer.route must be one route path like /api/files");
    else layer = { type: "route", route };
  } else if (raw.layer.type === "host") {
    only(raw.layer, ["type", "steps"], "layer", errors);
    const steps = raw.layer.steps;
    if (
      !Array.isArray(steps) ||
      steps.length < 1 ||
      steps.length > 8 ||
      !steps.every((s) => typeof s === "string" && PROSE.test(s))
    )
      errors.push("layer.steps must be 1 to 8 lines of plain text");
    else layer = { type: "host", steps: steps as string[] };
  } else errors.push("layer.type must be middleware, route or host");

  const match: ShieldMatch = {};
  if (!isRecord(raw.match)) errors.push("match must be an object");
  else {
    const m = raw.match;
    // No body-size rule: a request sent in chunks carries no length, so such a rule couldn't hold.
    only(m, ["methods", "path", "header", "query", "contentType"], "match", errors);
    if (m.methods !== undefined) {
      if (
        !Array.isArray(m.methods) ||
        !m.methods.length ||
        !m.methods.every((x) => typeof x === "string" && METHOD.test(x))
      )
        errors.push("match.methods must list HTTP methods");
      else match.methods = m.methods as string[];
    }
    if (m.path !== undefined) {
      if (typeof m.path !== "string" || m.path.length > 200 || !PATH.test(m.path))
        errors.push("match.path must be a path pattern");
      else match.path = m.path;
    }
    if (m.header !== undefined) {
      const h = textRule(m.header, "match.header", errors, true);
      if (h) match.header = h;
    }
    if (m.query !== undefined) {
      const q = textRule(m.query, "match.query", errors, false);
      if (q) match.query = q;
    }
    if (m.contentType !== undefined) {
      if (typeof m.contentType !== "string" || !CONTENT_TYPE.test(m.contentType))
        errors.push("match.contentType must be a media type");
      else match.contentType = m.contentType;
    }
    // A rule that matches every request would block the whole app.
    if (layer.type !== "host" && !match.header && !match.query && !match.contentType)
      errors.push(
        "match needs a header, query or content type rule (a path alone would block real users)",
      );
  }

  let status: 400 | 403 | 404 | 413 = 400;
  if (!isRecord(raw.response)) errors.push("response must be an object");
  else {
    only(raw.response, ["status"], "response", errors);
    const s = raw.response.status;
    if (typeof s !== "number" || !STATUSES.has(s))
      errors.push("response.status must be 400, 403, 404 or 413");
    else status = s as 400 | 403 | 404 | 413;
  }

  const sources = raw.sources;
  if (
    !Array.isArray(sources) ||
    sources.length < 1 ||
    sources.length > 10 ||
    !sources.every((s) => typeof s === "string" && PROSE.test(s))
  )
    errors.push("sources must list 1 to 10 sources");

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    def: {
      advisory,
      summary,
      package: pkg,
      affected,
      fixed,
      ...(severity !== undefined ? { severity: severity } : {}),
      layer,
      match,
      response: { status },
      remove_when: removeWhen,
      sources: sources as string[],
    },
  };
}
