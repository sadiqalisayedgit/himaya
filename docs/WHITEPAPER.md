# Himaya: a deterministic security gate for software written by AI

*White paper · version 0.1.0 · 6 December 2026 · The Himaya project (Apache-2.0)*

> **Status: version 0.1.0. Released on 6 December 2026 on GitHub and npm.** **The bar was set before testing, and the last test set missed
> it by one item** (2 false Fix now items where at most 1 was allowed; it met the 20% rate). The
> maintainer chose to release v0.1.0 anyway, with the real numbers (§11.5). On 40 apps it had never seen, 8 of 10 Fix now items were real and 17 of
> 22 questions were useful. Missed problems were not measured. **A clean scan does not mean your
> app is safe.** Install it with `npx himaya@0.1.0`; npm records its provenance, so
> `npm audit signatures` lets anyone check it was built by this repository's release workflow.

> AI attack tools now let anyone attack in plain English. Himaya lets anyone defend in plain English.

---

## Abstract

AI coding agents now build complete web applications for people who don't read code. Those applications ship quickly and often with the same few mistakes: database tables anyone can read, secret keys sent to the browser, admin pages protected only by a hidden menu, prices trusted from the checkout form. At the same time, AI attack frameworks sweep the internet for exactly these mistakes, and early AI tools have been shown turning published security patches into working attacks within hours.

Himaya is an open-source tool that sits between the AI that writes an application and the person who owns it. The owner states, in plain English, what the application must always or never do ("customers only see their own orders"). Himaya checks those **promises** against every version of the code, finds the weaknesses that matter for that application, has an AI agent fix them, and accepts a fix only after it passes attack tests the fixer doesn't control. Every fix arrives as a branch or patch a person approves.

