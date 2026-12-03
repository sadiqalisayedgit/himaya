/**
 * The plain-English steps each fix plan shows, and the comments and human steps fixes write
 * (docs/CHECKS.md: each check's Fix line). Kept here so wording stays consistent.
 */

export const DATA_FIX = {
  header: (check: string) =>
    `-- Himaya fix for ${check} (docs: Himaya CHECKS.md). Review before merging; Himaya never applies it itself.`,
  serverOnlyComment: (table: string) =>
    `-- ${table} has no column naming its owner: with row security on and no rules, only the server (service role) reaches it.`,
  serverOnlyFunction: (name: string) =>
    `-- ${name}() isn't called by the app's code, so only the server keeps the right to run it.`,
  adminHuman:
    "If a rule now checks app_metadata for the admin role, set that role from the server (Supabase dashboard or the admin API): users can't edit app_metadata themselves.",
  signedUrls: (bucket: string) =>
    `Switch the app's links to files in ${bucket} from getPublicUrl to createSignedUrl, so links expire.`,
  folderLayout: (bucket: string) =>
    `Upload each user's files in ${bucket} under a folder named with their user ID (userId/file.pdf): the new rules allow only that folder.`,
  serverChanges:
    "Change protected columns (admin flags, credits, plans) only from server code with the service role, after a server-side check.",
  membersHuman: (table: string) =>
    `Add a row to ${table} when someone joins a room (and remove it when they leave), and call supabase.realtime.setAuth() before subscribing: private channels check these rules.`,
  data01: [
    "Turn on row security for the table in a new migration.",
    "Add rules so each customer reads, adds, changes and deletes only their own rows (owner column = the signed-in user).",
    "Tables the profile lists as public get a read-for-everyone rule instead; writes stay with the server.",
  ],
  data02: [
    "Replace each flagged rule in a new migration: name the role, and check the row's owner in both USING and WITH CHECK.",
    "Read admin roles from app_metadata (set by the server), never user_metadata (editable by the user).",
    "Tables anyone may write to (a contact form) stay open, with a size limit on each text field; rate-limit the form too (HARD-02).",
  ],
  data03: [
    "Make the bucket private in a new migration.",
    "Add storage rules so each user reaches only their own folder.",
    "Serve files with signed links that expire.",
  ],
  data04: [
    "Stop customers updating the whole row: revoke UPDATE and grant it back only on safe columns.",
    "Change admin flags, credits, plans and points only from server code.",
  ],
  data05: [
    "Set a fixed, empty search_path on the function.",
    "Run it as the caller (SECURITY INVOKER) when the app calls it; otherwise let only the server run it.",
    "Recreate flagged views with security_invoker = true.",
  ],
  data06: [
    "Add an index that starts with the tenant column.",
    "Rewrite the rule so it compares the tenant column directly instead of joining on every row.",
  ],
  data07: [
    "Ask for a private channel in the code (config: { private: true }).",
    "Add rules on realtime.messages that let only the room's members receive and send.",
  ],
} as const;

