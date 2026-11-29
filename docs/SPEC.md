# Himaya — product spec (v0.1)

## The problem

Vibe-coded apps ship fast and ship with the same handful of security mistakes: database tables anyone can read, server secrets bundled into the browser, admin pages protected only by a hidden menu, prices trusted from the client, payment webhooks that never check a signature. Automated AI attack tools such as ARTEX (reported July 2026, operated in plain language from a phone) make it cheap to check thousands of apps for exactly these mistakes.

Existing open-source scanners (Trishul, vibesafe-action, vibesec, vibe-check, Semgrep, CodeQL) return lists of findings. Vibe coders get forty findings with no judgement attached, ignore all forty, and ship.

A September 2026 audit of 200 deployed vibe-coded apps found 91% had at least one vulnerability, led by broken access control (28.6%), injection (16.8%) and authentication failures (14.8%). More than half came from security requirements the user never stated (arXiv 2606.23130).

### Use it alongside what already exists

Good tools already cover parts of this, and Himaya is designed to work **with** them (details in `RESEARCH.md`):
- **Claude Code's security plugin** (free) reviews code as it's written.
- **Supabase Security Advisor** flags risky database settings.
- **Supabase's pgTAP guide** and **SupaShield** test database rules against a running database.
- **Shirudo** (OpenAI and Cisco, open source) shields running Linux servers until they're patched. Teams that run their own servers can use it for that layer; Himaya does the same job inside the app.

Himaya adds what they don't: it tells you **how long** a hole was open, from your git history (the exposure time machine); it adds tested **stopgap shields** that protect an app between a flaw being announced and the upgrade landing; checks the owner's own **promises** for every role and action; **blocks** the worst mistakes while the user's coding agent is writing them (Guard); sets **tripwires** that alert the owner when attack tools probe the app; tests database rules' real behaviour **with no database or Docker**; catches users promoting themselves and functions that skip row security; joins database rules, app code, payment flows, AI features and the developer's agent setup into one judgement; keeps **attack-test suites** in the project; and writes **prevention rules** so the user's coding agent builds safely from the start.

## The product

Himaya is a **security chief**, not a scanner: the control layer for AI agents in a codebase. It knows what the app *is* and what its owner has **promised** (`docs/PROMISES.md`), checks those promises against every version of the code, stops the user's coding agent from writing the worst mistakes, and sets tripwires for attack tools. It decides which three weaknesses actually matter, fixes them, and tests each fix against a suite of attacks, including ones the fixer never saw. Where it's going: `docs/VISION.md`.

### Who it's for

Any developer or team, technical or not, with a project in any language, and especially solo founders who built with Claude Code, Cursor, Lovable, Bolt or similar. The deepest coverage is for a Next.js or React (Vite) + Supabase app with logins, user data and/or payments, and no security person. **Any kind of app:** shops, clinics and health apps, schools and course platforms, team SaaS tools, chat and community apps, HR tools, bookings marketplaces, internal tools. The stack is what v0.1 limits, not the type of app. The test apps include a shop (payments) and a clinic (sensitive records, no payments) so neither shapes Himaya alone.

### v0.1 scope: universal first, deep where it counts

- **Universal mode (any repository, any language):** one command, `/himaya` in Claude Code or `npx himaya run`, runs the loop in `UNIVERSAL.md`. A finding counts only when Himaya has run a reproduction and seen it fail. Tested in v0.1 on JavaScript/TypeScript and Python (standard library only), plus Go if it's already installed.
- **Deep mode:** the stacks below get deterministic checks, promise grids, Guard, shields, the time machine, the consequence diff and pattern alerts on top.

### Deep mode in v0.1: one stack family, done well

- **Framework:** Next.js (App Router; Pages Router where cheap to support), and React (Vite) single-page apps whose server logic lives in Supabase Edge Functions, which is Lovable's default output (the `vite` pack).
- **Data and auth:** Supabase (Postgres + Row Level Security + Storage + Auth).
- **Payments:** Razorpay and Stripe.

