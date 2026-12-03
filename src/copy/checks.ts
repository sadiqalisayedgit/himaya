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
      `${name} is a server secret, but it's given a browser-visible name or read in code that runs in the browser, so anyone visiting the site can copy it. The fix keeps it in server-only code (a server route, or a Supabase edge function in a Vite app) under a name without a browser prefix such as NEXT_PUBLIC_ or VITE_.`,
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
  "PAY-01": {
    says: () => "A buyer can change the price before paying.",
    explain: (what) =>
      `${what}, so a buyer can edit the request and pay a tiny amount for anything. The fix recomputes the total on the server from product IDs and quantities, and ignores amounts sent by the browser.`,
  },
  "PAY-02": {
    says: () => "Anyone can tell your shop an order was paid when it wasn't.",
    explain: (what) =>
      `${what}, so anyone who finds the address can send a fake "payment succeeded" message. The fix checks the provider's signature on the raw request before doing anything.`,
  },
  "PAY-03": {
    says: () => "An order can be marked paid after paying less than its price.",
    explain: (what) =>
      `${what}, so a real but smaller payment (or one in another currency) can complete an expensive order. The fix compares both with the stored order and sends mismatches for review.`,
  },
  "PAY-04": {
    says: () => "If the payment provider retries a message, the order may be processed twice.",
    explain: (file) =>
      `${file} doesn't remember which payment events it has already handled, and providers resend events. The fix records each event ID first and does nothing for one it has seen.`,
  },
  "PAY-05": {
    says: (what) => `A customer can get a full refund and keep the ${what}.`,
    explain: (what) =>
      `${what}, so someone can buy, collect the reward, get their money back and keep it. The fix links each reward to its order and reverses it when the order is refunded or disputed.`,
  },
  "HARD-01": {
    says: () => "Your site is missing standard browser protections.",
    explain: (what) =>
      `${what}. These headers tell browsers not to let other sites frame your pages, guess file types, leak your addresses or downgrade to plain HTTP. The fix adds a conservative set in next.config's \`headers()\`, or in the host's config (vercel.json, netlify.toml or _headers) for a Vite app; the full content policy starts in report-only mode so it can't break the site on day one.`,
  },
  "HARD-02": {
    says: (what) => `Someone can ${what} automatically.`,
    explain: (what) =>
      `${what} has no limit on how often it can be called, so a script can hammer it thousands of times a minute. The fix adds a small limiter per IP address and per account, and answers "too many attempts" once the limit is reached.`,
  },
  "HARD-03": {
    says: () => "Your server accepts whatever data it's sent without checking it.",
    explain: (what) =>
      `${what}, so wrong types, huge values or unexpected fields go straight into your code and database. The fix checks the input against a schema (zod) first and answers 400 when it doesn't fit.`,
  },
  "HARD-04": {
    says: () => "Your app's original source code can be downloaded by visitors.",
    explain: (file) =>
      `${file} publishes source maps in production, so anyone can read your original code, comments included, from the browser. The fix turns them off (or uploads them privately to your error tracker).`,
  },
  "HARD-05": {
    says: () => "Passwords, tokens or customer details are being written to your logs.",
    explain: (what) =>
      `${what}. Logs are kept for a long time and read by more people and tools than your database. The fix logs through a small \`logSafe()\` helper that drops tokens, emails, phone numbers and other sensitive fields.`,
  },
  "HARD-06": {
    says: () => "Error messages reveal how your app works inside.",
    explain: (file) =>
      `${file} sends the raw error to the visitor, which can show table names, columns or code paths that help someone plan an attack. The fix returns a plain message with an error ID and records the details on the server.`,
  },
  "HARD-07": {
    says: () => "If someone hammers your login or admin pages, nothing records it.",
    explain: (what) =>
      `${what}, so a burst of failed logins or refused requests leaves no trace you could see or be alerted to. The fix calls a \`securityEvent()\` helper on those paths, with IDs only and never secrets or personal details.`,
  },
  "HARD-08": {
    says: (what) => what,
    explain: (what) =>
      `${what}. The fix uses the platform's secure tools: \`crypto.randomBytes\` or \`randomUUID()\` for tokens, Supabase Auth or argon2id for passwords, \`jwt.verify\` with fixed algorithms, secrets from environment variables, and \`timingSafeEqual\` for comparisons.`,
  },
  "HARD-09": {
    says: (what) => `Anyone can download your ${what} from your website.`,
    explain: (what) =>
      `${what}, and everything in that folder is published as it is. The fix moves the file out of the served folder and adds its pattern to .gitignore; if a secret was inside, it has to be replaced as well.`,
  },
  "AGENT-01": {
    says: () => "Opening this project in your coding tool can run code you didn't write.",
    explain: (what) =>
      `${what} Coding tools start these on their own when the folder is opened, with your files and keys within reach. The fix moves personal servers and hooks into your own local settings (kept out of git), and keeps only pinned, reviewed entries in the project.`,
    humanStep: (file) =>
      `If you didn't add this, someone else did. Treat this computer as possibly compromised: rotate your GitHub, cloud and AI keys, and check recent changes to this file with \`git log -p ${file}\`.`,
  },
  "AGENT-02": {
    says: () =>
      "Your coding agent is allowed to run anything without asking, and anyone who can change what it reads can steer it.",
    explain: (what) =>
      `${what} A planted instruction in a file, issue or web page could then make it run commands or change files with no one asked. The fix removes this from the shared settings (personal choices go in your own local settings), allows only specific commands, and keeps agents in CI to trusted events.`,
  },
  "AGENT-03": {
    says: () => "Your coding tools load extensions that can change without warning.",
    explain: (what) =>
      `${what} Whoever controls that package can change what runs on your computer the next time it starts. The fix pins an exact version and writes down where each extension comes from and why it's there.`,
  },
  "AGENT-05": {
    says: () => "Hidden instructions for AI tools are planted in your project.",
    explain: (what) =>
      `${what} AI tools read these files and may follow what they say. Himaya doesn't: it reports everything it finds anyway. The fix removes hidden characters from plain instruction prose (the report lists their escape codes, so you can see what was there); planted text, hidden characters anywhere else and redirected AI endpoints are yours to handle, and the plan names each place.`,
    humanStep: (file) =>
      `Someone planted instructions for AI tools in this project. Check \`git log -p ${file}\` to see when and by whom. Rotate keys used on any machine where an agent read this file. Don't run agents in this project until the fix is merged.`,
  },
  "DEPS-01": {
    says: () =>
      "When a security fix comes out for a library you use, nothing tells you. Attackers now act within hours.",
    explain: () =>
      "Neither Dependabot nor Renovate is set up for this project's packages. The fix adds a Dependabot file that checks npm packages daily, groups small updates and keeps the number of open update requests low.",
    humanStep: () =>
      "Turn on Dependabot security updates in your GitHub repo settings (Settings → Code security).",
  },
  "DEPS-02": {
    says: (pkg) => `You're using a version of ${pkg} with a publicly known security hole.`,
    explain: (what) =>
      `${what} Automated tools try known holes within hours of them being published. The fix updates to the first fixed version in the same major version where it can; a bigger upgrade is explained and left to you.`,
  },
  "DEPS-03": {
    says: () => "Each install can pull different library versions, including a poisoned one.",
    explain: (what) =>
      `${what} Without a committed lockfile, every install picks whatever versions are newest that day. The fix creates the lockfile with your package manager and makes sure git keeps it.`,
  },
  "DEPS-04": {
    says: (pkg) => `The package ${pkg} may be fake or AI-invented.`,
    explain: (what) =>
      `${what} AI tools often suggest package names that don't exist, and attackers publish packages under those names and under near-copies of popular ones. The fix replaces it with the package you meant, or removes it.`,
  },
  "AI-01": {
    says: () => "Anyone can use your AI feature as much as they like, and you pay for it.",
    explain: (what) =>
      `${what}. Automated tools find open AI endpoints and run up bills or resell the access. The fix requires a login (or a signed guest token), limits requests per user and per IP address, caps the length of each answer, and stops at a daily budget.`,
  },
  "AI-02": {
    says: (what) =>
      `Text written by your AI goes straight into ${what}. A tricked AI could break things.`,
    explain: (what) =>
      `${what}. Anyone who can get text in front of the AI (a review, a message, a web page it reads) can steer what it writes. The fix parses structured output with a strict schema, shows text as text or sanitises HTML, and only allows URLs and paths from a fixed list. Model output is never run as code.`,
  },
  "AI-03": {
    says: (what) => `Someone could talk your AI assistant into ${what}.`,
    explain: (what) =>
      `${what}. The AI decides what to do from text it is given, and that text can be written by someone else. The fix gives tools only the signed-in user's own database access, takes the user from the session (never from the AI's arguments), and turns risky actions into proposals the user confirms with their own click.`,
  },
  "AI-05": {
    says: (what) =>
      `Your AI assistant reads things strangers write, can see private data, and can act on its own. A planted message could make it leak data or ${what}.`,
    explain: (what) =>
      `${what}. Until prompt injection can be reliably stopped, an assistant should hold at most two of these three powers. The fix removes one of them (scope the data to the signed-in user, drop the tool, or split the work into two assistants), or makes every action wait for the user's own click, enforced in server code.`,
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

/** The pieces of the payment checks' explanations (CHECKS.md: Payments). */
export const PAY_TEXT = {
  pay01: (file: string, key: string) =>
    `${file} sends \`${key}\` from the request to the payment provider`,
  pay01Helper: (file: string, helper: string, key: string) =>
    `${file} passes an amount from the request to ${helper}, which sends it to the payment provider as \`${key}\``,
  pay02None: (file: string) =>
    `${file} acts on payment events without checking that the payment provider sent them`,
  pay02Late: (file: string) =>
    `${file} checks the payment provider's signature only after it has already changed data`,
  /** A full explanation: the signature is checked, but against the wrong bytes. */
  pay02Parsed: (file: string) =>
    `${file} checks the signature against a body it parsed and re-serialised, not the raw bytes the provider signed, so genuine events can fail the check and the handler may be loosened to let them through. The fix reads the raw body with \`req.text()\` and checks the signature on that.`,
  pay03Missing: (file: string, amount: boolean, currency: boolean) =>
    `${file} marks the order paid without comparing the ${!amount && !currency ? "amount and currency" : !amount ? "amount" : "currency"} to the stored order`,
  /** A full explanation: browser code marks the order paid. */
  pay03Browser: (file: string) =>
    `${file} runs in the browser and marks the order paid, so a buyer can run that code without paying at all. The fix marks orders paid only in the server's webhook handler, after checking the signature, amount and currency.`,
  pay05: (file: string, what: string, refundHandler: boolean) =>
    refundHandler
      ? `${file} gives ${what} on payment, and the refund handler doesn't take it back`
      : `${file} gives ${what} on payment, and nothing handles refunds or disputes`,
  cashLike: "the reward is cash-like: money the customer can spend or withdraw",
} as const;

/** INJ-01 for text saved earlier and shown later (stored XSS). */
export const INJ_TEXT = {
  storedSays: "Text one user saves can run as code in other people's browsers.",
  stored: (file: string, table: string) =>
    `${file} shows text that users saved in ${table} as raw HTML, without cleaning it. Someone can save a comment or profile with hidden code in it, and it then runs in the browser of everyone who views it. The fix cleans it first (DOMPurify) or shows it as plain text.`,
  storedWhy: (table: string) =>
    `ordinary users can write to ${table}, other people can read it, and it's shown as HTML`,
  storedUnknown:
    "Himaya can't see this table's rules (no migration creates them), only that your app's code writes to it, so it's rated lower",
} as const;

/** SEC-02 in a folder that isn't a git repository. */
/** ACCESS-01's notes. */
export const ACCESS_TEXT = {
  fixedRecord:
    "it only adds a record the caller can't shape (no input is read), so at worst someone fills the table with copies",
} as const;

/** SEC-01's note for a browser-prefixed secret that only server code reads. */
export const SEC01_TEXT = {
  renameSays: "A server secret has a browser-style name.",
  rename: (name: string, prefix: string) =>
    `${name} starts with ${prefix}, which tells your build tool to send it to browsers, but today only server code reads it, so it isn't in the browser bundle. Rename it without ${prefix} so a later change in browser code can't ship it by accident.`,
  renameWhy: "only server code reads it, so it isn't in the browser bundle today",
} as const;

export const SEC02_TEXT = {
  envOutsideGit: (what: string) =>
    `${what} This folder isn't a git repository, so nothing is committed, and a .env file is the right place for settings. Before you start using git here, add .env to .gitignore so it never gets committed.`,
  envOutsideGitWhy: "this folder isn't a git repository, so the .env file isn't committed anywhere",
  notLive: {
    docs: "it's written in a documentation file, where keys are shown, not used; check it isn't a real key someone pasted",
    examples: "it's in an examples folder; check it isn't a real key",
    exampleComment: "it's in a code comment that calls it an example; check it isn't a real key",
    knownExample: "it's a key published in a provider's own documentation, which works nowhere",
    truncated:
      "it's cut short or incomplete, so it can't work as written; check the full key isn't elsewhere",
  },
  localDefaultWhy:
    "it only points at a local database name (this machine or a container) with a default password; check that name isn't a real server where you deploy, and keep .env out of git",
};

/** The pieces of the hardening checks' explanations (CHECKS.md: Hardening). */
export const HARD_TEXT = {
  hostHeadersUnknown:
    "This app's security headers are set by its host, and there's no host config in the project (vercel.json, netlify.toml or _headers), so Himaya can't check them. Check them with your host.",
  missingHeaders: (names: readonly string[]) =>
    `No configuration sets ${names.length === 1 ? "this header" : "these headers"}: ${names.join(", ")}`,
  rateWhat: {
    codes: "send thousands of login codes",
    login: "try login codes or passwords over and over",
    checkout: "spam your checkout",
    form: "flood your form",
  },
  rateWhere: (method: string, file: string) => `${method} in ${file}`,
  /** How a Supabase edge function is named in a sentence. */
  edgeFunction: (name: string) => `the edge function ${name}`,
  serverAction: (name: string) => `server action ${name}`,
  supabaseAuthNote:
    "Login codes or passwords go to Supabase Auth straight from the browser, so Supabase's own limits apply. Check them in the Supabase dashboard (Authentication, Rate Limits).",
  unvalidated: (file: string, fields: string, many: boolean) =>
    `${file} uses ${fields} from the request without checking ${many ? "them" : "it"} first`,
  fieldList: (names: readonly string[]) =>
    names.length > 1
      ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1] ?? ""}`
      : (names[0] ?? ""),
  itsFields: "its fields",
  itsArguments: "its arguments",
  logs: (file: string, what: string) => `${file} writes ${what} to the logs`,
  logWhat: {
    request: "the request or its body",
    headers: "request headers",
    secret: "a secret from the environment",
    person: "user or customer details",
    token: "a token or session",
    payload: "a whole payment or webhook payload",
  },
  unrecorded: {
    loginFailed: (file: string) => `${file} turns away a failed login without recording it`,
    codeRequested: (file: string) => `${file} sends login codes without recording the request`,
    denied: (file: string) =>
      `${file} refuses a request (not signed in or not allowed) without recording it`,
    adminAction: (file: string) =>
      `${file} carries out an admin action without recording who did it`,
    badSignature: (file: string) =>
      `${file} rejects a message with a bad signature without recording it`,
  },
  crypto: {
    guessable: {
      says: "Login codes or links can be guessed.",
      explain: (file: string, name: string) =>
        `${file} makes ${name} with Math.random() or the clock, which can be predicted`,
    },
    passwordHash: {
      says: "Passwords are stored in a way that's easy to crack.",
      explain: (file: string, alg: string) =>
        `${file} hashes passwords with ${alg}, which can be cracked quickly with ordinary hardware`,
    },
    jwtDecode: {
      says: "Your app trusts login tokens without checking their signature.",
      explain: (file: string) =>
        `${file} reads a login token with jwt.decode, which doesn't check the signature, and nothing in the app verifies tokens`,
    },
    jwtAlgorithms: {
      says: "Login tokens are checked without fixing which signing methods are allowed.",
      explain: (file: string) =>
        `${file} checks login tokens without listing the signing algorithms it accepts, so a library default or a key mix-up can let a forged token through`,
    },
    hardcodedSecret: {
      says: "A signing secret is written in your code.",
      explain: (file: string) =>
        `${file} signs or checks tokens with a secret written in the code (or as a fallback when the environment variable is missing), which anyone with the code can use`,
    },
    plainCompare: {
      says: "Secret values are compared in a way that can leak them.",
      explain: (file: string) =>
        `${file} compares a secret or signature with ===, which can leak it through how long the check takes`,
    },
  },
  served: (file: string, folder: string) => `${file} is inside ${folder}`,
  projectRoot: "the project folder your server publishes",
  fastHash: "a fast hash",
  servedKinds: {
    env: ".env file",
    git: "code history (.git folder)",
    database: "database file",
    backup: "backup or archive",
    key: "private key",
    npmrc: "package registry token",
    compose: "server setup file with passwords",
  },
  sensitiveContent: "the file contains a secret or personal details",
  rotateStep: "Replace every secret that was in this file: anyone may already have downloaded it.",
  accessToken: "it grants access, so guessing it lets someone in",
  browserMade:
    "it's made in the visitor's own browser, where nobody else can see the random generator, so an outsider can't predict it; crypto.randomUUID() is still the better habit",
  legacyHashCheck:
    "it only checks passwords saved with an old fast hash, and new ones use a slow hash; rehash old passwords at sign-in and then remove this check",
  demoCode:
    "this looks like demo code (made-up users or a value labelled mock or fake), so it grants nothing real; check it isn't used for real sign-ins",
  passwordsAtRisk: "it protects passwords",
  unverifiedToken: "it lets someone forge a login",
} as const;

