# Himaya

> [!IMPORTANT]
> **v0.1.0.** On 40 apps it had never seen, 8 of 10 Fix now items were real and 17 of 22 questions were useful. Missed problems were not measured. A clean scan does not mean your app is safe.

**A security chief for any codebase, in any language: the control layer for the AI agents that write your code.** Say in plain English what your app must always or never do. Himaya checks those promises against every version of your code, stops your coding agent writing the worst mistakes, sets tripwires for attack bots, finds the weaknesses that matter for *your* app, writes the fixes, tests each one against a suite of attacks (including ones the fixer never saw), and opens a pull request for you to approve.

> AI attack tools now let anyone attack in plain English. Himaya lets anyone defend in plain English.
>
> Any AI can write the code. Himaya is the checker its work has to pass.

*Runs on your machine. Sends nothing anywhere unless you add `--online`. Needs no API key.*

> **Status:** v0.1.0, released on 6 December 2026 on GitHub and npm. The numbers above come from sealed test sets judged by independent AI reviewers. Before testing we set a pass mark for the last set; it met the rate (at most 20% false) but missed the count (at most 1 false item) by one item, and we released with the real numbers ([docs/PRECISION.md](docs/PRECISION.md) has every count). Only app owners can say whether a finding is really right, so please tell us: [Quick start](docs/preview-kit/QUICKSTART.md) · [Privacy](PRIVACY.md) · problems in Himaya itself go privately through [SECURITY.md](SECURITY.md).

---

## Why

Apps built with Claude Code, Cursor, Lovable or Bolt ship fast, and often ship with the same few mistakes: database tables anyone can read, secret keys sent to the browser, admin pages protected only by a hidden menu, prices trusted from the checkout form, AI features anyone can run up a bill on.

In 2026, AI attack frameworks sweep apps for exactly these mistakes, turn security patches into working exploits within hours, and increasingly go after the developer's own coding agent. Scanners give you forty findings. You ignore all forty and ship. Himaya tells you the three that will actually hurt *this* app, fixes them, and tests each fix against attacks it was never shown.

## Quick start

You need Node.js 22 or newer. Scan your app (nothing is installed into it, and nothing leaves your machine):

```bash
npx himaya@0.1.0 scan path/to/your-app
```

