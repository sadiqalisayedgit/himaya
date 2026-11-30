/**
 * Wording for `himaya threats` and `himaya catalog` (ARCHITECTURE: Threat tracks, Ask mode).
 * Statuses never overclaim: "Defended" means every check that applies ran and found nothing, and
 * the "Not yet covered" lines always show (CLAUDE.md product rule 8).
 */
import type { LayerId } from "../threats/tracks.js";

export type TrackStatus =
  "defended" | "at-risk" | "not-fully-checked" | "not-applicable" | "not-yet-covered";

const n = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

export const STATUS_LABEL: Record<TrackStatus, string> = {
  defended: "Defended",
  "at-risk": "At risk",
  "not-fully-checked": "Not fully checked",
  "not-applicable": "Not applicable",
  "not-yet-covered": "Not yet covered by Himaya",
};

export const THREATS_TEXT = {
  heading: (reviewed: string) =>
    `THREAT TRACKS: this app against what AI attackers are doing now (tracks last reviewed ${reviewed})`,
  trackLine: (id: string, title: string, status: string) => `${id} · ${title}: ${status}`,
  attackers: (text: string) => `  What attackers do: ${text}.`,
  defended: (ran: number) =>
    `  ${n(ran, "check that applies", "checks that apply")} ran and found nothing. This means these known mistakes weren't found, not that the app is safe.`,
  notApplicable: "  None of Himaya's checks for this track apply to this project.",
  notYetCovered: "  Himaya has no checks for this track yet.",
  found: (id: string, title: string, count: number, where: string) =>
    `  - ${id} ${title}: ${n(count, "finding", "findings")}, first at ${where}`,
  ignored: (id: string, title: string, count: number) =>
    `  - ${id} ${title}: ${n(count, "finding", "findings")} you ignored (still counted here)`,
  promise: (id: string) => `  - Your promise "${id}" is broken.`,
  promises: (kept: number, cantCheck: string[]) =>
    `  Your promises here: ${n(kept, "kept", "kept")}${cantCheck.length ? `; couldn't be checked: ${cantCheck.join(", ")}` : ""} (shown, never counted towards Defended)`,
  notChecked: (ids: string[], reason: string) => `  Not checked: ${ids.join(", ")} (${reason}).`,
  skipped: (ids: string[], reason: string) => `  Doesn't apply: ${ids.join(", ")} (${reason}).`,
  offline:
    "  DEPS-02 ran offline, so it checked only advisories that have a shipped shield. Run `himaya threats --online` for the full list (it sends package names and versions to the npm registry).",
  planned: (ids: string[]) => `  Planned for v0.2: ${ids.join(", ")}.`,
  gapHeading: "  Not yet covered by Himaya:",
  gap: (text: string) => `  - ${text}`,
  layer: (text: string, kind: "prevention" | "detection" | "stopgap") =>
    `  ${text} (${kind === "detection" ? "detection, not defence" : kind === "prevention" ? "prevention, not counted as Defended" : "a stopgap until you upgrade"})`,
  footer:
    "Defended means the checks that apply found nothing. It's not a guarantee, and it doesn't replace a professional audit. Detection and prevention layers never count towards Defended.",
  extraFolder: "threats takes one folder.",
  unknownFlag: (flag: string) =>
    `Unknown option for threats: --${flag}. threats takes: --json, --online.`,
  missingTracks: "The threat track file is missing from this Himaya install.",
} as const;

/** Why a check doesn't apply or wasn't checked (the reason after "wasn't checked:"). */
export const REASON_TEXT = {
  noSupabase: "no Supabase found",
  noPayments: "no Razorpay or Stripe found",
  noAi: "no AI SDK or AI provider call found",
  noManifest: "no package manifest found",
  unread: (files: string[]) =>
    `Himaya's deep checks for this read one JavaScript or TypeScript project at the top of the folder, and this project also has ${files.join(", ")}, which they didn't read`,
  emptyFolder: "the folder is empty",
  partSchema:
    "some migration statements couldn't be read (see the scan notes), so the database checks saw only part of the schema",
  hostGate:
    "you said your host provides the login (access_gate: host), which Himaya can't see: Unverified",
  noWebStack:
    "Himaya's deep checks for this read Next.js and Vite apps, and this project is neither. Himaya's universal loop (`himaya map`, then `himaya run`) can check it by running the app",
  noSchema: "the database migrations couldn't be read, so the database checks had nothing to read",
  didNotFinish: "the check couldn't finish (see the scan notes)",
  fileLimit: "the project has more files than Himaya reads in one scan, so some code wasn't read",
} as const;