export const STATIC_FIX = {
  rotate: "Rotate this key with its provider now: it was sent to every visitor's browser.",
  rotateHistory:
    "The secret is still in your git history. Taking it out of the files doesn't un-leak it: rotate the key with its provider.",
  untrack: (files: readonly string[]) =>
    `Stop tracking ${files.join(", ")} but keep your own copy: run \`git rm --cached ${files.join(" ")}\` on this branch and commit (the patch adds them to .gitignore).`,
  gitignoreSecrets: "Files with secrets stay on your machine (Himaya SEC-02).",
  gitignoreServed: "Private files never go in the served folder (Himaya HARD-09).",
  envExampleHeader: "# Names the app needs; put real values in .env.local (never committed).\n",
  anonClient:
    "Browser code now uses the browser (anon) client, so row security applies to it; anything it did that needs more must move to a server route.",
  cspReportOnly:
    "The content policy starts in report-only mode, so it can't break the site; tighten it once the reports look clean.",
  keepOutside: (files: readonly string[]) =>
    `If you still need ${files.join(", ")}, keep a copy outside the project folder; if one held a secret, rotate it.`,
  personalConfig:
    "If you use a removed MCP server or hook yourself, add it to your own user-level settings (never committed), pinned to an exact version.",
  localAutonomy:
    "Keep personal autonomy settings in your own local settings file (.claude/settings.local.json, gitignored), with allow rules for specific commands only.",
  pinHuman:
    "If you still need a removed server, add it back pinned to an exact version (package@1.2.3) and say in the README why it's there.",
  readmeSection: (pkgs: readonly string[]) =>
    `## Agent extensions\n\nMCP servers this project's committed config starts (pinned; added by Himaya, review the purposes):\n\n${pkgs.map((p) => `- ${p}: official package; purpose: describe why the project needs it.`).join("\n")}\n`,
  reviewInstructions:
    "Review the change: the diff removes characters you can't see, so compare it with the report, which lists their escape codes.",
  agent05Left: (places: readonly string[]) =>
    `Himaya left hidden characters for you at ${places.join("; ")}. It removes them only from plain prose in markdown and text instruction files, and only between letters, digits, emoji or spaces: in code, settings, frontmatter, code blocks and commands, or next to punctuation, taking one out can switch something on (an encoding line, an escape, a directive, an agent setting, a command, a heading or an import). Check each place (the report lists the characters as escape codes), remove them by hand, then run verify again.`,
  agent05LinesMissing: (n: number) =>
    `${n} ${n === 1 ? "line" : "lines"} that should have stayed (apart from hidden characters) changed or went missing; line endings count, so keep the file's Windows or Unix line endings as they were`,
  agent05NoFinalBreak: "the file no longer ends with a line break",
  agent05Planted: (places: readonly string[]) =>
    `Remove the text addressed to AI tools at ${places.join(", ")}, and any more like it in the same file, by hand. Himaya never removes visible text: only you can tell a planted note from your own.`,
  agent05Endpoint: (places: readonly string[]) =>
    `Check the AI endpoint settings at ${places.join(", ")}: if you didn't set them on purpose, remove them so your AI requests and keys go straight to the provider; if you did, list the address under \`approved_proxies\` in himaya.md on your main branch; then this needs no fix.`,
  dependabot: `# Automatic security updates (Himaya DEPS-01).
version: 2
updates:
  - package-ecosystem: "npm"
    directory: "/"
    schedule:
      interval: "daily"
    open-pull-requests-limit: 5
    groups:
      minor-and-patch:
        update-types: ["minor", "patch"]
`,
  dependabotHuman:
    "In your GitHub repository settings, switch on Dependabot security updates (Settings → Code security).",
  installAndTest:
    "Run your package manager's install on this branch, commit the updated lockfile, and run your tests: Himaya never runs installs.",
  lockfileHuman:
    "Run your package manager's install once on this branch and commit the lockfile it writes: Himaya never runs installs.",
  replaced: (from: string, to: string) =>
    `${from} was replaced with ${to}, the package it imitates; check that's the one you meant.`,
  removed: (name: string) => `${name} was removed; if the app imports it, replace that code.`,
  sec01: [
    "Give the secret a name without a browser prefix (NEXT_PUBLIC_, VITE_) and read it only in server code.",
    "Remove browser code that reads it.",
    "Rotate the key: it may already have been seen.",
  ],
  sec02: [
    "Stop tracking files that hold secrets (git rm --cached) and add them to .gitignore; list the names in .env.example.",
    "In agent configs, refer to the user's own environment instead of writing the secret.",
    "Never rewrite git history: rotate the key instead.",
  ],
  sec03: [
    'Mark the admin client module server-only (import "server-only").',
    "Browser code uses the browser (anon) client instead.",
  ],
  hard01: [
    "Add a headers() block to next.config with a conservative set, the content policy in report-only mode.",
  ],
  hard04: [
    "Turn off public production source maps (or upload them privately to your error tracker).",
  ],
  hard08: [
    "Make codes and tokens with the operating system's random generator (crypto.randomInt, randomBytes, randomUUID).",
  ],
  hard09: [
    "Take private files out of the served folder and add their names to .gitignore.",
    "Rotate any secret one of them held.",
  ],
  agent01: [
    "Remove MCP servers, hooks and open-time tasks that start code from committed config.",
    "Keep personal ones in your own user-level settings.",
  ],
  agent02: [
    "Remove bypass modes and wildcard shell rules from committed agent settings.",
    "Allow specific commands only.",
  ],
  agent03: [
    "Remove unpinned agent extensions from committed config (pin them before adding back).",
    "Write down each pinned extension and why it's there in the README.",
  ],
  agent05: [
    "Remove the hidden characters (Himaya's patch does this in plain instruction prose; the rest is named for you).",
    "Remove text that tells AI tools what to report or skip, by hand: Himaya never removes visible text.",
    "Put genuine guidance for agents in the proper instruction file.",
  ],
  deps01: ["Add .github/dependabot.yml with daily npm security updates."],
  deps02: [
    "Update the package to the first patched version in the same major version.",
    "Run the install and your tests; a major upgrade is left to you, with the reasons.",
  ],
  deps03: ["Stop ignoring the lockfile, and commit the one your package manager writes."],
  deps04: [
    "Replace a lookalike package with the one it imitates, or remove a fake one.",
    "Pin exact versions and note why each new dependency was added.",
  ],
} as const;

