/**
 * Plain-English wording for every check (CLAUDE.md: plain-English strings live in src/copy/).
 * Each explanation says what could happen, who could do it, and what the fix changes.
 */

export type CheckCopy = {
  says: (subject: string) => string;
  explain: (subject: string) => string;
  humanStep?: (subject: string) => string;
};

export const CHECK_COPY: Record<string, CheckCopy> = {
  "SEC-01": {
    says: (provider) => `Your ${provider} secret key is sent to every visitor's browser.`,
    explain: (name) =>
      `${name} is a server secret, but it's given a browser-visible name or read in code that runs in the browser, so anyone visiting the site can copy it. The fix keeps it in server-only code under a name without NEXT_PUBLIC_.`,
    humanStep: (provider) => `Rotate this key in ${provider} now. It may already have been seen.`,
  },
  "SEC-02": {
    says: () => "A secret key is saved in your code repository.",
    explain: (what) =>
      `${what} Anyone who can see the repository, now or in the future, can copy it. The fix stops tracking the file and adds it to .gitignore; it never rewrites your git history.`,
    humanStep: () =>
      "This secret is in your git history. Removing the file doesn't un-leak it: rotate the key.",
  },
  "SEC-03": {
    says: () => "Code that bypasses all your database protections can be loaded in the browser.",
    explain: (file) =>
      `${file} creates a Supabase client with the service-role key, which ignores every row-security rule, and browser code imports it. The fix moves it into a server-only module and gives browser code the normal anon client.`,
    humanStep: () =>
      "Rotate the Supabase service-role key in your Supabase dashboard (Project Settings → API).",
  },
};

Object.assign(CHECK_COPY, {
  "DATA-01": {
    says: (what) => `Anyone on the internet can read ${what}.`,
    explain: (table) =>
      `The ${table} table has no row security. Supabase's public API lets anyone with your site's public key read and change every row. The fix switches row security on and adds owner-only rules.`,
  },
  "DATA-02": {
    says: (what) => what,
    explain: (why) =>
      `${why} The fix limits the rule to the row's owner, names who it applies to, and checks the new row on every change.`,
  },
  "DATA-03": {
    says: (bucket) => `Customers' ${bucket} can be opened by anyone who guesses the link.`,
    explain: (bucket) =>
      `The storage bucket "${bucket}" is public, and its name suggests private files. The fix makes it private, adds owner-only storage rules and switches the app to signed links.`,
  },
  "DATA-04": {
    says: () => "Any customer can make themselves an admin.",
    explain: (detail) =>
      `${detail} The fix lets people change only their safe columns (like their display name); role, plan and balance changes go through server code.`,
  },
  "DATA-05": {
    says: () => "A database shortcut lets people see data your security rules should hide.",
    explain: (detail) =>
      `${detail} The fix makes it run with the caller's own rights, or filters by the caller and fixes its search path.`,
  },
  "DATA-06": {
    says: () =>
      "With the right searches, someone could slowly work out data from other organisations.",
    explain: (table) =>
      `${table} is shared by several teams, its rule reaches the team through a join, it can be searched, and no index starts with the team column. Research shows query timing can then reveal hidden rows (a research-stage risk). The fix adds an index that starts with the team column and compares it directly.`,
  },
  "DATA-07": {
    says: (what) => `Anyone signed in to your app can listen in on private ${what}.`,
    explain: (detail) =>
      `${detail} Any signed-in user can then join it and read or send messages. The fix makes the channel private and adds rules on realtime.messages that check membership.`,
    humanStep: () =>
      "Also switch off 'Allow public access' in your Supabase Realtime settings. Himaya can't see that setting from your code.",
  },
} satisfies Record<string, CheckCopy>);

export function copyFor(checkId: string): CheckCopy {
  const c = CHECK_COPY[checkId];
  if (!c) throw new Error(`No plain-English copy for ${checkId}`);
  return c;
}
