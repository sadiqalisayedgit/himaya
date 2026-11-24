/** The v0.1 check catalogue (docs/CHECKS.md). The single source of check IDs, titles and base severities. */

export type Severity = "critical" | "high" | "medium" | "low";
export type PackId = "core" | "nextjs" | "vite" | "supabase" | "razorpay" | "stripe";

export type CheckInfo = {
  id: string;
  title: string;
  baseSeverity: Severity | "by-advisory";
  pack: PackId;
};

export const CHECKS: readonly CheckInfo[] = [
  {
    id: "SEC-01",
    title: "Server secret exposed to the browser",
    baseSeverity: "critical",
    pack: "nextjs",
  },
  {
    id: "SEC-02",
    title: "Secret committed to the repository",
    baseSeverity: "critical",
    pack: "core",
  },
  {
    id: "SEC-03",
    title: "Admin database client reachable from browser code",
    baseSeverity: "critical",
    pack: "supabase",
  },
  {
    id: "DATA-01",
    title: "Table without row security",
    baseSeverity: "critical",
    pack: "supabase",
  },
  {
    id: "DATA-02",
    title: "Policy that lets the wrong people in",
    baseSeverity: "high",
    pack: "supabase",
  },
  {
    id: "DATA-03",
    title: "Private files in a public storage bucket",
    baseSeverity: "high",
    pack: "supabase",
  },
  {
    id: "DATA-04",
    title: "Users can change their own role, plan or credits",
    baseSeverity: "critical",
    pack: "supabase",
  },
  {
    id: "DATA-05",
    title: "Database functions or views that skip row security",
    baseSeverity: "high",
    pack: "supabase",
  },
  {
    id: "DATA-06",
    title: "Hidden rows may leak through query timing",
    baseSeverity: "low",
    pack: "supabase",
  },
  {
    id: "DATA-07",
    title: "Live channels anyone signed in can join",
    baseSeverity: "high",
    pack: "supabase",
  },
  {
    id: "ACCESS-01",
    title: "Server write with no login check",
    baseSeverity: "high",
    pack: "nextjs",
  },
  {
    id: "ACCESS-02",
    title: "Admin area protected only in the interface",
    baseSeverity: "critical",
    pack: "nextjs",
  },
  {
    id: "ACCESS-03",
    title: "Record fetched by ID without an owner check",
    baseSeverity: "high",
    pack: "nextjs",
  },
  {
    id: "ACCESS-04",
    title: "Login redirect to any website",
    baseSeverity: "medium",
    pack: "nextjs",
  },
  {
    id: "ACCESS-05",
    title: "App with private data and no login at all",
    baseSeverity: "high",
    pack: "nextjs",
  },
  {
    id: "INJ-01",
    title: "User input reaches SQL, raw HTML, shell or a server-side fetch",
    baseSeverity: "high",
    pack: "nextjs",
  },
  {
    id: "PAY-01",
    title: "Price trusted from the browser",
    baseSeverity: "critical",
    pack: "razorpay",
  },
  {
    id: "PAY-02",
    title: "Payment webhook without signature check",
    baseSeverity: "critical",
    pack: "razorpay",
  },
  {
    id: "PAY-03",
    title: "Order marked paid without matching amount and currency",
    baseSeverity: "high",
    pack: "razorpay",
  },
  {
    id: "PAY-04",
    title: "Same payment event processed twice",
    baseSeverity: "medium",
    pack: "razorpay",
  },
  {
    id: "PAY-05",
    title: "Refund doesn't take back what the order gave",
    baseSeverity: "medium",
    pack: "razorpay",
  },
  { id: "HARD-01", title: "Missing security headers", baseSeverity: "medium", pack: "nextjs" },
  {
    id: "HARD-02",
    title: "No rate limit on login, codes or checkout",
    baseSeverity: "medium",
    pack: "nextjs",
  },
  { id: "HARD-03", title: "Server input not validated", baseSeverity: "medium", pack: "nextjs" },
  { id: "HARD-04", title: "Production source maps public", baseSeverity: "low", pack: "nextjs" },
  {
    id: "HARD-05",
    title: "Secrets or personal data written to logs",
    baseSeverity: "medium",
    pack: "nextjs",
  },
  { id: "HARD-06", title: "Error details shown to users", baseSeverity: "low", pack: "nextjs" },
  { id: "HARD-07", title: "Security events not recorded", baseSeverity: "medium", pack: "nextjs" },
  {
    id: "HARD-08",
    title: "Guessable tokens or home-made crypto",
    baseSeverity: "medium",
    pack: "core",
  },
  {
    id: "HARD-09",
    title: "Private files served to the public",
    baseSeverity: "high",
    pack: "core",
  },
  {
    id: "AI-01",
    title: "AI endpoint open to anyone, with no limit",
    baseSeverity: "high",
    pack: "core",
  },
  {
    id: "AI-02",
    title: "AI output passed into code, SQL or raw HTML",
    baseSeverity: "high",
    pack: "core",
  },
  {
    id: "AI-03",
    title: "AI tool can change data beyond the signed-in user",
    baseSeverity: "high",
    pack: "core",
  },
  {
    id: "AI-05",
    title: "AI agent holds all three risky powers at once",
    baseSeverity: "high",
    pack: "core",
  },
  {
    id: "AGENT-01",
    title: "Project config runs code when the folder is opened",
    baseSeverity: "high",
    pack: "core",
  },
  {
    id: "AGENT-02",
    title: "Coding agent given unattended full powers",
    baseSeverity: "high",
    pack: "core",
  },
  {
    id: "AGENT-03",
    title: "Unpinned or unverified agent extensions",
    baseSeverity: "medium",
    pack: "core",
  },
  {
    id: "AGENT-05",
    title: "Hidden or planted instructions for AI agents",
    baseSeverity: "high",
    pack: "core",
  },
  {
    id: "DEPS-01",
    title: "Automatic security updates not switched on",
    baseSeverity: "medium",
    pack: "core",
  },
  {
    id: "DEPS-02",
    title: "Dependency with a known vulnerability (online mode)",
    baseSeverity: "by-advisory",
    pack: "core",
  },
  {
    id: "DEPS-03",
    title: "Lockfile missing or not committed",
    baseSeverity: "medium",
    pack: "core",
  },
  {
    id: "DEPS-04",
    title: "Package that may be fake or AI-invented",
    baseSeverity: "high",
    pack: "core",
  },
];

export const CHECK_IDS: readonly string[] = CHECKS.map((c) => c.id);

export function checkInfo(id: string): CheckInfo | undefined {
  return CHECKS.find((c) => c.id === id);
}