Plus **stack-independent checks** that run on any JavaScript/TypeScript project: AI features (open AI endpoints, AI output reaching code or HTML, AI tools acting beyond the user, agents holding all three risky powers), coding-agent configs (MCP servers and settings that run code or grant full powers, hidden instructions), guessable tokens and home-made crypto, and dependencies (automatic security updates, lockfile, fake or AI-invented packages, and known-vulnerable versions with `--online`).

Each stack is a **check pack**, so more stacks can be added later without changing the engine. Other stacks are out of scope for v0.1. Depth beats breadth: the value is knowing what matters.

### Threat tracks

Himaya's defences are organised around what AI attackers are doing now (`docs/THREATS.md`): patch-to-exploit in hours, plain-language attack frameworks such as ARTEX, LLMjacking, hijacking of the developer's coding agent (including fake packages), hijacking of the app's AI features, machine-speed brute force, and side-channel leaks of hidden data. Each release ships the current tracks. `himaya threats` shows the app's status against each one.

## How a user uses it

### With a coding agent (main path)

```
npx himaya init
```
installs the Himaya skill into the project (`.claude/skills/himaya/`), offers Guard (which blocks the worst edits and stops the user's coding agent calling itself done while it has broken a promise), and an `AGENTS.md` section for other agents, and (with the user's yes) writes short **security rules** that the user's coding agent follows while building. `npx himaya init --ci` also adds GitHub checks that block merging while Fix now items remain, and that need the owner's approval for any change that widens access or touches Himaya's own files. A **consequence comment** on each PR says in plain English what the change does to who can see and do what, so a founder can approve it from the GitHub phone app without reading code. This works with automated loops such as Claude Code's `/ship`: their fixer gets Himaya's failures as clear instructions, and can't pass by weakening Himaya. Then, in their agent:

> "Himaya, check my app."