export const LAYER_TEXT: Record<
  Exclude<LayerId, "promises">,
  { kind: "prevention" | "detection" | "stopgap" }
> = {
  guard: { kind: "prevention" },
  tripwires: { kind: "detection" },
  "pattern-alerts": { kind: "detection" },
  shields: { kind: "stopgap" },
};

export const LAYER_STATUS = {
  guardOn: "Guard: on",
  guardOff: "Guard: not installed",
  tripwiresNone: "Tripwires: none set",
  tripwires: (count: number, passed: boolean) =>
    `Tripwires: ${count} set, ${passed ? "tested" : "test failing"}`,
  watchOn: "Pattern alerts: added",
  watchOff: "Pattern alerts: not added",
  shieldsNone: "Stopgap shields: none needed for installed packages",
  shields: (active: number, available: number, stale: number) =>
    `Stopgap shields: ${[
      active ? `${active} active` : "",
      available ? `${available} available for an installed package` : "",
      stale ? `${stale} no longer needed` : "",
    ]
      .filter(Boolean)
      .join(", ")}`,
} as const;

/**
 * Words people (and agents in ask mode) use for each track, beyond the names THREATS.md puts in
 * bold. Ask mode maps a plain-English request to a track or check through these.
 */
export const TRACK_KEYWORDS: Record<string, string[]> = {
  "TT-01": [
    "patch-to-exploit",
    "n-day",
    "known vulnerability",
    "CVE",
    "security advisory",
    "outdated dependency",
    "dependency update",
    "Dependabot",
    "lockfile",
    "stopgap shield",
  ],
  "TT-02": [
    "ARTEX-style scanning",
    "automated attack tools",
    "AI attack framework",
    "vulnerability scanner",
    "broken access control",
    "row level security",
    "RLS",
    "IDOR",
    "SQL injection",
    "XSS",
    "SSRF",
    "exposed secrets",
    "payment tampering",
    "webhook signature",
    "security headers",
    "OWASP Top 10",
  ],
  "TT-03": [
    "LLMjacking",
    "denial of wallet",
    "AI bill",
    "API key leak",
    "OpenAI key",
    "Anthropic key",
    "Gemini key",
    "stolen keys",
    "open AI endpoint",
    "spend limit",
    "chat endpoint abuse",
  ],
  "TT-04": [
    "MCP",
    "MCP server",
    "MCP config",
    "coding agent",
    "Claude Code",
    "Cursor",
    "Codex",
    "Copilot",
    "agent hooks",
    "agent permissions",
    "auto-run",
    "rules file",
    "AGENTS.md",
    "CLAUDE.md",
    "hidden instructions",
    "invisible Unicode",
    "slopsquatting",
    "fake package",
    "hallucinated package",
    "typosquatting",
    "supply chain",
  ],
  "TT-05": [
    "prompt injection",
    "indirect prompt injection",
    "chatbot",
    "AI assistant",
    "AI agent in the app",
    "agent goal hijack",
    "tool misuse",
    "OWASP Agentic Top 10",
    "Rule of Two",
    "AI output",
    "AI tools",
  ],
  "TT-06": [
    "brute force",
    "credential stuffing",
    "password guessing",
    "login rate limit",
    "OTP",
    "one-time code",
    "rate limiting",
    "guessable tokens",
    "security logging",
  ],
  "TT-07": [
    "side channel",
    "timing attack",
    "query timing",
    "row security leak",
    "multi-tenant",
    "shared table",
  ],
};

