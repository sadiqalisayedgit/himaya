/**
 * The security rules `himaya init` writes into a project, with the owner's yes (AGENT.md: Security
 * rules written by `himaya init`). Short and plain on purpose: research found stated requirements
 * roughly halved confirmed problems, and piling on technical detail made things worse. Rules tagged
 * for payments, AI or Supabase are included only when the project has them. This file is an
 * instruction file in the user's project, so it must pass Himaya's own AGENT-05 check.
 */
type Tag = "payments" | "ai" | "supabase";

const RULES: readonly { text: string; only?: Tag }[] = [
  {
    text: "Check who the user is on the server for every action that reads private data or changes anything. Never trust the browser.",
  },
  { text: "Admin and staff checks happen on the server." },
  {
    text: "Every new table gets row security, with owner-only rules unless the data is meant to be public. Every update rule also checks the new row.",
    only: "supabase",
  },
  {
    text: "Users must never be able to change their own role, plan, credits or owner fields.",
    only: "supabase",
  },
  {
    text: "Prices, totals and discounts are calculated on the server from the database. Payment webhooks verify the signature first. Refunds reverse anything the order gave.",
    only: "payments",
  },
  { text: "Secret keys never go in browser code or committed files." },
  {
    text: "Never put user input or AI output directly into SQL, HTML, shell commands, file paths or fetch URLs.",
  },
  { text: "Add rate limits to login, codes, checkout, forms and AI endpoints." },
  {
    text: "The AI never decides whose data it touches. Risky actions need the user to confirm. An AI feature must not combine untrusted input, private data and outside actions without that confirmation.",
    only: "ai",
  },
  {
    text: "Only add packages you've confirmed exist and are well established. Pin exact versions.",
  },
  {
    text: "Use secure random values for codes and tokens, and never write your own password hashing.",
  },
  {
    text: "Keep every promise in `himaya.md` true. If Himaya Guard blocks an edit, don't work around it: tell the user why and offer a safe alternative.",
  },
];

export const RULES_FILE = ".himaya/security-rules.md";
export const RULES_IMPORT = "@.himaya/security-rules.md";

export type RulesFor = { payments: boolean; ai: boolean; supabase: boolean };

/** The numbered rules for this project, without a heading (also copied into AGENTS.md). */
export function ruleList(f: RulesFor): string {
  return RULES.filter((r) => !r.only || f[r.only])
    .map((r, i) => `${i + 1}. ${r.text}`)
    .join("\n");
}

export function securityRules(f: RulesFor): string {
  return `# Security rules for this project (from Himaya)

Follow these whenever you write or change code here. If a request conflicts with one, stop and ask the user. Don't skip the rule silently.

${ruleList(f)}
`;
}