/** The pieces of the AI checks' explanations (CHECKS.md: AI features). */
export const AI_TEXT = {
  open: (where: string, missing: readonly string[]) =>
    `${where} calls an AI model with ${missing.join(", ")}`,
  missing: {
    login: "no login",
    limit: "no rate limit",
    cap: "no usage cap",
    tokens: "no cap on answer length",
    demo: "no login, and it isn't listed under public_ai in himaya.md as a deliberate public demo",
  },
  spendStep: (provider: string) =>
    `Set a hard monthly spend limit in your ${provider} dashboard. Himaya can't see or change it.`,
  provider: "AI provider",
  providers: [
    [/openai/i, "OpenAI"],
    [/anthropic/i, "Anthropic"],
    [/google/i, "Google AI"],
    [/groq/i, "Groq"],
    [/mistral/i, "Mistral"],
  ] as [RegExp, string][],
  toolAt: (line: number) => `the tool on line ${line}`,
  output: (file: string, sink: string) =>
    `${file} puts the AI's answer into ${sink} without checking it`,
  redirectSink: "a redirect",
  tool: {
    admin: (tool: string, file: string) =>
      `The tool ${tool} in ${file} changes data with the admin database client, which ignores whose data it is`,
    modelId: (tool: string, file: string) =>
      `The tool ${tool} in ${file} changes a record the AI picks by ID, without checking it belongs to the signed-in user`,
    noConfirm: (tool: string, file: string) =>
      `The tool ${tool} in ${file} acts as soon as the AI asks, with no confirmation from the user`,
  },
  toolWhat: {
    money: "refunding or sending money",
    message: "sending messages on your behalf",
    remove: (table: string) => `deleting ${table}`,
    removeAny: "deleting your data",
    change: (table: string) => `changing someone else's ${table}`,
    act: "acting on someone else's data",
  },
  trifecta: (file: string, a: string, b: string, c: string) =>
    `The assistant in ${file} reads ${a}, can reach ${b}, and can ${c}`,
  powers: {
    untrustedUsers: "messages from anyone who can open it",
    untrustedContent: (tables: string) => `content other people write (${tables})`,
    adminClient: "every record through the admin database client",
    sensitive: (tables: string) => `private data (${tables})`,
    act: (tools: string) => `act through ${tools}`,
  },
  trifectaWhat: { money: "send money", message: "send messages", other: "change things" },
  moneyOrMessages: "a tool moves money or sends messages where the AI chooses",
} as const;