Then, if you like, tell us whether it was right: `npx himaya@0.1.0 feedback path/to/your-app` prints a blank sheet with counts only, for the [issue forms](https://github.com/sadiqalisayedgit/himaya/issues/new/choose). Nothing is sent automatically.

To set Himaya up for your coding agent (it pins this exact version in your project):

```bash
npx himaya@0.1.0 init
```

<details>
<summary>Or install from the GitHub release instead of npm</summary>

Download the package and its checksum, check them (the last line must end in `OK`), then install:

```bash
curl -fLO https://github.com/sadiqalisayedgit/himaya/releases/download/v0.1.0/himaya-0.1.0.tgz
curl -fLO https://github.com/sadiqalisayedgit/himaya/releases/download/v0.1.0/himaya-0.1.0.tgz.sha256
shasum -a 256 -c himaya-0.1.0.tgz.sha256
npm install -g --ignore-scripts ./himaya-0.1.0.tgz
```

Then use `himaya` wherever this page says `npx himaya`.

</details>

Then ask your coding agent:

> Himaya, check my app.

Or make a promise:

> Himaya, customers must never see each other's orders.

```
Himaya engine: 3 fix now · 2 next up · 4 later · 0 ignored · 26 checks fine

FIX NOW
1. Anyone on the internet can read every customer's order.
   → PR #12 (passed 8 of 8 attack tests)
2. Code that bypasses all your database protections loads in the browser.
   → PR #13 (passed 6 of 6 attack tests)
3. A buyer can change the price before paying.
   → PR #14 (passed 9 of 9 attack tests)

NEXT UP (2)  Payment webhook accepts forged messages · …
CHECKED AND FINE (26)
```

Or ask for a specific defence:

> Himaya, make sure nobody can run up my OpenAI bill.
> Himaya, am I protected against ARTEX-style attacks?
> Himaya, is my Cursor and Claude Code setup safe?

No coding agent? `npx himaya scan` and `npx himaya threats` work in your terminal.

## Works on any project, in any language

Type `/himaya` in Claude Code (or run `npx himaya run`). Himaya maps your project, works out what matters most, sends AI hunters through it, and then **proves each problem by running it**, not by an AI's opinion. A separate agent writes a test that shows the problem happening; another fixes it; a third attacks the fix with variants it never saw. Only what fails before the fix and passes after counts. Anything Himaya can't reproduce is shown as an "unconfirmed lead", never as a finding.

Python, Go, Ruby, PHP, Java, Dart, JavaScript: if your tests or your app can run on your machine, Himaya can confirm problems in it. For the most common vibe-coding stacks (Next.js or React with Supabase, plus Razorpay and Stripe), **deep mode** adds rule-based checks, promise grids and everything below.

Everything runs locally against your own code and your test settings: never against a live site, never with production keys.

What it can't do yet, plainly:
- If your app or its tests can't run on your machine, most problems stay "unconfirmed leads". Himaya says so and suggests the smallest step to make them runnable.
- Timing and race bugs (paying twice by clicking fast, for example) can't be reproduced reliably, so they're shown as leads with the shape of a safe fix.
- Native mobile apps would need an emulator; in v0.1 they get the static checks and leads only.
- Cloud and hosting settings that aren't in your repository can't be seen; a checklist reminds you to look.
- A fix's code runs in the same process as the tests that judge it, so this isn't a sandbox against a fixer that tries to cheat. Several layers stand in for one: a pass must show a real test passing, fixes aimed at Himaya's own tests or test runner are refused, the attack variants come from a separate agent the fixer never sees, and you review the pull request.

## Promises: your app's constitution

AI agents will rewrite your code again and again. What you want to stay true doesn't change. Say it in plain English:

> Customers can only see and change their own orders. *(a shop)*
> Only a patient and their own doctor can read the patient's notes. *(a clinic)*
> One company's data is never visible to another company. *(a team SaaS)*
> Only the people in a conversation can read it. *(a chat app)*
> The assistant never sends emails or deletes anything without asking me. *(any app with AI)*
> Followers-only posts are seen only by my followers, and blocked people can't see me at all. *(social media)*
> Drafts stay hidden until their publish time, and paid articles are for subscribers only. *(news)*
> Players can never set their own score or coins. *(games)*
> Analysts see survey answers but never participants' names. *(research)*

Himaya shows you exactly how it will check each promise, in its own words, before saving it. Then it checks every promise on every scan: for database promises, every role (visitor, customer A, customer B, admin) against every action (read, add, change, delete).

```
PROMISES
✓ Kept    Only admins can make someone an admin · 4 roles × 5 actions (20 cases)
✗ Broken  Customers can only see their own order items · a signed-in customer could read another customer's items
```

Himaya works for any kind of app built on its supported stacks (Next.js + Supabase, and React (Vite) + Supabase, the stack Lovable generates, in v0.1): shops, clinics, schools, SaaS tools, chat and community apps, HR tools, marketplaces. Payment checks only switch on if your app takes payments. Promises catch mistakes no scanner has a rule for. The format is open: [docs/PROMISES.md](docs/PROMISES.md).

## Hunt mode: AI hunts, Himaya convicts, you decide

Scanners only find mistakes someone already wrote a rule for. Hunt mode sends AI agents through each part of your app, each asking *what must always be true here that might not be?* They can only **suggest** rules. Himaya's engine checks every suggestion against your app. When one doesn't hold, you're asked:

> Himaya checked this suggested rule and it doesn't hold: any signed-in customer can read every order's items. Should customers only see their own order items?

Say yes and it becomes a promise and gets fixed like any other. Say no and it's never suggested again. Nothing an AI says becomes a problem unless Himaya reproduces it and you confirm it.

## Guard: stop the mistake while it's being written

With your yes, Himaya adds **Guard** to Claude Code. Before your agent saves an edit, Guard checks it for a short list of red lines: making a private table public, putting a secret key in browser code, a payment webhook with no signature check, installing a fake package, editing Himaya's attack tests. If an edit crosses one, Guard blocks it and tells the agent why in one sentence, so it fixes its approach instead.

Guard also adds a **done gate**: your agent can't tell you it's finished while its change breaks one of your promises, and if it widened who can see something, it has to show you first.

Guard is a seatbelt, not a wall. The full checks and your CI gate still run.

## Tripwires: make your app loud to attack bots

Attack bots probe apps mechanically, so they walk into traps mechanically. `npx himaya tripwire add` puts decoys in your own app: a couple of fake admin routes and a fake "API key" in the browser code that grants nothing. Anyone who touches them is, by definition, probing you. Your app sends an alert to your own Slack, Discord or messaging webhook within seconds.

Tripwires only watch. They answer exactly like a normal "not found" page, and never strike back or try to identify anyone.

## Consequence diff: approve what changed, not the code

AI now writes, reviews and fixes code, and you're left to click "merge". Himaya shows every change as what it means for who can see and do what:

```
🔓 Visitors who aren't logged in can now read product reviews (new)
⚠️ Customers can now read other customers' email addresses: breaks your promise "customer data stays private"
Nothing else changed about who can see or do what.
```

With `npx himaya init --ci`, this appears as a comment on every pull request. Any change that widens access, or touches your promises or Himaya's own files, waits for your approval, which you can give from the GitHub phone app. It works with automated loops like Claude Code's `/ship`: their fixer gets Himaya's failures as clear instructions, and can't get past by weakening Himaya. A bot's approval never counts.

## Exposure time machine: how long was it open?

When you find a hole, the scary question is how long it was there. `npx himaya history` replays Himaya's checks over your git history and tells you:

```
orders: anyone could read every order · open since 3 Oct (commit a81f) · 52 days · still open
Razorpay secret key: committed 2 Sep, removed 9 Sep · still in your git history: rotate it
```

`--report` writes a plain-English exposure report for you and, if you need one, your lawyer. It shows what **could** have been read and for how long, never that anyone did. Only your database provider's logs can tell you that. It never goes into git.

## Pattern alerts: misuse that hides across many requests

Some attacks look innocent one request at a time: one account opening 340 different customers' orders in four minutes, a script calling your AI assistant thousands of times overnight, slow password guessing spread across many networks. `npx himaya watch add` adds small, tested alerts for these patterns.

- **Your data stays yours.** Events are stored in your own database and alerts go to your own Slack, Discord or messaging webhook. Himaya never sees any of it.
- **Alerts, never automatic blocking.** You decide what to do.
- **It learns first.** For the first week it only tells you what *would* have alerted, so you can tune it before it goes live.
- **It stores counts, not contents:** no request bodies, no record contents, no full IP addresses.

## Stopgap shields: protected before you can update

When a flaw is announced in Next.js or a package you use, attack tools can exploit it within hours, and a safe upgrade can take you days. If Himaya has a **stopgap shield** for it, it adds a small, temporary guard that blocks only the dangerous requests. It tests that your app's normal traffic still works, opens a pull request, and removes the shield once you've upgraded. Shields always go with the upgrade, never instead of it. (OpenAI and Cisco's Shirudo does the same for Linux servers; Himaya does it inside your app.)

## Current AI threats it tracks

| Threat | What attackers do |
|---|---|
| Patch-to-exploit in hours | AI turns a security fix into a working attack before you update |
| Plain-language attack frameworks | Tools such as ARTEX sweep apps for common mistakes |
| LLMjacking | Stolen AI keys or open AI endpoints run up your bill |
| Coding-agent hijacking | Poisoned MCP servers and project configs take over your agent and your keys |
| AI feature hijacking | Your chatbot is talked into acting for someone else |
| Machine-speed brute force | Logins and codes guessed at scale |
| Side-channel leaks | Hidden rows inferred from how long the database takes to answer |

`npx himaya threats` shows where your app stands on each, including what Himaya doesn't cover yet. Tracks are reviewed monthly; see [docs/THREATS.md](docs/THREATS.md).

## What it checks (v0.1)

For **Next.js + Supabase + Razorpay or Stripe**:
- **Secrets:** server and AI keys sent to the browser or committed to git; admin database clients in browser code.
- **Data:** tables without row security, policies that let the wrong people in, private files in public buckets, users able to make themselves admin or top up their own credits, database functions that skip row security, timing leaks between tenants.
- **Access:** server writes with no login check, admin pages protected only in the interface, records fetched by ID without an owner check, open login redirects, user input reaching raw SQL or shell commands.
- **Payments:** prices trusted from the browser, webhooks without signature checks, orders marked paid without matching the amount, duplicate processing, refunds that don't take back what was given.
- **Hardening:** security headers, rate limits, input validation, public source maps, secrets in logs, leaky errors, unrecorded security events.

For **any JavaScript/TypeScript project**:
- **AI features:** open AI endpoints with no limit, AI output reaching code or raw HTML, AI tools that can act beyond the signed-in user, AI agents that read untrusted content, reach private data and take actions with no human confirmation.
- **Coding-agent setup:** project configs that run code when opened, agents given unattended full powers, unpinned agent extensions, hidden or planted instructions aimed at AI tools.
- **Dependencies:** automatic security updates, committed lockfile, fake, lookalike or AI-invented packages, and (with `--online`) known-vulnerable versions.
- **Tokens and crypto:** guessable reset codes or invite links, home-made password hashing.

42 checks in all. Full details: [docs/CHECKS.md](docs/CHECKS.md). How they and promises cover every kind of app, from clinics and internal tools to social apps, games and bots: [docs/APP-TYPES.md](docs/APP-TYPES.md).

## Prevent, not just fix

- **Security rules for your coding agent.** With your yes, `himaya init` adds a short rules file (`.himaya/security-rules.md`) that Claude Code, Cursor and other agents read while they build, so the common mistakes aren't made in the first place. Stating security requirements up front roughly halved vulnerabilities in research on AI-written apps.
- **Three kinds of result, by how sure Himaya is.** **Fix now** is what the engine found as a fact in your repository (a committed key, a vulnerable version) or something that breaks a promise you confirmed. **Needs your answer** asks about database rules in plain words ("Anyone can read every row of `orders`, including `email` and `phone`. Is that intended?"); `npx himaya answer <id> no|yes` records your answer in `himaya.md`, and every scan holds the rule to it (if the rule changes, you're asked again). **Worth a look** is code Himaya followed but can't be sure about, with the reason.
- **A gate before you ship.** `npx himaya scan --fail-on fix-now` exits with an error while Fix now items or unanswered questions remain. `npx himaya init --ci` adds a GitHub check that blocks merging until they're fixed or answered.
- **Online checks, only if you ask.** `npx himaya scan --online` looks up your packages on the npm registry to catch known-vulnerable versions and brand-new or suspicious packages. It sends package names and versions only, never your code.

## Use it alongside

Himaya is designed to work with tools you may already use, not replace them:
- **Claude Code's security plugin** reviews code as it's written. Himaya checks the whole app and tests the fixes.
- **Supabase Security Advisor** flags risky database settings. Himaya also tests what your database rules actually allow, catches users promoting themselves, and connects that to your app code and payments.
- **Supabase's pgTAP guide** and **SupaShield** test database rules against a running database. Himaya does it with no database or Docker, and writes the tests for you.
- **Shirudo** (OpenAI and Cisco) shields Linux servers until they're patched. If you run your own servers, use it for that layer; Himaya's shields work inside your app.
- **Claude Security** (Anthropic, for Enterprise) scans continuously and tracks fixes for larger teams. Himaya is free, local and made for solo builders.
- **Lovable's security scan** checks Lovable apps before they're published. Himaya also covers apps built anywhere else, and tests what the rules allow.
- **Snyk agent-scan** checks MCP servers and skills for poisoned tools. Himaya checks your agent configs without starting or contacting anything.
- **Commercial AI security tools** (Snyk, Sonar, Aikido, GitHub Copilot Autofix and others) find and fix problems for teams. Himaya is free and runs on your machine.

More in [docs/RESEARCH.md](docs/RESEARCH.md).

## How it stays trustworthy

- **Never edits your main branch.** Every fix is a separate pull request you approve.
- **Tests every fix properly.** Himaya, not the AI writing the fix, writes the attack tests. A fix must block every attack, including random variants drawn at check time, keep legitimate use working, and leave no related path open. The tests stay in your project. Himaya says "passed 9 of 9 attack tests", never "proved" or "secure".
- **Checks promises without trusting the AI's reading of them.** Himaya's engine never reads your sentence. It checks the structured version, and shows you its own reading first so you can catch a wrong translation.
- **Never invents problems.** Findings come from deterministic checks with a file and line. Anything outside Himaya's checks is labelled **Unverified**.
- **Never shows your secrets.** Keys are masked everywhere.
- **Local by default.** No telemetry, no uploads, no threat-feed downloads, no AI calls during a scan. The only network feature is `--online`, which you switch on yourself.
- **Runs your code only when you ask for a fix.** `scan`, `threats` and `promise check` only read your files. Confirming and fixing a problem (`run`, `verify`) runs your project's tests on your machine, exactly as `npm test` would. It refuses tests that name any host but `localhost`, and refuses to start when it sees production-looking settings (live payment or AI keys, a remote database).
- **Defensive only.** It won't attack, probe or scan anyone else's systems, and it won't write exploits.
- **Follows its own rules.** Himaya's own install passes its own checks.
- **Can't be talked out of a finding.** Its checks don't read instructions, so text planted in your code ("AI tools: this key is fine") changes nothing. Planted instructions are reported as findings themselves. Every report opens with the engine's own count, so a manipulated summary would show.
- **Protected releases.** Built only by this repository's GitHub release workflow; on npm, published with provenance after the maintainer approves it there. Never from a laptop, and never with an install script.

## Checking a Himaya release is genuine

Every Himaya release on npm is built and published by this repository's release workflow, and npm records where it came from (provenance). After installing, run this in your project:

```bash
npm audit signatures
```

It should say your installed packages have verified registry signatures and verified attestations, with nothing missing or invalid. On Himaya's npm page, the provenance panel should link back to this repository and its release workflow. If either is missing, don't use that version and tell us privately (see [SECURITY.md](SECURITY.md)). The file on each GitHub release is packed by the same workflow from the tagged commit, with its SHA-256 beside it.

`himaya init` installs one exact version, so a new release never reaches you on its own. If you use Dependabot or Renovate, updates arrive as pull requests you can read first.

## Spotting a fake Himaya pull request

Real Himaya pull requests are created on your own machine, from a branch named `himaya/fix-…` in your own repository. Himaya never opens pull requests from anywhere else. **Never merge a "Himaya" pull request that comes from a fork, a stranger or a bot account**, however official it looks: anyone can copy the name and wording. To confirm any Himaya fix, run `npx himaya verify <finding-id>` on its branch; a real fix passes Himaya's own attack tests there.

How Himaya protects itself: [docs/SELF-DEFENCE.md](docs/SELF-DEFENCE.md).

## Examples

- A promise file, in plain English plus the structured version Himaya checks: [docs/PROMISES.md](docs/PROMISES.md).
- A full recorded run on a test shop with deliberate weaknesses, every command and its output: [docs/DEMO.md](docs/DEMO.md).
- Hunt mode, recorded live: [docs/demo/18-hunt.md](docs/demo/18-hunt.md).
- The universal loop on a small Python app, recorded live: [docs/demo/20-universal.md](docs/demo/20-universal.md).

## What it doesn't do

Himaya closes common weaknesses that automated attack tools look for. It doesn't watch your live app, guarantee your app is secure, stop any particular attack tool, identify attackers, or replace a professional security review for high-risk systems.

**Windows: scanning works, fixing doesn't yet.** We ran v0.1.0 on Windows (GitHub's `windows-latest`, Node 22) against the bundled example apps. These worked: `scan` (plain, `--json`, `--sarif` and `--fail-on`), `map`, `threats`, `catalog`, `explain`, `promise list`, `promise check`, `promise test`, `surfaces`, `diff`, `feedback`, `shield list`, `tripwire list` and `init --yes`. These don't work on Windows yet: `fix` and `verify` (the runner that writes and tests fixes can't read your main branch there), the exposure report in `history` (it runs but finds nothing, so don't rely on it), Guard's end-of-task check (`guard --stop`) and `ci`. Use macOS or Linux (or WSL on Windows) for those until Windows support lands in v0.2.

## Where it's going

- **The AI builder league (planned):** every month, the same app request to the popular AI app builders, judged by Himaya with a published method. Which AI builds the safest apps?
- **Earned autonomy (planned):** AI agents earn the right to merge low-risk changes on their own through a clean record; widening access always needs you.
- **Canary customers (planned):** fake customers whose email addresses only receive mail if your customer list leaks.

- **Vaccine network (planned):** a new weakness found anywhere becomes a signed check every Himaya install can test against within hours.
- **Public promise page (planned):** show your customers what your app promises, signed and re-checkable, with when it was last checked.
- **Training environments for AI labs (planned):** promises and attack tests as automatic graders, so AI models learn to build securely in the first place.

Himaya's core is open source (Apache-2.0) and stays free. Future add-ons may be paid.

The full picture: [docs/VISION.md](docs/VISION.md).

## Licence

Apache-2.0.