/** Words for each check, for mapping plain-English requests. */
export const CHECK_KEYWORDS: Record<string, string[]> = {
  "SEC-01": ["NEXT_PUBLIC_", "VITE_", "secret in the browser", "API key in frontend", "env vars"],
  "SEC-02": [
    ".env committed",
    "secret in git",
    "leaked key",
    "MCP config token",
    "secret scanning",
  ],
  "SEC-03": ["service role key", "admin client", "Supabase service_role", "browser bundle"],
  "DATA-01": ["row level security", "RLS off", "public table", "Supabase table open"],
  "DATA-02": ["RLS policy", "using (true)", "policy too broad", "user_metadata"],
  "DATA-03": ["public bucket", "storage bucket", "private files", "signed URL"],
  "DATA-04": ["privilege escalation", "make myself admin", "role column", "credits", "plan"],
  "DATA-05": ["security definer", "view bypasses RLS", "database function"],
  "DATA-06": ["timing side channel", "multi-tenant search", "tenant index"],
  "DATA-07": ["realtime", "channels", "broadcast", "presence", "live updates"],
  "ACCESS-01": ["missing auth", "login check", "server action", "API route without login"],
  "ACCESS-02": ["admin page", "admin check", "client-side only check", "role check"],
  "ACCESS-03": ["IDOR", "owner check", "record by ID", "other users' data"],
  "ACCESS-04": ["open redirect", "login redirect", "phishing link"],
  "ACCESS-05": ["no login", "login gate", "internal tool", "private app open to everyone"],
  "INJ-01": ["SQL injection", "XSS", "command injection", "SSRF", "dangerouslySetInnerHTML"],
  "PAY-01": ["price tampering", "client-side price", "checkout amount"],
  "PAY-02": ["webhook signature", "fake payment webhook", "Stripe webhook", "Razorpay webhook"],
  "PAY-03": ["amount mismatch", "currency check", "order marked paid"],
  "PAY-04": ["duplicate webhook", "idempotency", "replayed payment event"],
  "PAY-05": ["refund", "chargeback", "take back credits"],
  "HARD-01": ["security headers", "CSP", "HSTS", "clickjacking", "X-Frame-Options"],
  "HARD-02": ["rate limit", "brute force", "OTP spam", "login throttling"],
  "HARD-03": ["input validation", "zod", "schema validation"],
  "HARD-04": ["source maps", "productionBrowserSourceMaps", "code exposure"],
  "HARD-05": ["logging secrets", "PII in logs", "console.log"],
  "HARD-06": ["stack traces", "error details", "verbose errors"],
  "HARD-07": ["security logging", "audit log", "failed logins recorded"],
  "HARD-08": ["Math.random token", "weak crypto", "guessable reset link", "home-made crypto"],
  "HARD-09": ["public folder", "exposed backup", "private files served", ".env in public"],
  "AI-01": ["open AI endpoint", "denial of wallet", "LLMjacking", "chat API without login"],
  "AI-02": ["AI output to SQL", "AI output as HTML", "eval of AI output", "prompt injection"],
  "AI-03": ["AI tool permissions", "agent acts for other users", "confirm destructive actions"],
  "AI-05": ["Rule of Two", "lethal trifecta", "agent with private data and web access"],
  "AGENT-01": ["MCP auto-start", "folder open runs code", "VS Code tasks", "agent hooks"],
  "AGENT-02": ["skip permissions", "YOLO mode", "auto-approve", "unattended agent"],
  "AGENT-03": ["unpinned MCP server", "npx latest", "agent extension", "skills"],
  "AGENT-05": ["rules file backdoor", "hidden instructions", "invisible Unicode", "AGENTS.md"],
  "DEPS-01": ["Dependabot", "Renovate", "automatic security updates"],
  "DEPS-02": ["known vulnerability", "CVE", "npm audit", "advisory", "stopgap shield"],
  "DEPS-03": ["lockfile", "package-lock.json", "reproducible installs"],
  "DEPS-04": ["slopsquatting", "fake package", "typosquatting", "hallucinated package"],
};

export const CATALOG_TEXT = {
  heading: (reviewed: string) => `HIMAYA CATALOGUE (threat tracks last reviewed ${reviewed})`,
  track: (id: string, title: string, checks: string[]) =>
    `${id} · ${title}: ${checks.join(", ") || "no checks yet"}`,
  check: (id: string, title: string) => `  ${id} ${title}`,
  unverified:
    "Anything outside these checks can still be worked on, but Himaya hasn't checked it: label it Unverified.",
  unknownFlag: (flag: string) => `Unknown option for catalog: --${flag}. catalog takes: --json.`,
  extraArg: "catalog takes no folder: it lists what Himaya can check.",
} as const;
