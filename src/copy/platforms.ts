/**
 * The platform checklist (ARCHITECTURE: Check packs). Some failures are settings in the builder
 * the app came from, which Himaya can't see or fix from the repository. These are reminders the
 * owner checks by hand: never findings, never counted, and kept current by the threat watch.
 * Each line says what to look at and why, without guessing at menu names that change often.
 */

export const BUILDERS = [
  "lovable",
  "bolt",
  "replit",
  "v0",
  "base44",
  "cursor",
  "claude-code",
  "other",
] as const;
export type Builder = (typeof BUILDERS)[number];

export type PlatformChecklist = {
  builder: Builder;
  name: string;
  reviewed: string;
  items: string[];
};

const CHECKLISTS: Record<Exclude<Builder, "other">, Omit<PlatformChecklist, "builder">> = {
  lovable: {
    name: "Lovable",
    reviewed: "2026-11-30",
    items: [
      "Project visibility: check your Lovable project is private. A public project can let other people see its code and chat history, including anything you pasted into the chat.",
      "Your database: Lovable connects a Supabase project (or Lovable Cloud's database) for you. Open its table settings and check that row security is on for every table, because Himaya can only read the migrations in this repository.",
      "Secrets: keep keys in your Edge Function secrets, never in the chat or in environment variables whose names start with VITE_ (those are sent to every visitor).",
      "Publishing: a published Lovable site is public. Check which pages and data a visitor can reach before you share the link.",
    ],
  },
  bolt: {
    name: "Bolt",
    reviewed: "2026-11-30",
    items: [
      "Sharing: check who can open your Bolt project and any links you shared. A shared project can show its code and files.",
      "Deployments: a deployed Bolt site is public. Check the hosting dashboard for any preview or extra deployments you don't need.",
      "Secrets: keys in a .env file whose names start with VITE_ are sent to every visitor. Keep server keys in your host's or database's server-side settings.",
      "Database: if Bolt set up a database for you, check its access rules in that database's own dashboard.",
    ],
  },
  replit: {
    name: "Replit",
    reviewed: "2026-11-30",
    items: [
      "Visibility: check your Repl is private. Anyone who can open a public Repl can read its code.",
      "Secrets: keep keys in Replit's Secrets tool, not in files, and check that a fork or copy doesn't carry them.",
      "Production data: keep the development database separate from the one your live app uses, so the AI agent can't change real customers' data while it builds.",
      "Deployments: check which deployments are live and public, and remove the ones you don't use.",
    ],
  },
  v0: {
    name: "v0",
    reviewed: "2026-11-30",
    items: [
      "Chat and project visibility: check your v0 chats and projects are private. Public ones can show your code and what you asked for.",
      "Preview deployments: Vercel previews get their own public addresses. Check that deployment protection covers them, or that they hold no real data.",
      "Secrets: keep keys in Vercel's environment variables without the NEXT_PUBLIC_ prefix, which sends a value to every visitor.",
    ],
  },
  base44: {
    name: "Base44",
    reviewed: "2026-11-30",
    items: [
      "App visibility: check whether your app is open to everyone or needs a login, and who may sign up.",
      "Data permissions: check each data table's access rules in Base44. Himaya can't read them from this repository.",
      "Sign-in: check the login settings (who can register, which sign-in methods are on) match who your app is for.",
    ],
  },
  cursor: {
    name: "Cursor",
    reviewed: "2026-11-30",
    items: [
      "Auto-run: check whether Cursor's agent runs terminal commands without asking you. Keep it asking, or limit it to a short allowlist.",
      "Opening other people's projects: a folder can contain tasks and settings that run when it's opened. Check Workspace Trust before opening code you didn't write.",
      "MCP servers: check which tools Cursor connects to and what each one can reach (your database, your files, your email).",
    ],
  },
  "claude-code": {
    name: "Claude Code",
    reviewed: "2026-11-30",
    items: [
      "Permissions: check the allow rules in your Claude Code settings. Broad rules let the agent run commands without asking.",
      "Skipping permissions: don't run Claude Code with permission checks switched off on a machine that holds real keys or customer data.",
      "MCP servers and hooks: check which tools are connected and which commands hooks run, especially in projects you didn't write.",
    ],
  },
};

export function isBuilder(value: string): value is Builder {
  return (BUILDERS as readonly string[]).includes(value);
}

/** The reminders for the profile's builder, or null when there's none (or it's "other"). */
export function platformChecklist(builder: string | undefined): PlatformChecklist | null {
  if (builder === undefined || !isBuilder(builder) || builder === "other") return null;
  return { builder, ...CHECKLISTS[builder] };
}
