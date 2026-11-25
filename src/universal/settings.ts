/**
 * Never production (docs/UNIVERSAL.md, safety rule 2). Before a universal run starts, Himaya looks
 * at every settings file the run would use: env files copied into the workspace and `.env.test`,
 * which is passed to the tests. A remote database URL, a live payment key or an AI provider key
 * stops the run, and the owner is asked to set up local test settings instead.
 */
import { createTextReader, walkProject } from "../engine/files.js";
import { isLocalHost } from "./egress.js";
import { maskValue } from "../engine/mask.js";

export const ENV_TEST_GUIDANCE =
  "Put local test settings in .env.test (a local database such as postgres://localhost/test, test-mode payment keys like sk_test_…, no AI keys) and run again. Himaya only ever runs your code with test settings.";

export type SettingsProblem = { file: string; name: string; why: string };

const DB_URL =
  /^(postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps|mssql|sqlserver):\/\//i;

function problemFor(name: string, value: string): string | null {
  const v = value.trim().replace(/^["']|["']$/g, "");
  if (!v) return null;
  if (/^(sk|rk)_live_/.test(v)) return `a live Stripe key (${maskValue(v)})`;
  if (/^rzp_live_/.test(v)) return `a live Razorpay key (${maskValue(v)})`;
  if (
    /^(sk-ant-|sk-proj-|sk-[A-Za-z0-9]{20,}|gsk_|AIza)/.test(v) ||
    /^(OPENAI|ANTHROPIC|GEMINI|GOOGLE|GROQ|OPENROUTER|MISTRAL)_API_KEY$/.test(name)
  ) {
    return "an AI provider key (AI calls cost money and leave your machine; mock them in tests)";
  }
  if (DB_URL.test(v)) {
    try {
      const host = new URL(v).hostname;
      if (!isLocalHost(host)) return `a database on another machine (${host})`;
    } catch {
      return "a database address Himaya can't read";
    }
  }
  if (/^https?:\/\//i.test(v) && /SUPABASE_URL|DATABASE|DB_/i.test(name)) {
    try {
      const host = new URL(v).hostname;
      if (!isLocalHost(host)) return `a hosted database or backend (${host})`;
    } catch {
      return null;
    }
  }
  if (/^(AKIA|ASIA)[0-9A-Z]{16}$/.test(v) || /AWS_SECRET_ACCESS_KEY/.test(name))
    return "a cloud (AWS) key";
  if (
    /^SG\.[\w-]{16,}\.[\w-]{16,}$/.test(v) ||
    /^re_[A-Za-z0-9_]{16,}$/.test(v) ||
    /SENDGRID|RESEND|POSTMARK|MAILGUN|TWILIO|VONAGE/.test(name)
  ) {
    return "an email or SMS service key (tests could send real messages)";
  }
  if (/^(ghp_|github_pat_|gho_|ghs_)/.test(v)) return "a GitHub token";
  if (/SERVICE_ROLE|sb_secret_/.test(name) || v.startsWith("sb_secret_"))
    return "a database admin key";
  return null;
}

/** Parses KEY=value lines (no expansion, no commands). */
export function parseEnvFile(text: string): [string, string][] {
  const out: [string, string][] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (m?.[1] && !line.trimStart().startsWith("#"))
      out.push([m[1], (m[2] ?? "").replace(/\s+#.*$/, "")]);
  }
  return out;
}

/** Settings problems in the files a run would use, and the variables from .env.test it would pass on. */
export function checkSettings(projectRoot: string): {
  problems: SettingsProblem[];
  testEnv: Record<string, string>;
} {
  const { files } = walkProject(projectRoot);
  const read = createTextReader();
  const problems: SettingsProblem[] = [];
  const testEnv: Record<string, string> = {};
  for (const f of files) {
    const base = f.path.split("/").pop() ?? "";
    const settingsFile =
      /^\.env(\..+)?$/.test(base) ||
      /\.env$/.test(base) ||
      /^(\.envrc|\.flaskenv|\.dev\.vars)$/.test(base);
    if (!settingsFile || /\.example$|\.sample$|\.template$/.test(base)) continue;
    const isTestEnv = f.path === ".env.test";
    // Gitignored env files are never copied into the workspace; only .env.test is passed on.
    if (f.gitignored && !isTestEnv) continue;
    const text = read(f);
    if (text === null) continue;
    for (const [name, value] of parseEnvFile(text)) {
      const why = problemFor(name, value);
      if (why) problems.push({ file: f.path, name, why });
      else if (isTestEnv) testEnv[name] = value.trim().replace(/^["']|["']$/g, "");
    }
  }
  return { problems, testEnv };
}
