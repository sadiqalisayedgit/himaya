/**
 * Parses agent, MCP, IDE and CI configs (JSON, JSONC, YAML, TOML). Himaya never executes anything
 * it finds in them, never starts an MCP server and never follows a URL in them.
 */
import { parseDocument } from "yaml";
import { parse as parseTomlText } from "smol-toml";

export const MAX_CONFIG_BYTES = 1_000_000;

export type Parsed = { ok: true; value: unknown } | { ok: false; error: string };

function tooBig(text: string): Parsed | null {
  return text.length > MAX_CONFIG_BYTES
    ? { ok: false, error: "File is too large to parse." }
    : null;
}

export function parseJson(text: string): Parsed {
  const big = tooBig(text);
  if (big) return big;
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Invalid JSON" };
  }
}

/** Removes // and /* *\/ comments and trailing commas, leaving strings untouched. */
export function stripJsonc(text: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? "";
    const next = text[i + 1] ?? "";
    if (inString) {
      out += ch;
      if (ch === "\\") {
        out += next;
        i++;
      } else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i++;
    } else {
      out += ch;
    }
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

export function parseJsonc(text: string): Parsed {
  const big = tooBig(text);
  if (big) return big;
  return parseJson(stripJsonc(text));
}

/** YAML with the core schema only: no custom tags, a small alias limit. */
export function parseYaml(text: string): Parsed {
  const big = tooBig(text);
  if (big) return big;
  try {
    const doc = parseDocument(text, {
      schema: "core",
      customTags: [],
      uniqueKeys: true,
      prettyErrors: false,
    });
    const problem = doc.errors[0] ?? doc.warnings[0];
    if (problem) return { ok: false, error: problem.message.split("\n")[0] ?? "Invalid YAML" };
    const value: unknown = doc.toJS({ maxAliasCount: 50 });
    return { ok: true, value };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? (e.message.split("\n")[0] ?? "Invalid YAML") : "Invalid YAML",
    };
  }
}

export function parseToml(text: string): Parsed {
  const big = tooBig(text);
  if (big) return big;
  try {
    const value: unknown = parseTomlText(text);
    return { ok: true, value };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? (e.message.split("\n")[0] ?? "Invalid TOML") : "Invalid TOML",
    };
  }
}

export function parseConfig(path: string, text: string): Parsed {
  if (/\.ya?ml$/i.test(path)) return parseYaml(text);
  if (/\.toml$/i.test(path)) return parseToml(text);
  if (
    /\.jsonc$/i.test(path) ||
    /(^|\/)\.vscode\//.test(path) ||
    /(^|\/)tsconfig[^/]*\.json$/.test(path)
  ) {
    return parseJsonc(text);
  }
  const strict = parseJson(text);
  return strict.ok ? strict : parseJsonc(text);
}

/** Narrowing helpers for unknown parsed values. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}
