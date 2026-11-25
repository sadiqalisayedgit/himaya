/** Known secret formats (CHECKS.md SEC-02). Regex is used only here, for secret formats in text. */
import type { Touch } from "./finding.js";

export type SecretFormat = { label: string; re: RegExp; touches: Touch[] };

export const SECRET_FORMATS: SecretFormat[] = [
  {
    label: "a Stripe live secret key",
    re: /\b(?:sk|rk)_live_[A-Za-z0-9]{10,}/g,
    touches: ["payments"],
  },
  { label: "a Stripe webhook secret", re: /\bwhsec_[A-Za-z0-9]{10,}/g, touches: ["payments"] },
  {
    label: "a private key",
    re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/g,
    touches: ["auth"],
  },
  { label: "a Telegram bot token", re: /\b\d{8,10}:AA[A-Za-z0-9_-]{30,}\b/g, touches: ["auth"] },
  {
    label: "a Discord bot token",
    re: /\b[MN][A-Za-z\d]{23,25}\.[\w-]{6}\.[\w-]{27,38}\b/g,
    touches: ["auth"],
  },
  { label: "a Slack token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g, touches: ["auth"] },
  {
    label: "a Slack webhook URL",
    re: /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]+/g,
    touches: ["auth"],
  },
  { label: "an Anthropic API key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g, touches: ["payments"] },
  {
    label: "an OpenAI API key",
    re: /\bsk-proj-[A-Za-z0-9_-]{20,}|\bsk-[A-Za-z0-9]{32,}\b/g,
    touches: ["payments"],
  },
  { label: "a Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g, touches: ["payments"] },
  { label: "a Groq API key", re: /\bgsk_[A-Za-z0-9]{20,}/g, touches: ["payments"] },
  {
    label: "a GitHub token",
    re: /\bghp_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{22,}/g,
    touches: ["developer-machine"],
  },
  {
    label: "a Supabase access token",
    re: /\bsbp_[A-Za-z0-9_]{20,}/g,
    touches: ["developer-machine"],
  },
  {
    label: "a Supabase secret key",
    re: /\bsb_secret_[A-Za-z0-9_-]{10,}/g,
    touches: ["personal-data"],
  },
];

const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g;

function jwtPayload(token: string): Record<string, unknown> | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const json: unknown = JSON.parse(
      Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"),
    );
    return typeof json === "object" && json !== null ? (json as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export type SecretHit = { label: string; value: string; index: number; touches: Touch[] };

/** Values that are obviously placeholders, not secrets. */
export function isPlaceholder(value: string): boolean {
  const v = value.trim().replace(/^["']|["']$/g, "");
  return (
    v.length < 6 ||
    /^(x+|\*+|changeme|example|placeholder|dummy|sample|todo|replace[-_]?me|none|null|undefined|test)$/i.test(
      v,
    ) ||
    /your[-_ ]|xxxx|<[^>]+>|\$\{[^}]+\}|^\$[A-Z_]+$|_here$|-here$/i.test(v)
  );
}

/** Firebase web config keys (AIza…) are public by design when they sit in a Firebase config. */
function firebaseConfigKey(text: string, index: number): boolean {
  const around = text.slice(Math.max(0, index - 400), index + 400);
  return /authDomain|firebaseapp\.com|firebaseConfig|messagingSenderId/.test(around);
}

export function findSecrets(text: string): SecretHit[] {
  const hits: SecretHit[] = [];
  for (const f of SECRET_FORMATS) {
    for (const m of text.matchAll(f.re))
      hits.push({ label: f.label, value: m[0], index: m.index, touches: f.touches });
  }
  for (const m of text.matchAll(JWT)) {
    const payload = jwtPayload(m[0]);
    if (payload?.role === "service_role")
      hits.push({
        label: "a Supabase service-role key",
        value: m[0],
        index: m.index,
        touches: ["personal-data"],
      });
    else if (payload?.iss === "n8n")
      hits.push({ label: "an n8n API key", value: m[0], index: m.index, touches: ["auth"] });
  }
  return hits.filter(
    (h) =>
      !isPlaceholder(h.value) &&
      !(h.label === "a Google API key" && firebaseConfigKey(text, h.index)),
  );
}
