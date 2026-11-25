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
  "ACCESS-01": {
    says: (what) => `Anyone can ${what} without logging in.`,
    explain: (where) =>
      `${where} writes to your database without first checking who is asking, so anyone who finds the address can do it. The fix checks the login at the top and refuses anyone who isn't signed in.`,
  },
  "ACCESS-02": {
    says: () => "A normal customer can use your admin functions if they know the address.",
    explain: (what) =>
      `${what}. Hiding a link or checking in the browser doesn't stop someone calling the address directly. The fix checks on the server, from data the user can't edit, that the caller is an admin.`,
  },
  "ACCESS-03": {
    says: (thing) => `Changing the number in the address bar shows another customer's ${thing}.`,
    explain: (what) =>
      `${what}, without checking that it belongs to the person asking, so anyone who changes the ID sees someone else's. The fix adds an owner filter (and row security, if it's missing).`,
  },
  "ACCESS-04": {
    says: () => "Your login page can be used to send people to a fake website.",
    explain: (file) =>
      `${file} redirects to an address taken from the link itself, so an attacker can send your users a real login link that lands them on their own look-alike site. The fix only allows paths on your own site.`,
  },
  "ACCESS-05": {
    says: (data) => `Anyone with the link can open this app and see ${data}: there's no login.`,
    explain: (what) =>
      `${what}, and nothing in the app checks who is asking. The fix puts a login gate in front of every page and route except the login page.`,
  },
  "INJ-01": {
    says: (sink) => `Text typed by a visitor can reach ${sink} directly.`,
    explain: (what) =>
      `${what}, without checking or escaping it, so a visitor can change what it does. The fix validates the input and uses safe forms (query values instead of built strings, plain text instead of HTML, an allow-list of hosts, paths kept inside one folder).`,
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