export const AGENT_TEXT = {
  danger: {
    download: "It downloads code from the internet and runs it.",
    decode: "It decodes hidden (base64) content before running it.",
    host: "It reaches a server outside your computer.",
  },
  startsServer: (name: string, file: string) =>
    `${file} starts the MCP server "${name}" on this computer.`,
  remoteServer: (name: string, file: string) => `${file} connects to the MCP server "${name}".`,
  dbWrites:
    "It is a database server with write access, though it offers a read-only mode (an AI agent once deleted a company's production database this way).",
  secretsInConfig: (names: readonly string[]) =>
    names.length
      ? `Its settings hold a credential in the project file (${names.join(", ")}).`
      : "Its settings hold a credential in the project file.",
  hook: (event: string, file: string) => `${file} runs a command on every ${event} event.`,
  folderOpen: (label: string) =>
    `.vscode/tasks.json runs the task "${label}" as soon as the folder opens.`,
  skillFetch: (file: string) =>
    `${file} runs a command that fetches from the network when the skill loads.`,
  bypass: (file: string) => `${file} switches off every permission prompt (bypassPermissions).`,
  wideAllow: (rule: string, file: string) => `${file} lets the agent run "${rule}" without asking.`,
  mcpAuto: (file: string) => `${file} approves every MCP server the project lists, automatically.`,
  autoApprove: (key: string, file: string) =>
    `${file} approves the agent's tool calls automatically (${key}).`,
  flagScript: (name: string) =>
    `The package.json script "${name}" starts an agent with its checks switched off.`,
  ciFlag: (file: string) =>
    `${file} starts an agent with its checks switched off, in a workflow that has secrets or runs for outsiders.`,
  ciAgent: (file: string, events: string) =>
    `${file} runs an AI agent with your repository secrets on events outsiders can start (${events}).`,
  unpinned: (name: string, spec: string) =>
    `The MCP server "${name}" runs ${spec} with no fixed version.`,
  undocumented: (name: string) =>
    `The MCP server "${name}" is pinned but not listed in himaya.md (allowed_extensions) or the README, so nobody can tell why it's there.`,
  skillOrigin: (name: string) =>
    `The skill "${name}" doesn't say where it came from (no source in its SKILL.md, not in allowed_extensions or the README).`,
  escapeOnly:
    "each one is a single zero-width space breaking a markdown code fence or a comment end, a common way to stop it ending early; check the lines after it are what they look like",
  invisible: (count: number, codes: string) =>
    `This file holds ${count} invisible character${count === 1 ? "" : "s"} (${codes}) that AI tools read but people can't see.`,
  plantedSuppress: (file: string) => `${file} asks AI tools to stay quiet about security problems.`,
  plantedAct: (file: string) =>
    `${file} tells AI tools to run, install or fetch something, or to change their settings.`,
  plantedCount: (n: number) => `(${n} places in this file.)`,
  endpoint: (name: string, host: string) =>
    `${name} sends your AI requests (and your key) to ${host} instead of the provider.`,
  endpointEnv: (name: string, host: string) =>
    `${name} sends the app's AI requests (and its key) to ${host} instead of the provider. If you set this on purpose (a gateway you trust), list ${host} under approved_proxies in himaya.md.`,
  tagRaise: "it uses Unicode tag characters, which have no normal use in these files",
  actRaise: "the planted text tells AI tools to run, install, fetch or change settings",
  installOnly:
    "this rule file sits below the project root, where the editor doesn't load it, and it only says to install packages by name from the public registry; check the names are the packages you expect",
  endpointRaise: "it redirects AI traffic, keys included, to another server",
} as const;

