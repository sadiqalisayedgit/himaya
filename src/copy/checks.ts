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

export function copyFor(checkId: string): CheckCopy {
  const c = CHECK_COPY[checkId];
  if (!c) throw new Error(`No plain-English copy for ${checkId}`);
  return c;
}
