/**
 * Secret masking (CLAUDE.md product rule 7). Every output path runs excerpts through
 * `maskSecrets`, and known secret values are masked with `maskValue`.
 */

const BULLETS = "••••••";

/** Prefixes that identify a key's kind without revealing it. */
const KNOWN_PREFIXES = [
  "rzp_live_",
  "rzp_test_",
  "sk_live_",
  "sk_test_",
  "rk_live_",
  "whsec_",
  "sk-ant-",
  "sk-proj-",
  "sk-",
  "AIza",
  "gsk_",
  "ghp_",
  "github_pat_",
  "xoxb-",
  "xoxp-",
  "sbp_",
  "sb_secret_",
];

/** Masks one secret value: a known prefix, six bullets and the last four characters. */
export function maskValue(value: string): string {
  if (value.length < 12) return BULLETS;
  const prefix = KNOWN_PREFIXES.find((p) => value.startsWith(p)) ?? "";
  return `${prefix}${BULLETS}${value.slice(-4)}`;
}

/** Patterns for secret values that may appear inside excerpts. Each match is masked. */
const SECRET_PATTERNS: RegExp[] = [
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, // JWTs
  /\b(?:rzp_(?:live|test)_|sk_(?:live|test)_|rk_live_|whsec_|sk-ant-|sk-proj-|gsk_|ghp_|github_pat_|xox[bp]-|sbp_)[A-Za-z0-9_-]{6,}/g,
  /\bsk-[A-Za-z0-9]{20,}/g,
  /\bsb_secret_[A-Za-z0-9_-]{10,}/g, // Supabase secret keys
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, // AWS access key IDs
  /(?<=[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:)[^\s@/]{3,}(?=@)/gi, // passwords inside URLs
  /\bAIza[0-9A-Za-z_-]{20,}/g,
  /\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/g, // Telegram bot tokens
  /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/]+/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];

/**
 * Assignments whose right-hand side is a secret by name (KEY_SECRET=..., "password": "...").
 * The name can't start right after a hyphen: `orders-private: Broken` is a promise id, not a key.
 */
const SECRET_ASSIGNMENT =
  /(?<![\w-])([A-Z0-9_]*(?:SECRET|PASSWORD|PASSWD|PRIVATE|TOKEN|SERVICE_ROLE|API_KEY|ACCESS_KEY)[A-Z0-9_]*)(\s*[=:]\s*["']?)([^\s"'`,;]{6,})/gi;

/** Quoted secret values that contain spaces: SECRET="two words here". */
const QUOTED_SECRET =
  /(?<![\w-])([A-Z0-9_]*(?:SECRET|PASSWORD|PASSWD|PRIVATE|TOKEN|API_KEY)[A-Z0-9_]*)(\s*[=:]\s*)(["'])([^"'\n]{6,})\3/gi;

export function maskSecrets(text: string, knownValues: readonly string[] = []): string {
  let out = text;
  for (const value of knownValues) {
    if (value.length >= 6) out = out.split(value).join(maskValue(value));
  }
  for (const re of SECRET_PATTERNS) out = out.replace(re, (m) => maskValue(m));
  out = out.replace(QUOTED_SECRET, (_m, name: string, sep: string, q: string, value: string) =>
    value.includes(BULLETS)
      ? `${name}${sep}${q}${value}${q}`
      : `${name}${sep}${q}${maskValue(value)}${q}`,
  );
  out = out.replace(SECRET_ASSIGNMENT, (_m, name: string, sep: string, value: string) =>
    value.includes(BULLETS) || /^(process|import|env)\b/.test(value)
      ? `${name}${sep}${value}`
      : `${name}${sep}${maskValue(value)}`,
  );
  return out;
}
