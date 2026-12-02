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

/** Services whose browser keys are public by design (maps, analytics, Firebase web config, site keys). */
const PUBLIC_SERVICE =
  /(MAPS|MAPBOX|FIREBASE|GIPHY|TENOR|POSTHOG|ALGOLIA_SEARCH|SEARCH_ONLY|SENTRY|ANALYTICS|(^|_)GA_|GTM|RECAPTCHA_SITE|TURNSTILE_SITE|PLAUSIBLE|AMPLITUDE|MIXPANEL|LOGROCKET|SEGMENT|INTERCOM_APP|CRISP|HOTJAR|CLARITY|UMAMI)/;
/** Settings about secrets, not secrets themselves. */
const NOT_A_SECRET =
  /(_MIN_LENGTH|_MAX_LENGTH|_LENGTH|_POLICY|_ENABLED|_REQUIRED|_RULES?|_REGEX|_HINT|_LABEL|_PATH|_EXPIRY|_EXPIRES_IN|_TTL|_ALGORITHM|_HEADER_NAME|_COOKIE_NAME)$/;
/** Connection strings carry passwords. */
const DATABASE_URL =
  /^((DATABASE|POSTGRES|POSTGRESQL|PG|MYSQL|MONGO|MONGODB|REDIS|SUPABASE_DB|DIRECT)_(URL|URI)|DB_URL|DATABASE_PRIVATE_URL)$/;
const GENERIC_KEY = /(_API_KEY|_API_TOKEN|_SECRET_KEY|_ACCESS_KEY|_AUTH_TOKEN|_PRIVATE_KEY)$/;

/** Null when the name isn't a secret (or is publishable by design). */
export function secretKind(name: string): SecretKind | null {
  const { bare } = stripPublicPrefix(name.toUpperCase());
  if (NOT_A_SECRET.test(bare)) return null;
  if (DATABASE_URL.test(bare)) return "database";
  if (PUBLISHABLE.test(bare) && !/SECRET|SERVICE_ROLE|PRIVATE/.test(bare)) return null;
  if (AI_KEY.test(bare)) return "ai";
  // A key its own name calls public (VITE_CHATWIDGET_PUBLIC_API_KEY), unless it belongs to an AI or
  // payment provider: renaming a secret key doesn't make it public.
  if (
    /(^|_)PUBLIC_API_KEY$/.test(bare) &&
    !/RAZORPAY|STRIPE|PAYPAL|PAYU|CASHFREE|LEMON|PADDLE|OPENAI|ANTHROPIC|CLAUDE|GEMINI|GROQ|OPENROUTER|MISTRAL|COHERE|PERPLEXITY|DEEPSEEK|XAI|REPLICATE|HUGGING|TOGETHER|FIREWORKS|ELEVENLABS|RESEND|SENDGRID|MAILGUN|POSTMARK|TWILIO|AWS|SUPABASE|SERVICE|SECRET|PRIVATE|ADMIN/.test(
      bare,
    )
  )
    return null;
  if (PUBLIC_SERVICE.test(bare) && !/SECRET|SERVICE_ROLE|PRIVATE|ADMIN/.test(bare)) return null;
  if (GENERIC_KEY.test(bare))
    return /RAZORPAY|STRIPE|PAYPAL|PAYU|CASHFREE|LEMON|PADDLE/.test(bare) ? "payment" : "other";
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