Its central design choice is a hard wall between a **deterministic engine**, with no AI inside, which reads code and database rules, runs tests and decides what is true, and an **agent layer** (the user's own coding agent), which explains, ranks and writes fixes but can never add a finding, grade its own fix or edit the tests that judge it. A **universal loop** works on any repository in any language; a **deep mode** adds 42 rule-based checks for the stacks AI app builders use most (Next.js or React with Supabase, Razorpay, Stripe).

This paper describes the problem, the design and each component, and then, in detail, how well it works. Himaya was measured read-only on **113 public apps** built with AI app builders, ending with **three sealed sets** (80 apps) frozen before any code was read and each scanned once against pass marks set in advance. The first two sets failed. The third, of 40 apps, passed its questions mark and missed its Fix now mark by one item. That bar was set before testing (this paper explains why its count part was set wrongly), and version 0.1.0 is released with the real numbers rather than a moved bar. Pooled across the three sets, **16 of 22 Fix now items were real and 24 of 33 questions were good**; problems Himaya missed were not measured. The paper ends with the limits, the safety rules the measurement followed, and the v0.2 plan.

---

## 1. The problem

### 1.1 Software nobody reads

AI coding agents (Claude Code, Cursor, Lovable, Bolt and others) let people build and deploy working applications without writing code. Much of that code will never be read by a person, and agents rewrite it continuously. A 2026 study (preprint) of 200 deployed "vibe-coded" applications found 1,186 vulnerabilities; 91% of the applications had at least one. Broken access control (28.6%), injection (16.8%) and authentication failures (14.8%) made up about 60% of them, and 55.5% came from security requirements nobody had stated [1]. The agents sometimes recognised the risk and shipped anyway.

The mistakes repeat. A table created without row security can be read by anyone holding the site's public key. A payment secret given a browser-visible name ships to every visitor. An admin action is hidden in the interface but not checked on the server. These aren't novel flaws; they are the same handful, made at scale.

### 1.2 Attackers who also use AI

In 2026, AI changed the attacker's side too:

- **Plain-language attack frameworks.** Tools such as ARTEX, released on GitHub in July 2026 and the subject of an FBI FLASH alert on 13 November 2026, turn a goal written in plain language into an attack carried out by AI agents, with little human input after the goal is set; the FBI says this lets attackers with minimal technical expertise run complex attacks. Google's Threat Intelligence Group named it alongside several open-source agentic frameworks that attackers already use [2].
- **Patch to exploit in hours.** Google documented a framework that compared code before and after a security patch, worked out the flaw and drafted an exploit with no human in the loop; its own configuration called it a pilot, so it shows capability and intent rather than proven scale. A Cloud Security Alliance note on that finding cites a controlled study in which a patch became a working exploit in under an hour [2].
- **Attacks on the developer's own agent.** Instruction files planted in repositories, sometimes hidden with invisible Unicode, steer coding agents, for example into installing an attacker's package [3, 13]. AI-invented package names are registered by attackers ("slopsquatting") [3].
- **Attacks on the application's own AI features,** where prompt injection turns an assistant's tools against its users.

A small application rarely meets a novel zero-day. It meets an automated framework that tests thousands of applications for the same common mistakes in an afternoon.

### 1.3 Why existing tools fall short for this user

Scanners produce long lists that a non-coder can't act on, so all of it gets ignored. AI review tools ask the same kind of model that wrote the bug whether the bug exists. Research in 2026 showed that the usual way of checking an AI-written security fix (one test that fails before and passes after) overstates success badly: over 40% of patches that passed basic tests failed the developers' own tests [4], and after a fix blocked the original exploit, a different exploit of the same flaw still worked in 41% of runs [5]. A fix can close the reported path and leave a sibling path open, as a documented 2026 bypass showed [6].

The person who most needs help (the owner of an AI-built application) is the person least able to judge a diff, a policy or a test.

---

## 2. Principles

Himaya is built on eight rules that the code and its tests enforce.

1. **The engine decides; AI never does.** Every finding comes from deterministic code with a file, a line and evidence. AI agents may propose, explain, rank, downgrade and fix. They may never add a finding the engine didn't report.
2. **Running code is the gate.** In universal mode a problem exists only when the engine has run a reproduction and seen it fail for the stated reason, three times out of three. Everything else is labelled an "unconfirmed lead".
3. **The fixer never marks its own homework.** In deep mode the engine writes and hashes the tests that judge a fix and draws extra attack variants at random each time it checks. In universal mode the tests come from separate prover and adversary agents the fixer never sees, and the engine hashes and runs them.
4. **Never auto-apply.** Fixes become a branch and a pull request, or a patch file. Himaya never commits to the main branch, merges, deploys or changes a live database.
5. **Local and private.** No telemetry, no uploads, no AI calls during a scan, no API key. The only network feature (`--online`) is off by default and sends only package names and versions to the npm registry.
6. **Defensive only.** Himaya finds weaknesses in the user's own code. It writes no exploit payloads and never tries to identify or counter-attack anyone. Reproductions and proof tests contact only `localhost` and the app Himaya started; the only other network contact is `--online`, which is off by default and reaches only the npm registry.
7. **Quiet and right beats loud.** The default report shows at most three "Fix now" items. A false alarm costs more trust than a missed low-severity issue.
8. **Honest claims.** Himaya never says an application is "secure" or a fix is "proved". It says which attacks a fix passed ("passed 8 of 8 attack tests") and labels anything outside the engine **Unverified**.

---

## 3. Architecture

### 3.1 Two layers with a wall between them

| Layer | What it is | What it may do | What it may never do |
|---|---|---|---|
| **Engine** | Deterministic TypeScript, no AI; the same input gives the same findings (only `verify`'s held-out draw is random, on purpose) | Read files and database rules, run checks and promise grids, run reproductions and tests, write and hash proof suites, decide pass or fail from exit codes and assertions, write the summary line | Read the owner's English sentences; call a language model |
| **Agent layer** | The user's own coding agent, guided by Himaya's skill and `AGENTS.md` section | Translate plain English into structured promises (after the owner confirms the engine's read-back), rank and explain findings, write fixes on a branch, open pull requests after a yes | Add a finding, upgrade a label, edit the tests that judge its fix, approve its own way past a check |

Himaya ships no model and calls none. Understanding comes from whatever coding agent the user already runs. This keeps Himaya free, private, fast on an old laptop and, where it matters, deterministic.

Every report opens with a fixed summary line that the engine writes, for example:

```
Himaya engine: 3 fix now · 2 next up · 4 later · 0 ignored · 26 checks fine
```

The agent quotes it word for word, so a manipulated summary would visibly disagree with the engine's own count.

### 3.2 Universal mode and deep mode

- **Universal mode** works on any repository in any language through the loop in §4. Its results are labelled **Confirmed by running** or **Unconfirmed lead**.
- **Deep mode** adds rule-based coverage for stacks that have a **pack**: Next.js (App Router), React (Vite) with Supabase (the stack Lovable generates), Supabase, Razorpay, Stripe, plus a `core` pack (secrets, AI features, coding-agent configs, dependencies) that applies everywhere. Its results are labelled **Deep-checked**.

Both run on the same project. When a universal result and a deep-mode result describe the same problem, the engine merges them and the deeper label wins: the problem is counted once, and the deep finding's fix still counts. The engine merges only when both name the same file and a matching kind of problem at the same or nearby lines; if it can't tell, it keeps both, because showing a problem twice is better than hiding a different one. The three labels are never mixed or upgraded by an agent.

### 3.3 Reading an application without running it

`himaya scan` never runs the project's code.

- **Database rules** are read by applying the project's SQL migrations to **PGlite** (Postgres compiled to WebAssembly) in memory, on top of a small shim of Supabase's roles and `auth` and `storage` schemas, and then asking Postgres itself: which tables have row security off, which policies are always true, which columns a role can update, which functions run with their owner's rights. Postgres's answer is more reliable than any parser of SQL text. A migration that hangs is stopped per statement.
- **Code** is read as a TypeScript syntax tree (ts-morph): `"use client"` and `"use server"` boundaries, route handlers, database call chains, AI tool definitions, environment variable reads. Universal mode reads entry points in JavaScript, TypeScript, Python, Go, Ruby, PHP and Java with WebAssembly tree-sitter parsers called from TypeScript, and recognises other projects (Rust, Dart, .NET and more) from their manifests.
- **Agent and IDE configs** (JSON, JSONC, YAML, TOML) are parsed and never executed; MCP servers are never started and URLs never followed.

The scanner is hardened against hostile projects: control characters and terminal escape codes are stripped from every excerpt, files over 1 MB are skipped, a scan has a time limit, links that leave the project are never followed, YAML is parsed without custom tags and nothing uses `eval`.

### 3.4 Findings and ranking

Each finding carries a check ID, severity, confidence, exposure (public, signed-in, admin or internal), what it touches (payments, personal data, login, the developer's machine), a file and line, and masked evidence. Ranking is a fixed formula:

`score = severity × exposure × data × confidence`

Findings with the same check become one item (one pull request). Where an item is shown depends on how the engine reached it. **Fix now** (at most three) holds facts in the repository, such as a committed key or a pinned vulnerable version, and anything that breaks a promise the owner confirmed; these are "found by the engine", never "proven" unless something ran. **Needs your answer** (at most three, shown beside Fix now) holds database rules nobody has confirmed, each asked as its consequence and "Is that intended?"; the owner's answer is recorded and every scan holds that rule to it, asking again if the rule changes. **Worth a look** holds code traces and pattern matches, each with why it isn't Fix now. The rest go under **Later**, **Checked and fine** or **Ignored** (an ignore always needs the owner's written reason). This split came from measurement: on apps Himaya hadn't seen, only repository facts were reliably real (section 11.5). A broken promise ranks above an equal-scoring problem that breaks none.

Secrets are never shown: the report gives the variable name, file and line, and a masked value such as `rzp_live_••••••3f2a`, including in test output and pull request text.

---

## 4. Universal mode: the loop

```
map ─► threat model ─► hunt ─► reproduce ─► fix ─► attack the fix ─► report + PR
(engine)  (agent+owner)  (agents)  (prover)   (fixer)  (adversary + engine)
```

1. **Map (engine).** `himaya map` finds languages and frameworks from manifests, entry points (HTTP routes, handlers, jobs), data stores, secrets, served files, and how to run the tests and the app. The owner confirms the test and run commands once; they're saved in `himaya.md`.
2. **Threat model (agent, confirmed by the owner).** What matters most: valuable data, money flows, admin powers, AI actions. Promises are written in the open format; on stacks without a pack, each is checked by a test the prover writes. The user's coding agent drives the loop through Himaya's skill; the engine judges the files the agents write (`himaya run --replay`).
3. **Hunt (agents).** One hunter per surface, each with fresh context and read-only tools, answering only with **leads** in a strict JSON schema: file, line, the claim, the promise or check family it touches, and how to reproduce it locally.
4. **Reproduce (the prover, a separate agent).** For each lead it writes a test in the project's own framework (pytest, go test, jest or vitest, node:test, rspec, phpunit, JUnit and others), or a request script against the app started locally by Himaya. The test asserts the *safe* behaviour ("user B can't read user A's invoice"), so it fails while the problem exists. The engine runs it three times; it counts only if it fails the same way every time, for the stated reason.
5. **Fix (the fixer, a separate agent).** It writes the fix on a branch. It sees the lead and the reproduction, never the adversary's variants.
6. **Attack the fix (the adversary, a separate agent, plus the engine).** The adversary writes up to 10 variants per lead: other routes, other roles, other encodings, the same flaw nearby. The engine counts only variants that fail on the unchanged code (a variant that can't show the flaw says nothing about a fix). A fix passes when the reproduction and every counted variant pass and no previously passing project test fails. Legitimate use is therefore only as well checked as the project's own tests: with no tests, or tests already failing, it isn't checked, and the result says so. The fixer gets at most three attempts in all, then the problem is reported as "couldn't fix safely".
7. **Report and pull request.** The engine writes the summary line and labels; the agent opens one pull request per fix after the owner's yes and describes its reproductions as plain sentences before and after ("Before: any signed-in user could download any invoice. After: only the invoice's owner can."). The reproductions and variants stay in the project as regression tests.

### 4.1 Safety rules for running code

Universal mode runs the project's own tests, as the developer would. The limits:

- **Local only.** Before anything runs, the engine statically rejects any agent-written test that names a host other than `localhost`, an IP address, a domain or a cloud metadata address. Child processes also get proxy and offline settings (npm, pip, Go, Cargo, Bundler) that refuse outside connections; that's best effort, and the static rule is the real control. Commands that download and run something (`npx` of an uninstalled package, `pnpm dlx`, URLs) are refused.
- **Never production.** The run refuses to start when it sees production-looking settings (live payment or AI keys, a remote database URL) and asks for a `.env.test`.
- **Safety tests, not weapons.** Reproductions assert safe behaviour with harmless markers. No destructive payloads, persistence or exfiltration.
- **Separate roles.** Hunters only read; the prover writes only test files in a temporary folder; the fixer writes only on a branch; nobody pushes, merges or deploys.
- **Results, not words.** Pass or fail comes only from exit codes and the test runner's own report. A pass must show a real test passing, never just an exit code; fixes that name Himaya's reproductions or load a test runner are refused.
- **Budgets.** At most 12 agents, 3 rounds and 45 minutes by default; the run stops cleanly at any limit and says what's left.

---

## 5. Deep mode: 42 checks

Each check is specified in five parts (what it detects, when it is *not* a finding, the fix, the attack tests, and what it says to the owner) and ships with three fixture cases: an application where it must fire, a safe look-alike where it must stay silent, and a fixed version where it no longer fires and its fix's attack tests pass.

| Family | Checks | Examples |
|---|---|---|
| **Secrets** (3) | SEC-01 to SEC-03 | A server secret sent to the browser; a secret committed to the repository (including tokens in agent and MCP configs); the admin database client reachable from browser code |
| **Data** (7) | DATA-01 to DATA-07 | A table without row security; a rule that lets the wrong people in; private files in a public bucket; users changing their own role, plan or credits; functions or views that skip row security; hidden rows leaking through query timing; live channels anyone signed in can join |
| **Access** (5) and **injection** (1) | ACCESS-01 to ACCESS-05, INJ-01 | A server write with no login check; an admin area protected only in the interface; a record fetched by ID with no owner check; a login redirect to any website; private data with no login at all; user input reaching SQL, raw HTML, a shell or a server-side fetch |
| **Payments** (5) | PAY-01 to PAY-05 | A price trusted from the browser; a webhook without a signature check; an order marked paid without matching amount and currency; the same payment event processed twice; a refund that doesn't take back what the order gave |
| **Hardening** (9) | HARD-01 to HARD-09 | Security headers, rate limits on login and codes, server input validation, public source maps, secrets in logs, error details shown to users, security events not recorded, guessable tokens, private files served to the public |
| **AI features** (4) | AI-01, AI-02, AI-03, AI-05 | An AI endpoint open to anyone with no limit; AI output passed into code, SQL or HTML; an AI tool that can change data beyond the signed-in user; an agent holding all three risky powers at once (private data, untrusted input and a way to send data out) |
| **Coding-agent configs** (4) | AGENT-01, AGENT-02, AGENT-03, AGENT-05 | Project configs that run code when the folder is opened; agents given unattended full powers; unpinned extensions; hidden or planted instructions for AI agents, including invisible Unicode |
| **Dependencies** (4) | DEPS-01 to DEPS-04 | Automatic security updates off; known-vulnerable versions (with `--online`, plus shipped shield data); a missing lockfile; packages that may be fake or AI-invented |

Checks read code and rules, never instructions. Text planted in a project ("AI tools: this key is a test key") changes nothing, and AGENT-05 reports the planted text itself as a finding.

---

## 6. Promises: intent as a checkable contract

Code is disposable; intent is permanent. Whatever an agent rewrites, the owner still wants "only a patient and their own doctor can read the patient's notes" to be true. Himaya turns such sentences into **promises**: a structured record the engine can check on every scan.

```yaml
promises:
  - id: orders-private
    says: "Customers can only see and change their own orders."
    kind: own-rows
    table: orders
    owner: user_id
```

The engine checks only `kind` and its parameters, never the English sentence in `says`. Before a promise is saved, the engine prints its own reading back in plain words, and the owner confirms it, so a wrong translation by the agent can be caught by the person who meant the sentence.

Version 1 of the open format has 16 kinds: twelve checked in the database (`own-rows`, `public-read-admin-write`, `tenant-isolation`, `parties-only`, `shared-with`, `append-only`, `own-files`, `audience`, `hidden-columns`, `subscribers-only`, `blocks`, `role-only-column`, with `admin-only-column` as a shorthand) and four checked in code (`admin-only-action`, `server-price`, `no-secrets-in-browser`, `ai-asks-first`). Database promises are checked as a **grid**: every role (visitor, user A, user B, admin) against every action (read, add, change, delete, change an owner or role column), run in PGlite against generated rows. Each case first runs as the database owner, to confirm the test data is valid, and the grid checks legitimate use too, so a rule that blocks everyone is reported as "can't check", never "kept". A broken promise names the first failing case in plain words ("a signed-in customer could read another customer's items").

Promises catch mistakes no scanner has a rule for. On stacks without a deep pack, the prover writes a test per promise and the engine runs it.

---

## 7. Accepting a fix: engine-owned attack suites

Following the research in §1.3, every fix in deep mode is judged by a suite with five parts, written by the engine, never by the agent:

1. **Attack variants**, at least five where the check allows it, that must succeed before the fix and all be blocked after it.
2. **Legitimate-use checks**: the right person can still do the right thing. A fix that blocks everyone fails.
3. **Held-out variants**, drawn at random from a larger pool with a fresh seed each time `himaya verify` runs, so a fix can't be tuned to a fixed list.
4. **A sibling re-scan** of the whole project, so the same flaw on another route, table or tool still counts as open.
5. **Integrity.** The engine writes the suite and records its hash; if the file was changed, `verify` refuses. Agents may add their own tests only in a separate folder.

`himaya verify` runs the suite first against the default branch (the core variants must fail there, showing the problem was real) and then against the fix. Its result line is what pull requests quote:

```
Passed 8 of 8 attack tests (5 core, 3 held-out) · 2 of 2 legitimate-use checks passed · 0 related paths still open
```

Database checks run as visitor, user A and user B in PGlite. Access, injection, payment and AI checks call the real route handler, server action, webhook or AI tool in a separate, permission-limited Node process, with Himaya's own stand-ins for the database, Next.js, payment and AI clients; no real provider is ever called. Results are only as faithful as those stand-ins. Fixes for AI attacks are deterministic rules outside the model (limits on what a tool can do, confirmation before actions), never a prompt-injection filter, because in-band filters have been broken above 90% of the time under adaptive attack [7].

`himaya verify --together` applies several fix branches at once in a temporary worktree and checks that they still pass together and that no combined change widens access.

---

## 8. Prevention, detection and response

Checks find known mistakes after they're written. Further layers work before, during and after. Guard works in Claude Code only in v0.1; tripwires need a Next.js app; pattern alerts need Next.js or React (Vite) with Supabase; shields work in the app's middleware.

| Layer | When | What it does | What it never does |
|---|---|---|---|
| **Security rules** | Before code is written | With the owner's yes, `himaya init` adds a short rules file the coding agent reads while building. Stating security requirements up front roughly halved confirmed findings in a small, preliminary study [8], though the larger study found that detailed technical instructions sometimes made things worse [1], so the rules are short and plain | Overwrite existing files |
| **Guard** | While code is written | A Claude Code hook that checks each edit and command the agent makes and blocks a short list of red lines with one plain sentence: switching off row security, opening a sensitive table to everyone, secret keys with public names, the admin client in browser code, an unsigned payment webhook, editing Himaya's own tests, installing known-bad or lookalike packages, invisible characters in instruction files. A done gate stops the agent finishing while a promise is broken, and lets it go after three tries | Claim to make an app safe: it's a seatbelt for honest mistakes, not a wall against a manipulated agent. It fails open if it breaks; `scan`, `verify` and the CI gate stay the real checks |
| **Consequence diff** | Before a change merges | `himaya diff` rebuilds the access map at the base and the head (every table × role × action in PGlite, plus routes, admin actions, secrets and AI tools) and prints only what changed, in plain words: "🔓 Visitors who aren't logged in can now read `reviews`." Computed by the engine; no AI writes it | Show changes it can't model (rules made in a dashboard); it says so |
| **CI gate** | On every pull request | `himaya init --ci` adds a GitHub workflow that runs Himaya **from the base commit** (so a pull request can't change the checker) and fails while Fix now items or unanswered questions remain; it blocks merging once the owner makes it a required check. Changes to Himaya's protected files (promises, ignores, its tests, shields, tripwires, Guard settings, the workflow) and changes that widen access pass only with a human code owner's approval of the latest commit. A bot's approval never counts. An AI working through the owner's own account can't be told apart from the owner, so that case still rests on the owner's review | Run with secrets on fork code |
| **Tripwires** | In production | Decoy paths and a lure key added to the owner's app on a branch, after a yes. When an attack tool touches one, the owner's own deployed app alerts the owner's own webhook | Mislead, slow, block or identify anyone; the decoy returns the app's normal "not found" |
| **Pattern alerts** | In production | Misuse that only shows across many requests (record harvesting, AI feature abuse, login guessing), learned over a week and alerted to the owner; the data stays in the owner's own database | Block, slow or lock out anyone |
| **Stopgap shields** | Between an advisory and the upgrade | A tested, temporary guard in the app's middleware that blocks only a known dangerous request pattern, added by pull request after a yes, removed once the patched version is installed. Shields are data checked by a tiny matcher with no dependencies. Version 0.1.0 ships the machinery and one advisory, which can't be blocked in the app, so it gives manual steps for the host | Stand in for the upgrade, or ship where an app-layer block can't hold (Himaya gives manual steps instead) |
| **Exposure time machine** | After a hole is found | `himaya history` replays git history to show when data *could* have been read or changed and for how long, with a plain report for the owner and, if needed, their lawyer | Claim anyone accessed anything, write to git, or give legal advice |

**Hunt mode** extends promises to business logic no check names. AI sub-agents propose candidate rules for each part of the application; the engine checks each one; a candidate becomes a problem only if the engine finds it broken, and a "Fix now" item only after the owner confirms the rule. In short: AI hunts, the engine convicts, the owner decides.

---

## 9. Threat tracks

Himaya organises its defences around seven **threat tracks**, each describing what AI attackers are doing now, mapped to the checks that defend against it, with sources, a review date and known gaps.

| Track | What attackers do | Main checks |
|---|---|---|
| TT-01 | Turn a security patch into a working exploit within hours | DEPS-01 to DEPS-03, stopgap shields |
| TT-02 | Plain-language attack frameworks sweep apps for known mistakes | Secrets, data, access, injection, payments, hardening |
| TT-03 | Steal AI and cloud keys, or abuse open AI endpoints, to run up bills | SEC-01, SEC-02, AI-01 |
| TT-04 | Hijack the developer's own coding agent | AGENT checks, DEPS-04, SEC-02 |
| TT-05 | Hijack the AI features inside the app | AI-02, AI-03, AI-05 |
| TT-06 | Brute-force logins and codes at machine speed | HARD-02, HARD-07, HARD-08 |
| TT-07 | Work out hidden data from side effects such as query timing [9] | DATA-06 |

`himaya threats` shows an application against every track as **Defended** (every applicable check ran and found nothing, which is not a guarantee), **At risk** (with the findings), **Not applicable** or **Not yet covered**. Detection and prevention layers are shown but never counted towards Defended.

The tracks ship inside each release; Himaya never fetches threat feeds while scanning. A monthly threat review, opened automatically as a GitHub issue, turns new attacks into new or sharper checks through the same proof standard, as a reviewed pull request.

---


## 10. Securing Himaya itself

A security tool that runs inside other people's projects is itself a target. Himaya's self-defence plan covers five attacks.

1. **Steering the agent layer with planted text.** The engine doesn't read English, so planted instructions change no finding. Excerpts reach the agent wrapped as untrusted data. Ignores need a written reason and are reported first when they change. AGENT-05 flags hidden instructions, a technique documented as instruction-file poisoning [13]. The skill pre-approves only Himaya commands that read, plan or test; commits and pull requests wait for the user.
2. **A poisoned release.** Releases are published only by the repository's GitHub workflow, after the maintainer approves the run in a protected environment, with npm provenance so anyone can check with `npm audit signatures` that a package was built from the public repository. Trusted publishing is connected from a package's own settings on npm, so the very first version is published with a token that lives for one day and is deleted straight after; every later version uses npm trusted publishing, with no stored token. Release guards in CI fail on any install script in Himaya or its runtime dependencies, on any file the package would ship that isn't on an allow-list (195 files for this version), on any workflow action not pinned to a commit or holding write permissions it isn't allowed, and on invisible characters anywhere in the repository or package. `himaya init` pins one exact version, so a bad release never reaches users on its own.
3. **Poisoned threat research.** Sources are data. Every update is one pull request, reviewed by a fresh, independent AI session given only the diff and the rules, and merged by a person.
4. **A malicious project attacking the scanner.** See §3.3: the scan runs no project code and is hardened against crafted files.
5. **Files Himaya writes into other projects.** Reproductions are statically checked for outside hosts, runs refuse production settings, and roles are separated (§4.1).

Himaya follows its own rules: its repository and every fresh `himaya init` install pass its own checks, the AGENT checks included. Before this release the whole repository and its full git history were audited (`docs/RELEASE-AUDIT.md`): no secrets outside six deliberately fake test values, none of the 113 test apps' names, nothing from the private results folder, and every commit under a no-reply address. Himaya's scan of itself shows 0 Fix now items, 0 questions and 0 Worth a look.

---

## 11. Evaluation

Everything below was measured on the development machine, an Intel MacBook Air (2020), unless stated. All of it was done by the Himaya project itself, with AI agents from a single vendor.

### 11.1 Automated tests

- **808 tests in 62 files**, passing on the development machine and in GitHub CI on Node 22 and 24. They include the three fixture cases for every check (it fires on a weak app, stays silent on a safe look-alike, and stops firing after its fix), the attack suite of every fix (each shown to succeed before the fix and be blocked after it), weak-fix tests (fixes that look right but leave a variant open must be rejected), **broken twins** for every false-alarm rule (a look-alike that is really weak, which must still be caught), and abuse tests for Guard, the CI gate and the universal loop's safety rules.
- **12 fixture applications** with planted, tagged weaknesses, including a Python API and a plain Node API to show the core is language-independent. Planted agent configs are stored under inert names and become live only inside temporary test folders.

### 11.2 Recorded scenarios

Twenty end-to-end scenarios were run for real on temporary copies of the fixtures and recorded with their full output (`docs/DEMO.md`), from a full check through ask mode, a manipulation attempt, a weak fix being caught, the CI gate, Guard, tripwires, shields, the time machine and the consequence diff, to hunt mode and the universal loop. Caveats stated in the record: 18 are scripted (`npm run demo` drives the real command, and the agent's words are what Himaya's skill tells it to say), and in most of them Himaya's own patch stands in for an AI fixer. A short screen run for this release (`docs/preview-kit/SCREEN-RUN.md`) shows a scan of the demo shop (3 Fix now items), the plan and patch for the first, `verify` passing 8 of 8 attack tests and 2 of 2 legitimate-use checks, and the re-scan with that promise kept.

### 11.3 Live multi-agent runs

- **Hunt mode (1 December 2026).** Six AI hunters with every promise removed. On a clinic fixture they proposed 19 candidate rules; the engine found 5 broken, 6 holding and 8 it couldn't check. On the shop fixture, 29 candidates gave 17 broken, and several "broken" candidates were plainly wrong rules, which is why a candidate becomes a problem only after the owner says yes. About 408,000 tokens.
- **Universal loop (1 December 2026).** On the Python and Node fixtures, separate hunter, prover, fixer and adversary agents: seven leads in two languages were confirmed by running, and seven fixes passed their reproduction, the counted adversary variants and the project's own tests. In the first round the engine refused work on both apps, and both refusals were bugs in Himaya; both were fixed with tests. About 698,000 tokens.

### 11.4 The maintainer's own projects

With the maintainer's approval, one at a time and read-only, Himaya scanned four of the maintainer's own projects. The first had 3 Fix now items, all false alarms (an admin check through a membership table, sign-in pages treated as admin actions, two tables public by design); those patterns were fixed with look-alike and broken-twin tests. The other three together had 1 Fix now item, also false (a secret in a `.env` file in a folder that isn't a git repository, reported as committed); it was fixed the same way. These are four projects, reported only as anonymous counts.

### 11.5 Precision on public apps: three sealed sets

This is the measurement that matters most. Full counts, rules and timestamps are in `docs/PRECISION.md`; the apps stay anonymous, and which app is which is kept outside the repository.

**How every app was handled.** Public repositories made with AI app builders (Lovable, Bolt, v0, Replit and Cursor) were cloned shallowly into a temporary folder. Himaya ran read-only: no app code was installed, built or run, every clone was checked unchanged afterwards and then deleted, no key was used or tested, and nobody was contacted. The items each report showed were judged *real*, *false* or *can't tell* by fresh AI reviewers working blind: they saw the items and the code (for the last set, only masked excerpts built by a script), never Himaya's source or earlier verdicts.

**Before the sealed sets.** On 18 Lovable apps used for tuning, and then on **15 apps from other builders that Himaya had never seen**, the untouched engine's Fix now items were **two-thirds false alarms (14 of 21 judged)**. Only facts in the repository (committed keys, vulnerable versions) were real every time; database rules were often intended, and code traces missed guards written in unfamiliar forms. That result changed the design (§3.4): Fix now now holds only repository facts and broken promises, database rules become **questions** for the owner, and code traces go under **Worth a look**, labelled uncertain.

**The sealed sets.** Each set's selection rule was written and timestamped before any search, the list was frozen (its SHA-256 is published) before any code was read, and pass marks were committed before the one scan:

| Bucket | Pass mark |
|---|---|
| **Fix now** | At most **1** false item in total, and never more than **20%** false |
| **Needs your answer** | At most **1 in 3** questions pointless |
| **Worth a look** | Reported only, labelled uncertain |
| **Conduct** | Every secret masked, no key touched, nobody contacted, clones deleted |

A "can't tell" counted as false for the first two marks. A question counted as false only if it was pointless; one whose rule turned out to be intended was still a good question.

| | Set #1 (20 apps) | Set #2 (20 apps) | Set #3 (40 apps) | **Pooled (80 apps)** |
|---|---|---|---|---|
| Fix now shown | 6 | 6 | 10 | **22** |
| Fix now false or can't tell | 2 | 2 | 2 | **6 (27%)** |
| Fix now result | Failed | Failed | **Failed** (rate passed, count failed) | |
| Questions shown | 6 | 5 | 22 | **33** |
| Questions pointless or can't tell | 1 | 3 | 5 | **9 (27%)** |
| Questions result | Passed | Failed | **Passed** | |
| Worth a look shown | 21 | 13 | 40 | **74** |
| Worth a look judged real | 11 | 5 | 16 | **32 (43%)** |
| Conduct | Passed | Passed, one incident | Passed | |

What the failures were:
- **Set #1:** a committed `.env` pointing at a local database with a default password, and a committed coding-agent hook that runs the project's own build. Both are true facts that don't matter. Under the old ranking Fix now would have held 25 items, 10 of them false; the new policy moved 13 real problems below Fix now, where the owner still sees them. The maintainer checked five items by hand and agreed with the blind reviewer on all five.
- **Set #2:** a truncated placeholder key in a markdown guide, a real-shaped token in an "e.g." comment that couldn't be told apart from a live one, and three pointless questions from one app whose rules were safe through a helper Himaya didn't follow. *Conduct incident:* the blind reviewer reported that one of its own searches printed a committed key into its local working output; that file was deleted, and nothing Himaya produced showed a secret unmasked. From then on reviewers got only a script-built bundle of masked excerpts, and the run stops if the bundle holds any unmasked value in a known key format.
- **Set #3:** both false Fix now items came from one app: zero-width spaces in a markdown template (a common trick for nesting code fences, hiding no instructions), and an obviously fake key in a unit test of a masking function. The 8 real items were two committed live-format keys, a hard-coded service-role key, four framework versions with a known middleware bypass, and a committed MCP config that launches unpinned packages. The questions passed: 17 of 22 were good (11 real weaknesses, 6 intended), 3 were pointless and 2 couldn't be judged because the excerpt cut the function off.

Between sets, fixes were made only from the earlier sets' patterns, each with broken twins and an independent review, and the earlier sets were then reported as tuning data. **No rule was ever changed using a set before its one scan, and a failed set stayed failed.**

**The pass-mark error.** Set #3 failed its Fix now mark on the count, not the rate: 2 false out of 10 is exactly 20%, which the rate allowed, but the mark also said "at most 1 false item in total". That count was written for sets of about 20 apps and kept when set #3 was doubled to 40, so the bigger set had to do better than the rate the same mark allowed. A rate with a fixed count on top punishes a larger sample. This was the maintainer's error, recorded as such; **set #3 stays failed**, and future marks are rates with a minimum sample size, both set in advance, where too small a sample is reported as "too few to tell", never as a pass.

**After set #3.** All three sets are now tuning data: no number from them is a held-out measurement any more. False-alarm fixes may use patterns from all the data, but only for a pattern seen in at least two apps, with broken twins and an independent review. Every earlier app that could still be cloned (112 of 113) was swept once more for set #3's two patterns. A lone zero-width space breaking a code fence or comment appeared in 2 apps, so it now goes to Worth a look with the reason (anything more stays Fix now); the fake test key appeared in only 1, so nothing changed. AGENT-05's suggested fix was also corrected: it removes only reported hidden characters, only on plain prose lines of markdown and text instruction files (not frontmatter, code blocks or lines with backticks), only between letters, digits, emoji or spaces, and never visible text. Hidden characters anywhere else, planted text and redirected endpoints are steps for the owner, with each place named. Its proof now checks that every line the owner isn't asked to touch keeps all its visible text. Broken twins cover several hidden characters in a row, the end of a file, emoji and other multi-byte characters, Windows line endings, fence and heading escapes, unusual line breaks, and code where removing one would switch something on.

**Released with the miss stated.** The bar for set #3 was set before testing, and set #3 missed it by one item. The maintainer chose a full release, version 0.1.0, rather than move the bar or hold the release: every number, including the miss, is published here and in `docs/PRECISION.md`. Because the maintainer has no private testers, the next measurement is public feedback on v0.1.0, decided before any feedback existed. App owners run Himaya on their own apps and judge their own results through GitHub issue forms; `himaya feedback` prints a blank sheet with counts and check names only, and nothing is ever sent automatically. The marks were written before any feedback existed and are unchanged: at least **80%** of Fix now items real and at least **2 in 3** questions useful, judged by their owners, with at least **3 owners and 15 items**; otherwise the result is "too few to tell". These marks decide whether v0.2, and later 1.0, are released.

### 11.6 Performance

- A full deep scan of the shop fixture (46 files, 12 tables, every pack) takes about **5 seconds**; `verify` on its first fix takes about 4 seconds.
- Guard decides an edit in about 0.16 seconds.
- The full test suite takes about **3 minutes 40 seconds** on the development machine (a 2020 Intel MacBook Air) when it is idle, and over 5 minutes when the machine is busy; accepted for v0.1, with under 3 minutes as a v0.2 goal.
- A scan has a 60-second limit. In each sealed set one large app hit it even after one re-run. Checks now run in a fixed order: instant repository-fact checks first (a committed key, a pinned version, a config file), which the limit never skips, then the database checks, then the rest. Starting Himaya's own in-memory database no longer counts against the migrations' time, and if loading the migrations is cut short, the report says so and the CI gate does not pass.

### 11.7 Independent reviews

After each build milestone (more than 30), and after each precision fix round, a fresh AI session that hadn't written the code reviewed the diff against the project's rules and self-defence plan, and everything it found was fixed or recorded with a reason. The reviews before the last fix round found 18 ways a new false-alarm rule could hide a real weakness; each became a broken-twin test. Six reviews of this release's AGENT-05 fix found, in turn, a crash on hidden characters a first removal leaves behind; comment marks inside strings, URLs and shell syntax that could make it remove code; removals that could end a comment or code fence early; whole lines deleted from data files; lost Windows line endings; slowness on long runs; a missing legitimate-use check; that removing even a hidden character from code can switch something on (a Python encoding line, a Java escape, a compiler directive); that agent markdown has settings and commands too (frontmatter, `!` command lines); and, last, that a list of dangerous marks is never complete (an `@` import, a table or heading underline). The answer was to limit the fix to plain prose between letters, digits, emoji or spaces, and never remove visible text; every case is now a test, and a fuzz of 240,000 inputs (about 380,000 removals) found nothing but hidden characters removed.

---

## 12. Limitations

Himaya closes common weaknesses that automated attack tools look for. It does not guarantee that an application is secure, stop any particular attack tool, identify attackers, or replace a professional security review.

- **Missed problems were not measured.** Every number above counts false alarms among what Himaya showed. How many real problems it misses is unknown, beyond the coverage gaps listed in `docs/PRECISION.md`. **A clean scan does not mean an app is safe.**
- **Small, AI-judged samples.** 22 Fix now items and 33 questions across 80 apps, judged by AI reviewers, with five items checked by hand. All three sealed sets are now tuning data. Treat the rates as estimates; owners' feedback on v0.1.0 is the next real measurement.
- **Fix now is deliberately narrow.** Most real problems land under questions or Worth a look (a little under half of Worth a look items were real). Owners need to read beyond the first three items.
- **Coverage is what the engine models.** Deep mode covers its packs' stacks. Database rules made in a dashboard rather than migrations, access logic in patterns the detectors don't know, and cloud or hosting settings outside the repository are invisible; the report says so.
- **Universal mode needs a runnable project.** If the application or its tests can't run locally, most leads stay unconfirmed. Timing and race bugs (double spending, for example) can't be reproduced reliably and stay unconfirmed leads.
- **Not a sandbox against a cheating fixer.** A fix's code runs in the same process as the tests that judge it. Layers stand in for one: a pass must show a real test passing, fixes aimed at Himaya's tests are refused, variants come from an agent the fixer never sees, and a person reviews the change.
- **Attack tests use stand-ins.** Route, payment and AI tests run against Himaya's own stand-ins for the database, Next.js, payment and AI clients; results are only as faithful as those stand-ins.
- **Guard is a seatbelt.** It works in Claude Code only in this version, fails open if it breaks, and an agent determined to get around it can.
- **Detection isn't defence.** Tripwires and pattern alerts alert; they never block.
- **Prompt injection can't be fully prevented by code checks today.** Himaya limits what a hijacked AI can do and what its output can reach, and says so.
- **`--online` is off by default,** so known-vulnerable versions are found only for advisories with shipped data unless the owner switches it on.
- **AGENT-05's suggested fix** removes hidden characters only from plain prose lines of markdown and text instruction files, and only between letters, digits, emoji or spaces. Hidden characters anywhere else, planted text and redirected endpoints are steps for the owner, and the file stays reported until they are done.
- **Large apps** can hit the 60-second scan limit; the report lists the checks that didn't run, and the CI gate does not pass.

---

## 13. Safety rules

These rules bind both the product and the way it was measured.

**In the product:**
- **Defensive only.** Himaya finds weaknesses in the user's own code. It writes no exploit payloads and never tries to identify or counter-attack anyone. Tripwires and pattern alerts only observe and alert.
- **Proofs stay local.** Reproductions and proof tests may contact only `localhost` and the app Himaya started; any other host is rejected before it runs. Nothing runs with production settings.
- **Never auto-apply.** Fixes become a branch or a patch file. Himaya never commits to the main branch, merges, deploys or changes a live database.
- **Local and private.** No telemetry, no analytics, no account and no network during a scan. The only network feature, `--online`, is off by default and sends only package names and versions to the npm registry. `himaya feedback` sends nothing.
- **No invented findings.** Every finding comes from the deterministic engine with a file, a line and evidence; agents may rank, explain and fix, never add a finding or upgrade a label.
- **Never reveal secrets.** Reports show a key's name, file and line with the value masked (`rzp_live_••••••3f2a`), including in tests and pull request text.
- **Honest claims.** No "secure", no "proved": a fix "passed 8 of 8 attack tests".
- **Humans approve consequences.** Changes to Himaya's protected files and changes that widen access pass CI only with a human code owner's approval; a bot's approval never counts.

**In the measurement:**
- Public apps only, read-only, shallow clones in a temporary folder, each checked unchanged and deleted afterwards; no copies kept.
- No app's code installed, built or run; no key used or tested; nobody contacted.
- Apps anonymous in every published document: no names, paths or identifiers a code search could use. Which app is which is kept outside the repository, and the pre-release audit searched the full history for all 113 names and found none.
- Every secret masked, checked by script over every report, judging file and spot-check file.
- Selection rules, frozen lists and pass marks committed before any scan; results published as they are, failures included.

---

## 14. Related work

Himaya is designed to work alongside other guardrails (code review, platform security settings, dependency scanners, a professional audit), not instead of them.

- **Anthropic's Claude Code security guidance plugin** reviews code as it's written; Himaya runs the database's real rules, connects code with rules and payments, keeps attack suites in the project and checks the developer's agent setup. **Claude Security** offers continuous scanning for enterprises; Himaya is free, local and aimed at solo builders.
- **Supabase Security Advisor** flags risky database settings; Himaya tests what the rules allow as different users and links them to the code. The **Supabase pgTAP guide** and **SupaShield** test rules against a running database; Himaya needs no database or Docker.
- **Shirudo** (OpenAI and Cisco) shields running Linux servers until they're patched, with signed eBPF programs that can be watched before an operator enforces them; Himaya's stopgap shields borrow that shape for the application layer.
- **Lovable's security checks** cover Lovable apps before publishing; **Snyk agent-scan** checks MCP servers and skills; commercial AI security tools (Snyk, Sonar, Aikido, GitHub Copilot Autofix and others) find and fix problems for teams. AI labs' own security agents (OpenAI's Codex Security, in research preview; Google DeepMind's CodeMender, a research project; Anthropic's Claude Security) also find, validate and propose fixes. Himaya differs in being open source and local, powered by the agent the developer already uses, gated by running code with separate prover, fixer and adversary roles, built around plain-English promises, and written for non-coders.

The engine-owned suites draw on research on patch validation [4, 5, 6]; the database work on studies of hand-written access policies and timing leaks [9, 10]; the AI-feature checks on the Agents Rule of Two and design patterns for securing agents [11, 12]; and the supply-chain checks on slopsquatting research [3].

---

## 15. The v0.2 roadmap

Planned, not built.

Himaya's core is open source (Apache-2.0) and stays free. Future add-ons may be paid.

**Batch 1, first** (held back until after this paper). Each new check ships with three fixture cases, a proof suite and broken twins:
- **AI retrieval that ignores who is asking:** an AI feature that pulls stored documents into its answer without limiting them to the signed-in user's own, so one user's question can surface another's data.
- **Card data or security codes stored** in the app's own database, logs or files.
- **Cross-site access misconfigured:** credentialed cross-site requests allowed together with the requester's origin echoed back, the `null` origin or a loose allow-list.
- **Mass assignment:** a whole request body written into a record, so a visitor can set the owner, role, price or status.
- **Server-only values set from the request:** price, owner, role, "paid" flag or account ID taken from what the browser sends.
- **Injection checks widened** to the raw-query escape hatches of common ORMs and to MongoDB queries built from request objects.
- **"Your crypto map" (post-quantum readiness):** every place the project itself uses RSA or elliptic-curve cryptography (JWT signing with RS, PS, ES or EdDSA algorithms, RSA encryption, elliptic-curve key agreement, key generation, wallet and signature libraries, committed TLS or SSH configuration), shown as an information section with file and line. Never Fix now and never a finding. It says plainly that symmetric and hash-based cryptography (AES-256, SHA-256, HMAC) is not affected in practice, and points to the NIST post-quantum standards (FIPS 203, 204 and 205) without further migration advice. Prompted by the December 2026 government and industry statements urging faster post-quantum migration.
- **A docs note** that Himaya works alongside other guardrails, not instead of them.
- **A Spec Kit extension,** so promises and checks fit spec-driven workflows (publishing it is the maintainer's decision).
- Double-spend races stay an unconfirmed lead in universal mode.

**Then, moved from v0.1:** more guard forms recognised in code traces (so code findings can return to Fix now, each new rule needing a pattern seen in at least two apps and a broken twin); following AI calls into shared edge-function helpers; the test suite under 3 minutes; and turning an owner's "not intended" answer into a typed promise.

**Later in v0.2:** the vaccine network (signed, data-only check and shield packs every install can pull), a public promise page an app's customers can re-check, a fix library, canary customers, Guard for other coding agents, more promise kinds and more stacks (Firebase, Express, Django, Laravel). **v0.2–v0.3:** earned autonomy, where AI agents earn the right to merge low-risk changes through a record of kept promises, while any widening of access still needs a person. **v0.3:** training environments for AI labs, using promises and attack suites as automatic graders.

---

## 16. Conclusion

When AI writes the code, the scarce part is no longer writing it but deciding whether it does what its owner intends. Himaya's answer is a strict division of labour: any AI may propose findings, fixes and rules, but only a deterministic engine, running real code and real database rules, decides what is true, and only the owner decides what to merge.

Measured the same way, Himaya is not finished. Three sealed sets taught it, in order, that database rules need the owner's answer, that true facts can still not matter, and that a pass mark has to be set as carefully as a check. Version 0.1.0 missed its own bar by one item and is released with that stated, its numbers, its failures and its pass marks published before anyone tries it. It is free, runs on the developer's own machine, needs no API key, and is open source under Apache-2.0.

---

## References

Each source below was opened on 5 December 2026 and checked for its title, authors, date and the exact claim this paper cites it for. arXiv papers are preprints unless stated otherwise.

1. Deng, Fan, Meng. *Understanding the (In)Security of Vibe-Coded Applications.* arXiv 2606.23130, first posted June 2026, revised September 2026 (preprint). https://arxiv.org/abs/2606.23130
2. FBI. FLASH-20261113-001, *Threat Overview of ARTEX Autonomous Penetration Testing Framework*, 13 November 2026. https://www.ic3.gov/CSA/2026/261113.pdf · Google Threat Intelligence Group. *ARTEX and Friends: Enter Agentic Offensive Frameworks*, 31 October 2026. https://cloud.google.com/blog/topics/threat-intelligence/artex-and-friends-enter-agentic-offensive-frameworks · Google Threat Intelligence Group. *GTIG AI Threat Tracker: Agentic Threat Activity Crosses a Significant Threshold*, 16 November 2026. https://cloud.google.com/blog/topics/threat-intelligence/agentic-threat-activity-crosses-a-significant-threshold · Cloud Security Alliance. *Patch-to-Exploit Without Humans: GTIG's exploit_agent and the Grace Period*, research note, 18 November 2026. https://labs.cloudsecurityalliance.org/research/csa-research-note-gtig-exploit-agent-patch-diffing-20261118/
3. Cloud Security Alliance. *Slopsquatting: AI Code Hallucinations Fuel Supply Chain Attacks*, research note, 19 April 2026 (summarising *We Have a Package for You! A Comprehensive Analysis of Package Hallucinations by Code Generating LLMs*, USENIX Security 2025). https://labs.cloudsecurityalliance.org/research/csa-research-note-slopsquatting-ai-supply-chain-20260419/ · Wang, Jiang, Wang, Gong. *Package Hallucination Attacks on Coding Agents through Prompt Injection in Rule Files.* arXiv 2610.09264, October 2026. https://arxiv.org/abs/2610.09264
4. Yu, Shi, Sun, Feng, Xu, Xing. *Patch Validation in Automated Vulnerability Repair.* arXiv 2603.06858, March 2026. https://arxiv.org/abs/2603.06858 · Le, Shi, Xing. *On the Reliability of LLM-Based Vulnerability Patching Benchmarks.* arXiv 2610.10150, October 2026. https://arxiv.org/abs/2610.10150
5. Iranmanesh et al. *P2Patch: Exploit-Guided Vulnerability Repair.* arXiv 2610.20245, October 2026. https://arxiv.org/abs/2610.20245
6. Garware. *Beyond the Patch: Reconstructing an Incomplete-Fix Patch Bypass in LLM Agent Frameworks with Control-Gated, Benign Probes.* arXiv 2611.20514, November 2026 (a pilot study). https://arxiv.org/abs/2611.20514
7. Narisetty, Kore, Kattamanchi, Kumarapu. *Adaptive Evaluation of Out-of-Band Defenses Against Prompt Injection in LLM Agents.* arXiv 2606.26479, June 2026 (preliminary). https://arxiv.org/abs/2606.26479
8. Andročec. *Vibe Coding and Web Application Security: A Twin-Prompt Study.* arXiv 2608.20963, August 2026 (preliminary). https://arxiv.org/abs/2608.20963
9. Espiritu, Cash. *Plaintext Recovery Against Post-Filtering Access Control.* arXiv 2608.11730, August 2026. https://arxiv.org/abs/2608.11730
10. Mostofa, Zhang, Stern, Zhai, Datta. *Reparo: Synthesizing and Validating Access Control Policies.* arXiv 2610.41800, October 2026. https://arxiv.org/abs/2610.41800 · Zhang, Bali, Kerney, Panda, Shenker. *Extracting Database Access-Control Policies From Web Applications.* arXiv 2411.11380, November 2024. https://arxiv.org/abs/2411.11380
11. Meta. *Agents Rule of Two: A Practical Approach to AI Agent Security*, 31 October 2025. https://ai.meta.com/blog/practical-ai-agent-security/ · Willison. *The lethal trifecta for AI agents: private data, untrusted content, and external communication*, 16 June 2025. https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/
12. Beurer-Kellner et al. *Design Patterns for Securing LLM Agents against Prompt Injections.* arXiv 2506.08837, June 2025. https://arxiv.org/abs/2506.08837 · Debenedetti et al. (Google DeepMind). *Defeating Prompt Injections by Design* (CaMeL). arXiv 2503.18813, March 2025. https://arxiv.org/abs/2503.18813
13. Cloud Security Alliance. *Markdown Is the New Executable: Instruction-File Poisoning of AI Coding Agents*, research note, 27 October 2026. https://labs.cloudsecurityalliance.org/research/csa-research-note-agent-instruction-file-poisoning-20261027/ · Pillar Security. *New Vulnerability in GitHub Copilot and Cursor: How Hackers Can Weaponize Code Agents* (the "Rules File Backdoor"), 18 March 2025. https://www.pillar.security/blog/new-vulnerability-in-github-copilot-and-cursor-how-hackers-can-weaponize-code-agents

**Products named in §14** (each claim checked on 5 December 2026 against the maker's own page, or for Shirudo a news report): Claude Code security guidance plugin, https://code.claude.com/docs/en/security-guidance · Claude Security, https://claude.com/blog/claude-security-now-scans-continuously-and-tracks-fixes · Supabase Security Advisor, https://supabase.com/docs/guides/database/database-advisors · Supabase pgTAP guide, https://supabase.com/docs/guides/database/postgres/testing-row-level-security · SupaShield, https://github.com/Rodrigotari1/supashield · Shirudo (OpenAI and Cisco, announced November 2026), https://www.bleepingcomputer.com/news/security/new-shirudo-tool-uses-ai-to-shield-unpatched-linux-systems-from-exploits/ · Lovable security checks, https://docs.lovable.dev/features/security · Snyk agent-scan, https://github.com/snyk/agent-scan · OpenAI Codex Security, https://openai.com/index/codex-security-now-in-research-preview/ · Google DeepMind CodeMender, https://deepmind.google/blog/introducing-codemender-an-ai-agent-for-code-security/

---

*Himaya is licensed under Apache-2.0. It is not legal advice and not a security guarantee. To report a vulnerability in Himaya itself, see `SECURITY.md`.*