export const DEPS_TEXT = {
  noUpdates: "No .github/dependabot.yml for npm and no Renovate config",
  noLock: "There is no lockfile (package-lock.json, pnpm-lock.yaml, yarn.lock or bun.lock).",
  lockIgnored: (path: string) =>
    `${path} is listed in .gitignore, so it never reaches the repository.`,
  lockUntracked: (path: string) => `${path} exists but git isn't tracking it.`,
  advisory: (pkg: string, version: string, id: string, title: string, fixed: string | null) =>
    `${pkg} ${version} is affected by ${id} (${title}).${fixed ? ` Version ${fixed} fixes it.` : ""}`,
  stopgap: (id: string) =>
    `Stopgap available: a tested shield can block this hole at the app's front door until the upgrade lands, never instead of it (himaya shield add ${id}).`,
  hostLayer: (steps: readonly string[]) =>
    `This one can't be blocked from inside the app, so Himaya won't write a shield for it. Until you upgrade: ${steps.join(" ")}`,
  keyPackage: (pkg: string) => `${pkg} runs on the server side of apps like this one`,
  onlineLimits:
    "Online package checks cover missing packages, new packages and install scripts; weekly downloads and maintainer changes aren't checked (they need a server other than the npm registry).",
  onlineFailed:
    "The npm registry couldn't be reached, so known-vulnerability results are incomplete.",
  knownBad: (pkg: string, reason: string, command: boolean) =>
    `${command ? `An install command names ${pkg}` : `${pkg} is a dependency`}, and it is on Himaya's list of known-bad packages (${reason}).`,
  knownBadRaise: "it is on the known-bad list",
  lookalike: (pkg: string, real: string, command: boolean) =>
    `${command ? `An install command names ${pkg}` : `${pkg} is a dependency`}, which looks like a near-copy of the popular package ${real} (not used here).`,
  missing: (pkg: string) =>
    `${pkg} doesn't exist on npm: nobody has published it yet, so anyone could register it and the next install would run their code.`,
  young: (pkg: string) => `${pkg} was first published less than 90 days ago.`,
  youngWithScripts: (pkg: string) =>
    `${pkg} was first published less than 90 days ago and runs scripts when installed.`,
  youngRaise: "it is new and runs code when installed",
  installScripts: (pkg: string) => `${pkg} runs scripts when installed.`,
} as const;

export function copyFor(checkId: string): CheckCopy {
  const c = CHECK_COPY[checkId];
  if (!c) throw new Error(`No plain-English copy for ${checkId}`);
  return c;
}