export const CODE_FIX = {
  adminRole:
    "Give admins their role from the server (app_metadata in Supabase, or the admin flag in your profiles table set by server code); users can't edit either.",
  middlewareNote: "Change the login path here if yours isn't /login.",
  loginPage: "Make sure the app has a login page at /login (or change the path in middleware.ts).",
  companyEmails:
    "For an internal tool, limit sign-ups to your company's email domain in Supabase Auth settings.",
  logErrors:
    "Errors still need to reach you: log them on the server with logSafe (no secrets or personal details), never in the response.",
  access01: [
    "Check the login at the top of the handler with the project's own server-side client, and refuse with 401.",
    "Record the refusal as a security event.",
  ],
  access02: [
    "Add a server-side requireAdmin() that reads the role from data the user can't edit.",
    "Call it in every admin action, and in a server layout around admin pages.",
  ],
  access03: [
    "Require a login, and add an owner filter (the row's owner = the signed-in user) to the query.",
    "Keep row security on the table too (DATA-01).",
  ],
  access04: ["Allow only paths on your own site in the login redirect; anything else goes to /."],
  access05: [
    "Add a login gate in middleware for every page and route, except the login page and public assets.",
  ],
  inj01: [
    "Escape text that goes into a PostgREST filter (or use .eq() / .ilike() with the value).",
    "Let the server fetch only public internet addresses, and don't follow redirects.",
    "Clean saved text before showing it as HTML (DOMPurify), or show it as plain text.",
    "Run programs with execFile and a list of arguments, never through a shell, and never build a command from request text.",
  ],
  hard06: [
    "Return a generic message instead of the error's details; log the details on the server.",
  ],
} as const;

export const PAY_FIX = {
  stripeTotal:
    "Stripe's paid amount includes tax, shipping and discounts: make sure the amount you store on the order is that final total, or every real payment will stay unpaid.",
  coupons:
    "If the app has coupons or discounts, apply them on the server too, from your own table, and check each code is valid and unused.",
  webhookSecret:
    "Put the webhook signing secret from your Stripe dashboard in STRIPE_WEBHOOK_SECRET on the server (never in the browser).",
  review:
    "A payment that doesn't match its order now leaves the order unpaid: check your payment dashboard for those and refund or follow up by hand.",
  pending:
    "Consider holding new rewards as pending until your return window closes, so they can't be spent before a refund.",
  pay01: [
    "Work out the total on the server from your own product prices and the quantities, in whole paise or cents.",
    "Ignore any amount the browser sends, and refuse carts with unknown products or odd quantities.",
  ],
  pay02: [
    "Read the raw body and check the provider's signature with your webhook secret before parsing anything.",
    "Refuse with 400 when it doesn't match.",
  ],
  pay03: [
    "Mark an order paid only when the payment's amount and currency match the order, and the order is still pending.",
  ],
  pay04: [
    "Record each payment event's ID in a table with a unique key before acting on it; skip it if it's already there.",
  ],
  pay05: [
    "Handle refunds and disputes: take back what the payment gave (in proportion for a partial refund), once per refund.",
  ],
} as const;

export const AI_FIX = {
  spendLimit:
    "Set a hard monthly spend limit in your AI provider's dashboard too: Himaya can't see it.",
  sharedStore:
    "The added limiter counts per server process: if the app runs on several servers, move it to a shared store (Redis, Upstash or a database table).",
  formatting:
    "If answers need formatting, have the model return structured data (or markdown rendered by a sanitising renderer), never raw HTML.",
  confirmFlow:
    "Add a confirm step in the app: show the customer their pending proposals, and run each one on the server only after they confirm it (status 'confirmed').",
  watchEvents:
    "Watch for bursts of these security events (pattern alerts, `himaya watch add`, can alert you).",
  ai01: [
    "Require a login, limit each user and each address, and cap the length of every answer.",
    "Set a spend limit with the AI provider as well.",
  ],
  ai02: ["Show AI answers as text (React escapes it); never put model output into raw HTML."],
  ai03: [
    "Take the user from the session, never from the model's arguments; write through the user's own client with an owner filter.",
    "Money and other irreversible actions become proposals the customer confirms.",
  ],
  ai05: [
    "Remove the power to act alone: every action the assistant takes becomes a proposal the customer confirms in the app.",
  ],
  hard02: [
    "Limit each address (and each email, where there is one) on logins, codes, checkout and forms.",
  ],
  hard03: ["Check every field with a schema (zod) before using it; refuse anything else with 400."],
  hard05: ["Log through logSafe(), which drops emails, phone numbers, tokens and card details."],
  hard07: [
    "Record each refused login, permission, signature or code request as one security event, with IDs only.",
  ],
} as const;

export const PROMISE_FIX = {
  header: (id: string) =>
    `-- Himaya fix for promise ${id}: each rule that let the wrong person in now checks the row's owner.`,
  broken: (id: string) => `Promise ${id} is broken: a case in its grid failed.`,
  steps: [
    "Rewrite each rule on the promised table that let the wrong person in, so it checks the row's owner (through the promise's owner path).",
    "Keep the owner's own access working.",
  ],
} as const;