1. If there's no `himaya.md` profile yet, the agent asks the user to describe the app in plain English, writes the profile, and shows it back for a yes/no. It then suggests up to five **promises** ("customers only see their own orders"), shows each beside the engine's own reading of it, and saves only the ones the user confirms.
2. The agent runs `npx himaya scan --json`.
3. It picks at most three **Fix now** items using the profile and the ranking rules.
4. For each one it creates a branch and writes the fix. The engine writes the proof suite (the agent never edits it), and `himaya verify` confirms the attacks worked before the fix, that all of them, including random extra variants the agent never saw, are blocked after it, that legitimate use still works, and that no related path is still open.
5. It opens a pull request (or leaves the branch if GitHub isn't connected) with a plain-English explanation.
6. If the user agrees, it **hunts**: AI sub-agents suggest rules for each part of the app, Himaya's engine checks them, and the user is asked about each one that doesn't hold.
7. It ends with a short report: Fix now / Later / Checked and fine / Anything you must do yourself (for example, rotate a leaked key).

No API key is needed and nothing costs money: the user's own coding agent supplies the language understanding. Himaya supplies the checks, the judgement rules, the fixes and the attack-test suites.

### Without an agent

```
npx himaya scan            # plain-English report in the terminal
npx himaya scan --json     # for tools
npx himaya scan --sarif    # for GitHub code scanning
npx himaya scan --checks AI-01,HARD-02   # run only some checks
npx himaya scan --fail-on fix-now      # exit code 1 if Fix now items exist (for CI and deploys)
npx himaya scan --online   # also check package registry data (sends package names and versions only)
npx himaya threats         # this app vs each current AI threat track
npx himaya promise list    # every promise: kept, broken, can't check, not checkable yet
npx himaya promise test    # also runs code promises against route handlers (mocked clients)
npx himaya tripwire add    # decoy routes, a lure token and an alert helper, on a branch, after a yes
npx himaya tripwire test   # confirms each trap alerts and looks like a normal 404
npx himaya watch add       # pattern alerts: misuse across many requests, alerts only you (after a yes, on a branch)
npx himaya watch status    # learning or on, events stored, table size
npx himaya guard           # the Guard hook entry (Claude Code calls this; not for typing)
npx himaya diff            # what this change does to who can see and do what, in plain English
npx himaya verify --together a,b,c   # several fix branches checked together in a temporary copy
npx himaya surfaces --json # the parts of your app AI hunters look at (for agents)
npx himaya hunt check <file>   # checks AI-suggested rules; only broken ones you confirm become problems
npx himaya ci              # the checks the GitHub workflow runs (also runnable locally)
npx himaya history         # how long each problem has been open, from your git history
npx himaya history --report  # a plain-English exposure report for you (and your lawyer), never committed
npx himaya shield list     # stopgap shields available for flaws in packages you use
npx himaya shield add <id> # a temporary, tested guard until you upgrade (branch + PR, after a yes)
npx himaya catalog --json  # every check and track, for agents
npx himaya explain <finding-id>       # plain-English explanation of one finding
npx himaya fix <finding-id> --plan    # fix steps + writes the engine's proof suite (used by agents)
npx himaya verify <finding-id>        # runs the attack suite, held-out variants and related-path re-scan
npx himaya fix <finding-id> --patch   # writes a .patch file, never edits code
npx himaya profile --template         # prints the himaya.md template
```

`himaya init` without an agent asks four short questions in the terminal to build the profile.

### MCP

`npx himaya mcp` exposes `scan`, `explain`, `fix_plan`, `verify`, `threats`, `catalog`, `promises`, `history` and `diff` as tools for any MCP-capable agent.

### Ask mode: any defence, on command

Users can ask for a specific defence in plain English:

> "Himaya, defend my app against ARTEX-style scanning."
> "Himaya, make sure nobody can run up my OpenAI bill."
> "Himaya, protect my chatbot from being tricked into changing orders."
> "Himaya, check my coding-agent setup is safe."

The agent maps the request to threat tracks and checks using `himaya catalog`. If Himaya covers it, the user gets the normal verified flow: fix, attack-test suite, pull request. If not, the agent may still help, but the pull request is clearly labelled **"Unverified: not checked by Himaya"**. Requests to attack, test or scan systems the user doesn't own, write exploits, or trace attackers are declined, with the defensive version offered instead.

## The app profile: `himaya.md`

Lives in the user's repo. A plain-English description on top, a small structured block below that the agent writes and the user confirms:

~~~markdown
# About this app
An online gift shop. Customers log in with Google or an email code, build
hampers and pay with Razorpay. Two admins edit products and see all orders.

```yaml
handles: [payments, personal-data, logins]
payments: razorpay
repo: private
roles: [customer, admin]
sensitive_tables: [orders, order_items, addresses, profiles]
public_tables: [products, categories, occasions]
protected_columns: [profiles.is_admin, profiles.loyalty_points]
return_window_days: 7
promises:
  - id: orders-private
    says: "Customers can only see and change their own orders."
    kind: own-rows
    table: orders
    owner: user_id
  - id: admin-flag
    says: "Only admins can make someone an admin."
    kind: admin-only-column
    column: profiles.is_admin
ignore:
  - check: HARD-04
    reason: "Source maps are intentional while we debug launch issues"
```
~~~

The profile is what turns a scanner into a security chief: `select using (true)` on `products` is fine; on `addresses` it's critical.

Other optional keys the checks read: `builder` (which AI builder made the app, for the platform checklist), `public_channels` (DATA-07), `public_files` (HARD-09), `public_ai` with reasons (AI-01: AI routes deliberately open to everyone as a demo, which still need a rate limit and a usage cap), `access_gate` (ACCESS-05, protection the code can't show), `shared_tables` (data every logged-in member is meant to see, DATA-02), `multi_tenant_tables` (DATA-06), `allowed_packages` with reasons (DEPS-04), `approved_proxies` (AGENT-05), and `ignore` (always with a reason).

## Output, in the user's words

```
Himaya engine: 3 fix now · 2 next up · 4 later · 0 ignored · 26 checks fine · 1 promise kept · 1 broken
Checked 214 files, 9 tables, 3 webhooks. Online checks skipped. Guard on · 3 tripwires set.

FIX NOW
1. Anyone on the internet can read every customer's order.
   The orders table has no row security. This also breaks your promise
   "Customers can only see and change their own orders." Open for 52 days (since 3 Oct).
   → PR #12 (passed 8 of 8 attack tests)
2. Your Razorpay secret key is sent to every visitor's browser.
   It's named NEXT_PUBLIC_RAZORPAY_SECRET in lib/pay.ts:4.
   → PR #13. You must also rotate the key in Razorpay: Himaya can't do that.
3. The checkout uses the price sent by the browser.
   A buyer can change ₹2,499 to ₹1. → PR #14 (passed 9 of 9 attack tests)

NEXT UP (2) Payment webhook accepts forged messages · admin pages check roles only in the browser
LATER (4)   Security headers · rate limit on contact form · …
CHECKED AND FINE (11)
```

## Himaya protects itself first

Himaya is a target in its own right: compromise it and you reach every project using it. `SELF-DEFENCE.md` covers how it resists being talked out of findings by planted text, poisoned releases, poisoned threat research, malicious projects attacking the scanner, and fake Himaya pull requests.

## What Himaya does not do (v0.1)

- Watch a running app continuously. (Tripwires alert on probes of decoys only; they're not monitoring.)
- Identify attackers (attribution) or act against anyone.
- Attack, test or scan any system the user doesn't own and run locally.
- Fetch threat feeds or call any AI provider during a scan. (The only network use is `--online`, off by default, which sends package names and versions to the npm registry.)
- Support stacks other than Next.js + Supabase + Razorpay/Stripe.
- Merge or deploy anything.
- Replace a professional security review for high-risk apps.

## Success for v0.1

- On `fixtures/py-api/` (Python, standard library) and `fixtures/plain-node-api/` (no framework, no pack), the universal loop confirms the planted problems by running them, fixes them, and every fix survives the adversary's variants and the project's own tests; leads it can't reproduce stay labelled "Unconfirmed lead".
- A reproduction naming any host other than localhost is rejected before it runs; a run with production-looking settings refuses to start.

- On the bundled `fixtures/vulnerable-store`, Himaya finds every planted weakness, ranks the right three first, and produces fixes that pass `himaya verify`, including held-out variants.
- A deliberately incomplete fix (blocks only the first attack) is caught by `verify`.
- On `fixtures/promise-store` with no promises written, hunt mode's recorded candidates surface the order-items hole as "needs your answer", and it becomes a Fix now item only after confirmation.
- On `fixtures/promise-store`, a promise catches a weakness that no check names, and its fix passes the promise's full case grid.
- Guard blocks the recorded red-line edits and lets at least 30 ordinary edits through, in under 300 ms each.
- Each tripwire alerts exactly once on a probe, and its response is identical to the app's normal 404.
- Each pattern alert fires exactly once at its threshold and not below it, stays silent during the learning week, stores no contents or full identifiers, and its table can't be reached from a browser.
- The consequence diff shows exactly the access changes in scripted commits (wider, narrower, broken promise, nothing else).
- A PR that edits a promise can't pass CI on a bot's approval, the author's own approval or an approval of an older commit; only a human code owner's approval of the latest commit passes it.
- On a scripted git history, the time machine reports when each hole opened and closed, flags a removed secret still in history, and prints its limits.
- A stopgap shield blocks its pattern, lets every recorded legitimate request through, passes `verify`, and is flagged for removal once the patched version is installed.
- A **preview** (promises, Guard, tripwires on top of secrets and data checks) exists well before the full v0.1.
- On `fixtures/secure-store`, it reports **zero** Fix now items, and `himaya threats` shows every applicable track as Defended.
- An ask-mode request for an uncovered defence produces a pull request labelled Unverified, never a verified one.
- A full scan of a typical app takes under 30 seconds on an Intel MacBook Air.
