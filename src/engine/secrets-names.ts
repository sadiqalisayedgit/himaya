/** How Himaya reads environment variable names: secret, publishable by design, or neither. */
import type { Touch } from "./finding.js";

export const PUBLIC_PREFIXES = ["NEXT_PUBLIC_", "VITE_", "EXPO_PUBLIC_", "PUBLIC_"];

const AI_KEY =
  /(^|_)(OPENAI|ANTHROPIC|CLAUDE|GEMINI|GOOGLE(_AI|_GENAI)?|GROQ|OPENROUTER|MISTRAL|COHERE|DEEPSEEK|XAI|PERPLEXITY|TOGETHER|REPLICATE|HUGGINGFACE|HF|FIREWORKS)_(API_)?(KEY|TOKEN|SECRET)$/;
const SECRET =
  /(SECRET|SERVICE_ROLE|PRIVATE|PASSWORD|PASSWD|KEY_SECRET|WEBHOOK_SECRET|(^|_)SK($|_)|ACCESS_TOKEN|AUTH_TOKEN|BOT_TOKEN|ADMIN_KEY)/;
/** Publishable by design: Supabase anon key and URL, Razorpay key id, Stripe publishable key, public keys. */
const PUBLISHABLE =
  /(ANON_KEY$|SUPABASE_URL$|_URL$|KEY_ID$|PUBLISHABLE|(^|_)PK($|_)|PUBLIC_KEY$|SITE_KEY$|MEASUREMENT_ID$|APP_ID$|PROJECT_ID$)/;

export function stripPublicPrefix(name: string): { bare: string; prefix: string | null } {
  const prefix = PUBLIC_PREFIXES.find((p) => name.startsWith(p)) ?? null;
  return { bare: prefix ? name.slice(prefix.length) : name, prefix };
}

export type SecretKind = "ai" | "payment" | "database" | "other";

/** Null when the name isn't a secret (or is publishable by design). */
export function secretKind(name: string): SecretKind | null {
  const { bare } = stripPublicPrefix(name.toUpperCase());
  if (PUBLISHABLE.test(bare) && !/SECRET|SERVICE_ROLE|PRIVATE/.test(bare)) return null;
  if (AI_KEY.test(bare)) return "ai";
  if (!SECRET.test(bare)) return null;
  if (/RAZORPAY|STRIPE|PAYPAL|PAYU|CASHFREE|LEMON|PADDLE/.test(bare)) return "payment";
  if (/SUPABASE|SERVICE_ROLE|DATABASE|DB_|POSTGRES|MONGO/.test(bare)) return "database";
  return "other";
}

export function providerOf(name: string): string {
  const n = name.toUpperCase();
  const known: [RegExp, string][] = [
    [/RAZORPAY/, "Razorpay"],
    [/STRIPE/, "Stripe"],
    [/SUPABASE|SERVICE_ROLE/, "Supabase"],
    [/OPENAI/, "OpenAI"],
    [/ANTHROPIC|CLAUDE/, "Anthropic"],
    [/GEMINI|GOOGLE/, "Google"],
    [/GROQ/, "Groq"],
    [/OPENROUTER/, "OpenRouter"],
    [/MISTRAL/, "Mistral"],
    [/GITHUB/, "GitHub"],
    [/TELEGRAM/, "Telegram"],
    [/DISCORD/, "Discord"],
    [/SLACK/, "Slack"],
  ];
  return known.find(([re]) => re.test(n))?.[1] ?? "the provider's dashboard";
}

/** AI and payment keys count as payments for ranking (a leak turns into charges); database keys expose personal data. */
export function touchesFor(kind: SecretKind): Touch[] {
  return kind === "ai" || kind === "payment"
    ? ["payments"]
    : kind === "database"
      ? ["personal-data"]
      : ["auth"];
}
