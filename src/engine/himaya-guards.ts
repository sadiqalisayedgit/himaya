/**
 * Helpers Himaya's own fixes add to a file, recognised by checks only when their source is exactly
 * what Himaya writes (a function merely named like one guards nothing). Used by INJ-01: an escaped
 * PostgREST filter value, and a server-side fetch limited to public addresses.
 */

export const FILTER_TEXT_HELPER = `
/** Added by Himaya (INJ-01): text in a PostgREST filter can't carry filter syntax. */
function himayaFilterText(value: unknown): string {
  return String(value ?? "")
    .replace(/[^\\p{L}\\p{N}\\s_-]/gu, " ")
    .trim()
    .slice(0, 100);
}
`;

export const PUBLIC_URL_HELPER = `
/** Added by Himaya (INJ-01): only http(s) addresses on the public internet, never this server's network. */
function himayaPublicUrl(raw: unknown): boolean {
  let u: URL;
  try {
    u = new URL(String(raw));
  } catch {
    return false;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  if (u.username || u.password) return false;
  const host = u.hostname.replace(/^\\[|\\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || /\\.(localhost|local|internal|home|lan)$/.test(host)) return false;
  if (host.includes(":"))
    return !(host === "::" || host === "::1" || /^(fc|fd|fe8|fe9|fea|feb)/.test(host) || host.startsWith("::ffff:"));
  const ip = /^(\\d+)\\.(\\d+)\\.(\\d+)\\.(\\d+)$/.exec(host);
  if (!ip) return !/^[\\d.]+$/.test(host);
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}
`;

const norm = (s: string) => s.replace(/\r\n/g, "\n").trim();

/** Whether a file carries one of Himaya's guard helpers exactly as Himaya writes it. */
export function hasHimayaGuard(fileText: string, helper: string): boolean {
  return norm(fileText).includes(norm(helper));
}
