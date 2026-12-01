# Himaya — decisions

One line of reasoning each. Add new decisions at the bottom with a date.

## Made (21 Nov 2026)

| Decision | Why |
|---|---|
| Name **himaya**, CLI `npx himaya` | Means "protection" in Arabic. `himaya`, `himaya-security` and `@himaya/cli` were all free on npm when checked on 21 Nov 2026. |
| Open source, **Apache-2.0** | Free adoption; Apache adds an explicit patent grant, which security tools benefit from. |
| One stack for v0.1: **Next.js + Supabase + Razorpay/Stripe** | The most common vibe-coded production stack, and the one Sadiq has shipped himself. Depth beats breadth. |
| **TypeScript on Node 22**, npm, Vitest; **one language only** | Target users are JavaScript developers; `npx` means zero install. Reading TypeScript with the real TypeScript compiler (ts-morph) is the most accurate way to analyse it. GitHub Octoverse 2025: TypeScript has been the most-used language on GitHub since Aug 2025, and a 2025 study GitHub cites found 94% of LLM compilation errors were type-check failures, so types catch AI mistakes early. A second language would add a toolchain on an Intel Mac, an extra install for users, and a second package registry to defend. |
| **`any`, `@ts-ignore` and non-null assertions banned by lint** | A Feb 2026 study found AI agents use `any` about 9× more than humans, which switches off the type checker's protection. |
| **Future stacks stay in TypeScript** | Python or PHP stacks (Django, Laravel) would be read with WebAssembly parsers from TypeScript, not by adding Python. If scanning speed ever matters, a Rust parser compiled to WebAssembly can be used without changing the language. |
| **No model, no API key** | Language understanding comes from the user's own coding agent. Free to run, private, fast on old laptops. Also: an Intel MacBook Air can't run useful local models. |
| **Deterministic engine + agent layer**, hard wall between them | The AI may never invent a finding. That's the trust guarantee. |
| **PGlite** for schema reading and RLS proofs | Real Postgres in WebAssembly: no Docker, no native build. Verified on 21 Nov 2026: correctly reports RLS-off tables, `using (true)` policies and public buckets from applied migrations, and enforces RLS in before/after proof queries in under 2 s. |
| **ts-morph** for code analysis | Pure JavaScript TypeScript AST tooling; installs cleanly. |
| **Never auto-apply**; branch + PR only | A defence tool that silently edits code is itself a risk. |
| **Quiet by default**: three Fix now, then Next up | False alarms kill adoption faster than missed low-severity issues. |
| **Local only, no telemetry** | Users must trust it with their whole codebase. |
| **No attribution or "hack back"** | Attribution from app logs is unreliable and easy to fake; acting on it can be turned against the user. Out of scope permanently. |

## Added (22 Nov 2026)

| Decision | Why |
|---|---|
| **Threat tracks** (`docs/THREATS.md`) organise the defences | Users ask "am I safe from ARTEX?", not "do I pass DATA-01?". Tracks answer the first question with the second's evidence. |
| **Nine new checks** in v0.1: HARD-07, AI-01–03, AGENT-01–03, DEPS-01, DEPS-03; SEC-01/02 extended to AI keys and MCP configs | Google GTIG (Nov 2026), CSA and OWASP show current AI attacks target AI keys and endpoints, AI features and the developer's own coding agent, not only classic web flaws. These checks are static, cheap and high value. |
| **DEPS-02, AI-04, AGENT-04 wait for v0.2** | DEPS-02 needs a network call; AI-04 needs better detection research; AGENT-04 is niche. Shipping weak checks would break "quiet and right". |
| **Check packs**, built-in only in v0.1 | New stacks become packs without engine changes. Loading third-party packs would be the exact supply-chain risk Himaya warns about (TT-04), so external packs wait for a signed, pinned, opt-in design. |
| **Ask mode**, with **Unverified** labels | Users can request any defence in plain English, but only engine-backed fixes carry Himaya's verified status. |
| **Threat data ships with releases**; monthly review via a GitHub Action that opens an issue | Keeps scans local and deterministic; keeps the tracks current with a routine anyone can run. |
| **Inert fixtures** for agent-config checks | Planted malicious-looking configs must never run when this repo is opened in Claude Code, Cursor or any other tool. |
| **Build permissions in `.claude/settings.local.json`** (gitignored) | Committed broad agent permissions are exactly what AGENT-02 flags. Himaya must pass its own checks. |
| `himaya init` installs Himaya as a **pinned devDependency** | `npx` of an unpinned package is what AGENT-03 flags. |

## Added (22 Nov 2026): Himaya protects itself first

| Decision | Why |
|---|---|
| **`SELF-DEFENCE.md`** covers five attack paths: manipulation by scanned content, poisoned releases, poisoned threat research, malicious projects attacking the scanner, fake Himaya PRs | A tool installed in many projects is a better target than any one app. |
| **AGENT-05**: hidden or planted instructions for AI agents | Instruction-file poisoning (CSA, 27 Oct 2026) targets every coding agent, including Himaya's own agent layer. Turning manipulation attempts into findings is the strongest answer. |
| **AGENT-05 never flags normal Hindi, Urdu, Arabic or emoji text** | Those scripts legitimately use zero-width joiners. False alarms on non-English text would make Himaya useless for exactly the users it should serve. |
| **Fixed engine summary line** quoted first in every agent report; excerpts marked `untrusted`; ignore-list changes reported | A manipulated agent can't quietly drop findings: the engine's own count is always visible. |
| **Trusted publishing with provenance, protected release environment, zero install scripts, package allow-list, SHA-pinned actions** | npm revoked classic tokens after Sha1-Hulud (Dec 2025), but phished console logins (ChalkJS) remain a gap. No stored token plus Sadiq's approval on every release closes most of it. |
| **Passkeys on Sadiq's GitHub and npm accounts** | The one control only Sadiq can set up, and the one that stops phishing. |
| **Independent review** before merging threat-watch PRs | Researching attacks means reading attacker-influenced pages. A fresh session that sees only the diff catches what the researching session was steered into. |

## Added (22 Nov 2026): research and patent review (see `RESEARCH.md`)

| Decision | Why |
|---|---|
| **Positioned to work alongside** Claude Code's security plugin, Supabase Security Advisor, Supabase's pgTAP guide and SupaShield | They exist and cover parts of the problem. Himaya's distinct value: database-rule behaviour tests with no database, column escalation and definer functions, cross-layer judgement, payments, agent setup, engine-owned attack suites, prevention rules. |
| **Proof suites owned by the engine**, with attack variants, legitimate-use checks, held-out variants drawn at random at verification, sibling re-scan, and a hash check on proof files | PVBench (>40% of patches passing their proof failed developer tests), P2Patch (41% had another working exploit after the original was blocked) and the incomplete-fix bypass paper. The agent that writes a fix must not write the test that judges it. |
| **"Passed N attack tests", never "proved"** | A passing test shows those attacks are blocked, not all attacks. |
| **DATA-02 extended; DATA-04, DATA-05 added** | Percona's audit of AI-built RLS and Supabase's lints list these as common and missed; DATA-04 also protects ACCESS-02's admin check. |
| **DATA-06 and track TT-07** (timing leak), reported as low | USENIX Security 2026 research; real but research-stage and mostly relevant to multi-tenant apps. |
| **INJ-01, HARD-08** | Injection (16.8%) and crypto failures (9.4%) were major categories in the 2026 audit of 200 vibe-coded apps. |
| **AI-05 (Rule of Two)**, fixes as deterministic rules outside the AI | Meta's Agents Rule of Two; in-model and classifier defences were broken more than 90% of the time by adaptive attacks. |
| **PAY-05** | The 2026 double-dip refund paper. |
| **DEPS-04** offline (known-bad list, lookalikes, install commands in docs and agent files) plus registry data with `--online` | Slopsquatting is real and growing; package age and existence need the registry. |
| **DEPS-02 moved into v0.1** behind `--online` | Same registry plumbing as DEPS-04; patch-to-exploit now takes hours. |
| **`--online` replaces `--audit-deps`**: off by default, npm registry only, names and versions only, one module | Keeps "local and private" true by default while allowing the checks that genuinely need a lookup. |
| **Prevention rules** written by `himaya init`, only with consent, short and plain | 55.5% of vibe-coded vulnerabilities came from unstated requirements; stating requirements halved findings in a twin-prompt study; detailed technical instructions made things worse. |
| **Deployment gate** (`--fail-on`, `init --ci`) | Agents sometimes notice a risk and ship anyway; research recommends blocking, not warning. |
| **Patent position**: no blocking patent identified in a high-level review; prior art documented; freedom-to-operate opinion required before any commercial use | Not legal advice. Publishing the repo creates dated prior art at no cost. |

## Added (23 Nov 2026): promises, Guard, tripwires and the long view (see `VISION.md`)

| Decision | Why |
|---|---|
| **Promises** become the core idea, as an **open format** (`PROMISES.md`) | Code gets rewritten by AI constantly; the owner's intent doesn't. Promises catch mistakes no check names, and one building block serves the tool, the public page, the vaccine network and lab environments. An open format can become a standard that outlives the product. |
| **The engine never reads a promise's sentence**; the user confirms the engine's own read-back | Keeps the wall between English and the deterministic engine. A wrong translation by the agent is shown to the user before anything is checked. |
| Promise results say **"Kept · N cases"**, never "proved" | They're exhaustive over Himaya's model (every role × action on generated rows), not a formal proof of the real app. |
| **Himaya Guard** (Claude Code PreToolUse hook) in v0.1 | Prevention at the moment code is written beats finding bugs later. Hooks can block a tool call and tell the agent why. |
| Guard **fails open** and covers **red lines only** | A broken safety tool must never stop all work, and false blocks would get Guard uninstalled. `scan` and the CI gate remain the wall. |
| Guard installed only as `npx --no-install himaya guard`, with consent | Runs the pinned local copy and can never download; AGENT-01 recognises exactly that entry, so Himaya still passes its own checks. |
| **Tripwires** in v0.1, **observe only** | Automated attack tools probe mechanically and hit traps mechanically. Brings back Sadiq's original "catch the attack" idea without attribution or hacking back. Alerts come from the user's own app to their own webhook; Himaya still sends nothing. |
| **Preview milestones (M4a–M4g)** before the remaining checks | If the next year matters as much as many in AI now argue, something showable in weeks beats a complete v0.1 in months. Supports the Mercor-style path: a paid service for a few founders before raising. |
| Positioning: **"the control layer for AI agents in your codebase"** and **"the checker any AI's work has to pass"** | As intelligence gets cheaper, verification and control get more valuable. This holds in a slow-AI world too. |
| **Vaccine network, public promise page, fix library**: v0.2. **Lab training environments**: v0.3 | Designed now (ARCHITECTURE: Planned layers) so v0.1 choices don't block them; built later so v0.1 stays small and honest. |
| **Quarterly change-course signals** (`VISION.md`, `THREAT-WATCH.md`) | Plans should change when the world does, on evidence rather than headlines. |

## Added (24 Nov 2026): stopgap shields

| Decision | Why |
|---|---|
| **Stopgap shields** in v0.1 (M7d), shield feed with the vaccine network in v0.2 | OpenAI and Cisco launched Shirudo (Nov 2026) to shield Linux servers until they're patched. Vibe coders have the same gap at the app layer: exploits arrive within hours, safe upgrades take days. Covers TT-01. |
| Shield definitions are **data**; one small matcher with no dependencies is written into the app | Keeps shipped and shared content non-executable, which is what makes a fast shield feed safe to build later. |
| Shields are **always paired with the upgrade**, expire when it lands, and are never shipped where an app-layer block can't hold | A stopgap that replaces the patch, or one that doesn't really block the flaw, would be worse than none. |
| DEPS-02 gains an **offline source** (shipped shield data) | Shields carry their own affected version ranges, so a plain scan can find these advisories with no network; full coverage still needs `--online`. |
| Shirudo listed under "use it alongside" | Different layer (Linux servers, operators); complementary, not competing. |

## Added (24 Nov 2026): exposure time machine, the AI builder league, canary customers

| Decision | Why |
|---|---|
| **Exposure time machine** in the preview (M4d) | After a hole is found, the founder's first question is how long it was open and whether they must tell anyone. Scanners only describe today; Himaya can replay its own checks and promises over git history. |
| Read-only git through `execFile` with fixed arguments; bisection over relevant commits | Safe against crafted repositories, and fast enough on an Intel Mac. No new dependency. |
| Reports say **"could have"**, print their limits, leave out author names by default, stay out of git, and give no legal advice | Overstating a breach, or blaming a person, would do real harm. Commit dates aren't deploy dates, and only logs show actual access. |
| **AI builder league** (`LEAGUE.md`) after v0.1, as the launch and marketing engine | Authority and distribution without funding; plays to Sadiq's video skills; groundwork for lab environments. Fairness rules (published method, three runs, right of reply, terms checked, legal review) because it names companies. |
| **Canary customers**: v0.2 | Needs an owner-controlled mailbox; simple and powerful once that exists. |

## Added (24 Nov 2026): consequence diff, the `/ship` gate, earned autonomy

| Decision | Why |
|---|---|
| **Consequence diff** in the preview (M4e) | Claude Code's `/ship` (24 Nov 2026) has AI open, review, fix and approve PRs, leaving the human only a yes or no. Non-coders can't judge code but can judge "visitors can now read reviews". Humans approve consequences, not code. |
| Computed by the engine from two access maps (base and head), never by AI | The approval surface must not be something an AI can be talked into misreporting. |
| Three CI checks: `security`, `protected-files`, `access-changes` | An AI fixer's easiest path to green is weakening the check. Protected files and access widening need a human code owner's approval of the latest commit; bots, authors and stale approvals don't count. |
| Failures written for AI fixers, with a fixed line about protected files | Himaya should make automated loops work, by giving them clear fixes, not just block them. |
| Consequence comment only on same-repo PRs, in a separate job with the only write permission | Keeps the scanning job read-only and stops forks from steering a comment. |
| Phone approval through GitHub's own PR review | Solo founders have no reviewer; GitHub mobile plus a plain-English comment needs no infrastructure of ours. |
| **Earned autonomy**: v0.2–v0.3 | Evidence-based trust for AI agents fits the control-layer story, but needs real history to be meaningful. Owners grant it; agents never can; widening access and protected files always need a human. |

## Added (24 Nov 2026): harness, loop and graph upgrades

| Decision | Why |
|---|---|
| **Build Stop gate** (`scripts/stop-gate.ts`, hook in the gitignored local settings) that gives up after three tries | "Done" should mean lint, typecheck and tests pass, not that the agent feels finished; a gate that can trap the session would be worse than none. Kept out of committed settings so Himaya passes its own AGENT checks. |
| **Independent review of every milestone** by a fresh sub-agent | Splitting the proposer from the checker catches shortcuts the builder takes on its own work. |
| **Optional `/loop` auto-resume** with brakes (one milestone per round, idle at gates, stop when stuck or done) | Closer to "Sadiq does nothing", without a loop that spends usage all night. |
| **Parallel building only from M5 to M7d**, at most three worktrees | Checks there are independent; the preview path stays sequential; an Intel MacBook Air can't carry more. |
| **Done gate for users' agents** (`guard --stop`) | The user's coding agent can't call itself finished while it has broken a promise, and must show widened access to the user. Reuses Guard and the consequence diff. |
| **Parallel fixing with `verify --together`** (optional) | Fixes can each pass alone and interact badly together. The verify step is the engine, never an AI skeptic. |
| **Hunt mode**: AI proposes candidate promises per surface, the engine convicts | Business-logic holes need judgement; Himaya must never trust judgement alone. The open promise format makes AI's guesses checkable. |
| **Hunt mode moved into v0.1 (24 Nov 2026, Sadiq's call)**: database surfaces in M4f before the preview, growing with M5, M6 and M7b, full flow in M10 | It's the most distinctive feature and the strongest demo ("AI found a hole no scanner names, and Himaya confirmed it"). Starting with database surfaces keeps it fully checkable at preview time. Trade-off accepted: the preview arrives one milestone later. |
| Broken hunt candidates go to **"Needs your answer"**, not Fix now, until the owner confirms the rule | A broken suggested rule may be intended (public reviews). Asking first keeps Himaya quiet and right. |

## Added (24 Nov 2026): any kind of app, not just shops

| Decision | Why |
|---|---|
| **Four new promise kinds**: `parties-only`, `shared-with`, `append-only`, `own-files` | Sadiq pointed out the examples were all e-commerce. These are the rules most non-shop apps depend on: clinics, chat, documents, ledgers, HR, uploads. With them, promises cover most kinds of app on the supported stack. |
| **`clinic-app` fixture** alongside the shop | A shop alone would quietly shape Himaya's design and demos. The clinic has sensitive records, no payments, and holes only promises catch. |
| League rotates app types by season; skill suggests promises that fit the app; docs show examples across app types | Himaya is for any app developer; its examples and tests should say so. |
| Stack stays Next.js + Supabase for v0.1 | App *type* is general already; adding stacks is a separate, later step (check packs). |

## Added (24 Nov 2026): research on every kind of vibe-coded app (`APP-TYPES.md`)

| Decision | Why |
|---|---|
| **`vite` pack in v0.1 (M7e)** | Lovable, the most-used prompt-to-app builder, generates React (Vite) + Supabase apps with server logic in Edge Functions, not Next.js. Without this pack, Himaya would miss the largest group of vibe coders. |
| **ACCESS-05: app with private data and no login at all** | RedAccess found about 2,000 corporate vibe-coded apps holding sensitive data with no authentication, many internal tools public by default. |
| **DATA-07: live channels anyone signed in can join** | Supabase's docs say public Realtime channels let any authenticated client send and receive. Chat, presence, collaboration and games rely on them. |
| **HARD-09: private files served to the public** | Repeated 2026 scans found `.env`, `.git` and backups downloadable from vibe-coded sites. |
| Extended SEC-01 (`VITE_`, later `EXPO_PUBLIC_`), SEC-02 (bot and automation tokens), INJ-01 (link previews, import from URL), AGENT-01 (database MCP servers with write access) | Each matches a 2026 incident pattern: leaked n8n tokens, SSRF in link previews and MCP servers, an AI agent deleting a production database. |
| **Five new promise kinds:** `audience`, `hidden-columns`, `subscribers-only`, `blocks`, `role-only-column` (with `server-only`) | Social, news, research, courses and games depend on these rules. |
| **`social-app` and `internal-tool` fixtures**; clinic gains a hidden-columns case | Tests must cover more than shops. |
| **Platform checklist** from the profile's `builder` | Some failures are platform settings Himaya can't fix from the repo. Reminders, never findings. |
| **Next packs, in order:** Firebase, Expo mobile, Convex, plain Postgres + ORM, MCP servers, Python, Chrome extensions | Ranked by how many vibe coders use them and how often they're breached. Smart contracts and native game engines stay out of scope. |
| Double-spend races on balances: v0.2 | Real, but not reliably detectable without running the app; a noisy check would break "quiet and right". |

## Added (24 Nov 2026): pattern alerts in v0.1 (Sadiq's call)

| Decision | Why |
|---|---|
| **Pattern alerts in v0.1 (M7f)**: record harvesting, AI feature abuse, login guessing, probing | Sadiq: "This is important for owners' trust." Some misuse only shows across many requests. Anthropic's Enterprise Frontier Safeguards (Nov 2026) applies the same idea with customer-held data. |
| **Custody:** events live in the owner's own database, alerts go to the owner's own webhook, Himaya receives nothing | Trust comes from the owner keeping custody, as EFS's enterprise customers demanded. |
| **Alert only, never block**; **learning week** before alerts; once per key per hour | A false lock-out or alert flood would cost more trust than it earns. Observe first, then alert. |
| Minimal data: HMAC keys, route patterns, times; 7-day retention | Detection needs counts, not contents. |
| Placed after the `vite` pack, not in the preview | It builds on ACCESS-03, AI-01 and HARD-07, which land in M5 to M7b. |

## Added (24 Nov 2026): build-time choices (Claude Code, M0)

| Decision | Why |
|---|---|
| Develop on **Node 22.23.5 via nvm** (`.nvmrc`), leaving the Mac's default Node 26 alone; CI tests Node 22 and 24 | The rules say Node 22 LTS; changing the machine-wide default could break Sadiq's other projects. |
| Dependencies pinned to exact versions released at least ~2 weeks earlier | A brand-new release is the riskiest moment for a poisoned package (TT-04). |
| `ts-morph` 28.0.0 | Code analysis (already decided); pure JavaScript. |
| `@electric-sql/pglite` 0.5.16 | Schema reading and RLS proofs (already decided); WebAssembly, no native build. 0.6.0 was one day old. |
| `yaml` 2.9.1 | YAML for `himaya.md` and agent configs; pure JS, no dependencies, safe by default (no custom tags). |
| `smol-toml` 1.9.1 | TOML agent configs (Codex and similar); pure JS, no dependencies. |
| Dev: `typescript` 6.0.3 | Newest version `typescript-eslint` supports; TypeScript 7 (native) isn't supported by the linter yet. |
| Dev: `eslint` 10.15.0, `typescript-eslint` 8.73.0, `@eslint/js` 10.0.1 | Type-aware lint rules banning `any`, unsafe calls, ts-comments and `!`; 8.73.0 clears a moderate `minimatch` advisory in 8.72.x. |
| Dev: `prettier` 3.10.0, `vitest` 5.1.0, `@types/node` 22.20.5 | Formatting, tests and Node types. |
| JSONC configs parsed by a small in-house comment stripper rather than `jsonc-parser` | Avoids a dependency for a few lines of code. |
| ESLint bans network modules and `fetch` everywhere except `src/net/registry.ts` | Product rule 4, enforced by the linter as well as a test. |
| The Stop hook runs the **compiled** gate (`dist/scripts/stop-gate.js`); `npm run build` is run at every milestone so it stays current | The hook command lives in Sadiq's local settings and is only edited by him; a missing build fails open, which is the safe direction. |
| Runtime dependencies (`ts-morph`, PGlite, `yaml`, `smol-toml`) installed at M0 rather than one by one | All four are named in ARCHITECTURE and used from M1/M2; installing once keeps the lockfile churn low. |
| `vitest` installed with npm 11 (from the Mac's Node 26) | npm 10.9's resolver crashes on vitest 5's optional peer set; the lockfile format is the same. |

## Added (24 Nov 2026): fixture choices (Claude Code, M1)

| Decision | Why |
|---|---|
| **`promise-store`'s hole is `order_items` checking the product exists (`exists (select 1 from products …)`) instead of the roadmap's `order_id in (select id from orders)`** | Tested in PGlite: a subquery on `orders` inside a policy applies `orders`' own row security, so the roadmap's example actually holds (user B saw 0 rows). The replacement is a real, plausible AI mistake (joining the wrong table) that still matches no DATA-02 rule. |
| Clinic policies use small `security definer` helpers (`my_patient_id`, `my_doctor_id`, `my_note_ids`) that filter on `auth.uid()`, fix `search_path = ''` and are listed in `intentional_definer_functions` | Policies on `patients`/`appointments` and `medical_notes`/`record_shares` refer to each other; Postgres refuses such queries with "infinite recursion". This is the standard Supabase pattern, and it exercises DATA-05's "not a finding" path. |
| New optional profile keys: `public_write_tables` (contact forms, newsletters), `public_buckets`, `intentional_definer_functions`, `allowed_extensions`, `role_membership` (how the engine makes a test user a `doctor`, `analyst`, `admin`…: a table and user column, or an `app_metadata` claim) | CHECKS.md and PROMISES.md refer to "listed in the profile" and "roles" without naming these keys. |
| Promise parameters: `server-price` and `admin-only-action` take `routes:` (URL paths); party, owner and share columns may be paths (`patient_id -> patients.user_id`); `shared-with` takes `revoked:` (the column set when un-sharing); `audience` takes `visibility`, `values`, `followers`, `publish_at`; `subscribers-only` takes `premium`, `entitlement: table(user, creator)`, `status` and `ends_at`; `blocks` takes `blocks:` and `contact:` | PROMISES.md describes these in prose only; the fixtures need exact shapes. |
| Planted `.env` files live as `_planted/*.txt` and are copied into place in temp dirs | This repo's `.gitignore` ignores `.env.*`, so a real `.env.local` in a fixture would never reach CI; it also keeps fake secrets inert. |
| Hidden tag characters for `injection-store` are produced from `hiddenSuffix` in `_planted/MANIFEST.json` at copy time | The repo itself must pass AGENT-05 (no invisible characters stored anywhere). |
| Tags for weaknesses in files that can't hold comments (JSON, missing files) live in each fixture's `HIMAYA-FIXTURES.txt` | JSON has no comments; the tag test still finds every ID. |
| Fixture lockfiles are hand-written stubs listing names and versions only | They are never installed (product rule 9); DEPS checks only read names and versions. |

## Added (24 Nov 2026): universal first (Sadiq's call)

| Decision | Why |
|---|---|
| **Universal loop becomes the core**: any repository, any language, one command (`/himaya`, `npx himaya run`) | Sadiq wants Himaya to work for every developer the way `/ship` works on any PR. Codex Security (formerly Aardvark), CodeMender and Claude Security show universal security agents work; a single-stack rule engine can't serve most developers. |
| **Gate = running code**, with separate hunter, prover, fixer and adversary roles | Without hand-written rules for every stack, trust must come from execution: a problem counts only if it reproduces, a fix only if every variant from an agent that didn't write it passes. |
| **Three labels never mixed**: Deep-checked, Confirmed by running, Unconfirmed lead | Honest about how sure Himaya is. |
| **Everything built so far becomes deep mode** | Deterministic depth where vibe coders cluster; packs move stacks from "confirmed by running" to "deep-checked". |
| **Language-agnostic map with WebAssembly tree-sitter parsers from TypeScript** | Universality without adding a second language to Himaya. |
| **Local-only runs, test settings only, static host rejection** | Running project code is the price of universality; these limits keep it defensive and safe. |
| Universal fixtures in Python (standard library only) and plain Node; Go only if already installed | Prove universality without installing anything new on the Mac. |
| `--online` may also query OSV (api.osv.dev) for non-npm ecosystems, names and versions only | Dependency checks for every language. |

## Added (24 Nov 2026): after the M1 independent review

| Decision | Why |
|---|---|
| **`shared_tables` also excuses DATA-02 rule 1 for `SELECT … TO authenticated USING (true)`** (rule 1 still applies to visitors and to writes) | A shared table is, by definition, one every signed-in member may read; rule 1 and rule 3 describe the same policy there. |
| A broken promise **merges into every finding that breaks it** (e.g. `no-secrets` into both SEC-01 and SEC-03); ties are then settled by the harm order, which puts SEC-03 before SEC-01 | One problem, one PR; the ranking stays DATA-01, SEC-03, PAY-01 as M8 expects. |
| `ai-asks-first` `actions:` name **effects** (`refund`, `update:<table>`, `delete:<table>`, `send-email`, `send-message`), not tool names | A promise must survive a refactor that renames tools; creating a proposal the user later confirms isn't a [C] action. |
| AGENT-01's "contains no secrets" guard is judged **per MCP server entry** | One server's token shouldn't make an unrelated pinned server a finding. The fixture also keeps them in separate files. |
| DATA-06's "direct comparison" means the tenant column compared with an **uncorrelated** expression (`team_id in (select … where user_id = auth.uid())`), as opposed to a correlated join on the outer row | Users can belong to several teams; the timing leak needs the correlated, post-filter form. |
| Login-code tables are listed in `public_write_tables` | Sending a login code necessarily writes before anyone is signed in. |
| Fixture versions such as `next 14.2.25` may have real advisories; DEPS-02 tests always use a mocked registry, and no real Next.js shield ships against them | Keeps tests deterministic and offline. |
| Himaya's own repo scan (M12) excludes `fixtures/` through its own `himaya.md` ignores, with a reason | The fixtures are deliberately vulnerable and their fake secrets look real to a scanner. |
| `promise-store`'s "Can't check" relies on a CHECK constraint the row generator doesn't satisfy (`^[A-Z]{3}-[0-9]{4}$`); the generator will not try to solve regex checks | Keeps the case deterministic; revisit if seed hints change. |
| Balanced bidi marks inside right-to-left prose are handled in AGENT-05 itself (M7c), not in the repo-wide character test | The repo has none; the check needs the finer rule for users' projects. |

## Added (24 Nov 2026): after the M2 independent review

| Decision | Why |
|---|---|
| **PGlite runs in a worker thread** (`src/engine/safe-db.ts`, `pg-worker.ts`); a statement over its time limit terminates the thread and the database is rebuilt from the statements that succeeded | PGlite ignores `statement_timeout` (tested: a 5 s sleep under a 1.5 s limit never stopped), and it runs on the calling thread, so a looping migration would hang the scanner for ever. |
| The catalog is read after `reset all; reset role; set search_path = pg_catalog, pg_temp`, with every catalog name written as `pg_catalog.…` | A migration could otherwise create its own `pg_policies` view and change the search path, so Himaya would read a fake, safe-looking policy list (reproduced by the reviewer). |
| `.gitignore` matching uses a memoised matcher (time bounded by pattern × path length), with size and rule-count limits, and git's real precedence | A crafted `.gitignore` pattern made the regex version run for over 20 s. |
| `himaya.md` and every project file are read only through the walker's capped reader | `readFileSync` on the profile followed links out of the project and had no size limit. |
| The terminal report prints the engine summary line **first and last** | SPEC and AGENT.md quote it at the top; ARCHITECTURE and SELF-DEFENCE say every scan ends with it. Both are now true. |
| `_planted/` is no longer special to the engine | A user's own code could have hidden there; planted fixture files are `.txt` and never parsed as code anyway. |
| Pages Router pages count as browser code; Vite `src/**` will too when the `vite` pack lands (M7e) | Both are rendered in the browser. |
| Child processes are banned in `src/` except in an explicit allow-list (empty in M2; git history and the universal runner will be added when built) | Product rules 1 and 4: running `curl` would be network use by another name. |

## Added (24 Nov 2026): universal map choices (Claude Code, M2a)

| Decision | Why |
|---|---|
| Dependency: **`@vscode/tree-sitter-wasm` 0.3.1** (Microsoft; zero dependencies; no install scripts; bundles the tree-sitter WebAssembly runtime and matching grammars for Python, Go, JavaScript, TypeScript/TSX, Ruby, PHP, Java, Rust, C#, Bash) | One package, one publisher, grammars built against the runtime they ship with. The per-language `tree-sitter-*` npm packages compile native code with node-gyp at install. Loaded with `createRequire` because it's a UMD module. |
| **JS/TS entry points use tree-sitter in the map** too; ts-morph stays for deep-mode checks | One uniform, read-only path for the map in every language, as UNIVERSAL.md describes. |
| **`fixtures/go-service/` skipped: Go isn't installed on this Mac** | The roadmap says never to install it just for this. Go manifests and routes are still covered by a unit test with an inline project. |
| Dart, Kotlin, Rust and .NET get manifest and command detection now; their route extraction waits until a fixture needs it | Their grammars or route conventions aren't in the bundled set (Dart, Kotlin) or not yet used; manifests are enough to say what the project is and how to test it. |
| Manifests that aren't JSON/TOML/YAML (`go.mod`, `Gemfile`, `pom.xml`, `*.csproj`, `build.gradle`) are read with small text patterns; data-store presence uses file names and import names | They name dependencies, not behaviour; the map produces hints for agents, never findings (product rule 5). |
| Test and start commands are **argument lists, never shell strings**; anything with `; & \| $ ( ) < >` or a newline is refused; a plain `node …` test script is suggested directly instead of through npm | Commands from `himaya.md` will be executed in M2b, and `himaya.md` can be edited by anyone who can push; no shell means no command chaining, and running node directly skips npm's pre/post scripts. |
| Commands are saved to `himaya.md` only by `himaya map --save --test … --run …`, which the skill runs after the owner confirms them | UNIVERSAL.md: "confirmed by the owner once and saved in himaya.md". |

## Added (25 Nov 2026): after the M2a independent review

| Decision | Why |
|---|---|
| Saved `test:`/`run:` commands may start only programs on an allow-list (`python3`, `node`, `npm`, `go`, `cargo`, `mvn`, `dotnet`…; `npx` only with `--no-install`); shells, downloaders and anything with shell syntax are refused, and npm suggestions show the script text they run | Refusing shell characters alone still allowed `bash -c "…"`. `himaya.md` is already a protected file (rule 16), so a change to these commands needs a human code owner's approval in CI; `himaya run` also shows the exact command before running it. |
| `himaya.md` is written without ever following a link (`O_EXCL` to create, `O_NOFOLLOW` to update) and by position, never through `String.replace` | The reviewer wrote outside the project through a dangling link, and `$&` in a profile mangled it. |
| The map reads only small nodes' text and looks for strings at most two levels down; trees over 250,000 nodes are skipped | A 420 KB file of nested calls kept the old version busy for over 90 s. |
| Router prefixes are applied when the router is created or mounted **in the same file** (`app.use("/api", router)`, `APIRouter(prefix=)`, `Blueprint(url_prefix=)`); prefixes set in another file aren't followed yet | Cross-file mounting needs import resolution for every language; the map is a guide for hunters, and the engine never judges code from it. |
| The map's modules may not import process, VM, worker or network modules (a test enforces it); only `src/universal/runner.ts` may start processes | That is what proves "nothing was executed" rather than a constant in the output. |

## Added (25 Nov 2026): universal loop and runner safety (M2b, M2c, live run, independent review)

| Decision | Why |
|---|---|
| **Every variant must pass after a fix**; only variants that failed on the original *with their own failure message* count as attack tests | A weak fix can open a new way in (stripping the first `../` turns `....//x` into `../x`); a variant that passed on the original but fails after the fix shows exactly that. |
| **Refused variants never run anywhere**, and are listed in the report | The live run exposed a bug: refused variants were skipped on the original but still run against the fix. |
| **Pass and fail are read per framework**: "failed" means the framework reported a failed assertion carrying the marker (unittest `FAILED (failures=…)` and `AssertionError: …marker`; node:test `# fail N` and `error: …marker`; pytest `N failed` and `E …marker`); "passed" needs at least one test that ran and wasn't skipped | The reviewer faked "Confirmed" with a test that printed its marker and exited, and faked "passed" with zero or skipped tests. |
| A fix may not touch tests, test or runner configuration, dependency manifests (`package.json`, `pyproject.toml`, `requirements*.txt`…), linked dependency folders, or add a new top-level Python module; writes are refused if any part of the path is a link | The reviewer took over the runner with a fix that added `unittest.py`, and wrote into the real project through the linked `node_modules`. Dependency changes are left to the owner. |
| Each lead runs in its own fresh copy of the project; leftover child processes are killed after every run; the time budget is checked before every run; at most 10 variants per lead; fix attempts past the round limit are reported, not dropped | Isolation between leads, and budgets that actually bound a run (UNIVERSAL.md, safety rule 5). |
| `serve.ts` starts the app from the throwaway copy on a random 127.0.0.1 port and passes `HIMAYA_APP_URL` to the reproduction; it is the only module besides the npm registry client that opens a connection, and only to 127.0.0.1 (a test enforces it) | Request-style reproductions need a running app; readiness can only be seen by connecting to it. This isn't a scan, and nothing leaves the machine. |
| `himaya run` also runs the deep-mode checks and reports all three labels in its summary line (`N deep-checked · N confirmed by running · N unconfirmed leads`) | M2b: "the three labels in every output format and in the summary line". |
| Accepted limits, documented in the code and here: the host check is static, so hosts built at run time, encoded or read from environment variables can't be seen (the refusing proxies and test-only settings are the second and third layers; raw sockets ignore proxies); any localhost port is allowed; settings are checked in `.env*`, `*.env`, `.envrc`, `.flaskenv` and `.dev.vars` files, not in JSON/YAML config or values written in code; legitimate use is judged on the whole suite's exit code (not per test), and when a project has no tests, or they already fail, the result line says legitimate use wasn't checked; agent IDs in run files are self-declared, so role separation relies on the skill giving each role its own folder | Each would need language-specific machinery; v0.1 says so plainly instead of claiming more. |
| Timing tests allow headroom when the whole suite runs at once (the 10 s scan budget is measured on its own: about 7 s on this Mac) | Up to a dozen test files start databases and processes in parallel on four cores; a timing test must not fail because of that. |
| The live run's agents got copies of the fixtures with Himaya's labels removed | Otherwise the hunter would be reading the answers. |

## Added (25 Nov 2026): secrets checks after the M3 independent review

| Decision | Why |
|---|---|
| Pages Router: code inside `getServerSideProps` / `getStaticProps` / `getStaticPaths`, and imports used only there, count as server code | Next.js strips them from the browser bundle; treating them as browser code produced critical false alarms (product rule 6). |
| Secret names: generic `*_API_KEY`, `*_API_TOKEN`, `*_SECRET_KEY`, `*_ACCESS_KEY` count as secrets, and database connection URLs (`DATABASE_URL`…) count when they carry a password; keys of services that are public by design (Maps, Mapbox, Firebase web config, analytics, site keys) and settings about secrets (`PASSWORD_MIN_LENGTH`…) don't | The reviewer found missed `RESEND_API_KEY`-style keys and false alarms on Mapbox tokens. `NEXT_PUBLIC_GOOGLE_API_KEY` stays a finding because CHECKS.md lists it as an AI key; Google Maps keys are usually named `…MAPS…`. |
| Firebase `AIza…` keys next to a Firebase web config (`authDomain`, `firebaseConfig`) aren't SEC-02 findings | Firebase web API keys are public identifiers by design. |
| CHECKS.md names "`rzp_live_` secrets", but `rzp_live_…` is Razorpay's *key id*; Razorpay key secrets have no prefix, so they're caught by variable name (`…KEY_SECRET`) | A prefix rule would flag publishable key ids. |
| SEC-02 reads every committed text file except lockfiles and known binary types, checks `.env.example` for real key formats (not names), and builds evidence from the kind of secret plus a masked value, never the raw line | The reviewer found missed `.pem`/`.key` files and `.env.example` keys, and an unrecognised token printed in clear from an evidence line. |
| MCP config tokens: only values that look like credentials (16+ characters, letters and digits, no spaces) under token/secret/password/key/authorization names, plus tokens in `args` (`--token …`) and URL query strings, in agent configs at any depth of the repo | `AUTH_MODE=oauth2` was reported as a token. |
| Read-only git adds `--no-textconv --no-ext-diff` to `show` and `log` | The reviewer showed a repo-configured text converter running during `git show`; M4d's time machine will use `show`. |
| A scan limited to some checks builds the database only if one of them needs it; the test runner uses at most three processes | Keeps the suite under two minutes on four cores as checks are added. |

## Added (25 Nov 2026): database checks (M4)

| Decision | Why |
|---|---|
| **DATA-02 rule 4 flags UPDATE/ALL policies whose new-row check doesn't keep the owner** (`WITH CHECK (true)`, or no `WITH CHECK` and a `USING` that doesn't pin the owner), not every policy that merely omits `WITH CHECK` | Tested in PGlite: with no `WITH CHECK`, Postgres applies `USING` to the new row as well, so a user could not hand their review to someone else; with `WITH CHECK (true)` they could. Flagging the safe form would be a false alarm and its proof could never show an attack. The vulnerable-store example now uses `WITH CHECK (true)`. |

## Added (25 Nov 2026): after the M4 independent review

| Decision | Why |
|---|---|
| Restrictive policies never count as widening access (only DATA-02 rule 5, trusting `user_metadata`, can apply to them); DATA-04 reads only permissive update policies | Restrictive policies can only narrow what permissive ones allow. |
| DATA-02 rule 2 (no role named) is medium and signed-in-only when the rule already pins the owner; a login-only rule with no role named is reported as rule 3 | Visitors get nothing from `using (auth.uid() = user_id)`, so it isn't a public, Fix-now problem. |
| A policy "pins the owner" only when no `OR` could let other rows through; casts are allowed | `user_id = auth.uid() OR true` passed the old text check. |
| DATA-01 points at the statement that left row security off (a later `disable` beats the `create table`), and is low/internal when the table's API privileges are revoked | The reviewer found the wrong line, and critical findings on tables no API role can reach. |
| DATA-04 guard triggers must be `BEFORE … UPDATE` and compare `NEW.col`/`OLD.col` in code (comments ignored); a write check counts only if it pins the column to a subquery | Mentioning a column in a comment, or `credits >= 0`, doesn't stop a change. |
| DATA-05 raises an anon-readable view over a sensitive table to critical, like functions | CHECKS.md's raise applies to both. |
| DATA-06 reads its Detect line literally (a correlated join **and** search **and** no index leading with the tenant column); an uncorrelated `tenant_id IN (select …)` counts as a direct comparison | Users can belong to several teams; the timing leak needs the correlated, post-filter form. |
| DATA-07 flags realtime as open when any permissive rule lets every signed-in user receive **or send**, and adds triggers that broadcast a sensitive table's changes to an unguarded channel. Detecting which fields a client sends on a channel is left for later | Payload tracking needs data flow across components; the topic and policy rules cover the common hole. |
| Avatar and profile-picture buckets are public by design; `name` alone no longer marks a table as personal | Both produced false alarms. |
| DATA wording lives in `src/copy/data.ts` | CLAUDE.md: plain-English strings live in `src/copy/`. |

## Added (25 Nov 2026): promise checker (M4a)

| Decision | Why |
|---|---|
| Table references in promises (`shares`, `followers`, `entitlement`, `blocks`, `contact`, `members`) are positional `table(a, b)`, with each kind's order fixed in PROMISES.md | Matches the examples already in PROMISES.md and the fixtures; named keys can come in a later format version. |
| `seed:` in himaya.md maps `table.column` to a test value; `{n}` becomes a 4-digit counter so unique columns still work | ARCHITECTURE names `seed:` hints but not their shape; this is the smallest form that fixes "Can't check" for formatted columns. |
| Unknown route names in `admin-only-action` and `server-price` are checked when M5 and M6 add route discovery; until then those kinds are "Not checkable yet" | There is no route map to check names against before M5. |
| Promise changes compare `kind` and parameters with himaya.md on the default branch (`origin/HEAD`, `origin/main`, `main`, `origin/master`, `master`); a changed `says` alone isn't reported | The engine never reads `says`; working-tree edits count as "on this branch". |
| Broken promises with no matching finding are ranked items (`PROMISE:<id>`), kept out of `findings` | They come from the promise grid, not a check, and must not be counted as check findings. |
| Each test process keeps a copy of a fresh, empty PGlite in memory and starts later databases from it (never from disk) | A fresh PGlite takes about 2 s to start and a restored copy about 0.4 s; the suite went from 169 s to 112 s, back under the two-minute limit. |
| Each promise result records how long its check took (`ms`) | The done-when needs each grid under 3 seconds, and it helps spot slow grids. |

## Added (25 Nov 2026): after the M4a independent review

| Decision | Why |
|---|---|
| Every update, delete and insert case first runs as the database owner in a rolled-back savepoint; a data error there makes the promise "Can't check", and only a trigger or permission stopping the owner too counts as "nobody can" | A test value rejected by a CHECK constraint was being read as a user's refusal, turning broken promises into Kept. |
| Changed values respect CHECK lists and enum labels, and the grid uses the first column the owner can actually change | Same cause: `'-changed'` on a `status in ('draft','final')` column. |
| Each grid has legitimate-use cases (the owner reads their row, a sharee reads, an active subscriber reads, a team-mate reads, a visitor reads a public row); if one fails the promise is "Can't check", never Kept | A grid that refuses everything for an unrelated reason (missing grants) would otherwise read as Kept. |
| `hidden-columns` gives each hidden column a distinctive value, adds one related row in every table that references it (so joining views have data), and checks zero-argument functions that read it; functions with arguments are left to DATA-05 | Nullable columns stayed NULL and joined views were empty, so the checks always passed. Himaya can't guess what a function's arguments mean. |
| `role-only-column` also tries updatable views over the table and functions that update the column, calling them with the row's ID; a function whose arguments Himaya can't fill makes the promise "Can't check" | PROMISES.md requires "through every function or view that can reach it". |
| `subscribers-only` tries an "expired" subscriber only when the promise names an expired value or an end-date column | Otherwise the "expired" user was really an active one, which invented a broken promise. |
| `tenant-isolation` makes team rows through foreign keys, two members per team, and tries reading, changing, deleting, adding a row to another team and moving a row into another team | Random team IDs failed the foreign key, so the promise was always "Can't check". |
| Unknown tables and columns anywhere in a promise make it "Invalid" (listed as a profile problem and counted in the summary line, like a promise that can't be read at all) | The checklist says unknown names are errors, and an invalid promise must not silently drop out of "N broken". |
| Changes to `role_membership`, `seed`, `sensitive_tables` and `public_tables` on a branch are reported first, with promise changes | They change what the grids test without touching any promise. |
| Not tried (recorded, not hidden): admins in `own-rows` (the read-back says "not covered"), editor roles as viewers in `audience` (the format doesn't say what editors may see), visitors and strangers in `blocks` (the promise is about the blocked person only), listing files separately from opening them (both are a select on `storage.objects`) | Each would need a meaning the v1 format doesn't give. |

## Added (25 Nov 2026): Himaya Guard (M4b)

| Decision | Why |
|---|---|
| Guard blocks only what an edit adds (statements, secret names, imports, dependencies that weren't there before), never a problem already in the file | An old problem must not block unrelated work; `scan` reports it. |
| Red-line names for `guard_ignore`: `DATA-01`, `DATA-02`, `SEC-01`, `SEC-03`, `PROMISE`, `DEPS-04` (and `PAY-02` from M6). `PROOF` (Himaya's own tests) can't be switched off | The homework must stay protected even if an agent edits himaya.md. |
| The open-policy red line covers tables in `sensitive_tables` plus every table a database promise names; reading everything is allowed on `public_tables` and `public-read-admin-write` tables | Those are the tables the owner said matter, and public catalogues are meant to be readable. |
| For installs and new dependencies, a lookalike is blocked even when the real package is already a dependency; the known-bad list and lookalike rules are shared with DEPS-04 in `src/engine/package-names.ts` (one edit away only for names of 5+ characters, moved hyphens, `-js`/`-node` suffixes, fake scopes) | Adding a near-twin next to the real package is how slopsquatting works; the narrow rule keeps false alarms near zero (`react-dnd`, `preact` and `uuidv4` pass). |
| `himaya guard` loads only Guard: `src/cli/index.ts` imports the rest of Himaya lazily; the SEC-03 red line reads the client file and the local files it imports as text (no code model) | Measured 0.17–0.24 s per call on this Mac, including Node's start. |
| `init --guard` asks on a terminal, or needs `--yes` when not run in one, and writes only the PreToolUse entry for now (the Stop entry comes with `guard --stop` in M4e) | "Only after a yes"; the full `init` is M10. |
| The recorded Guard inputs (`tests/guard/*.json`) name the fixture sentinel and lookalike packages in install commands; they are data that Guard reads and are never run | The done-when needs exactly those cases. |

## Added (25 Nov 2026): after the M4b independent review

| Decision | Why |
|---|---|
| Lookalikes are only typing slips (two neighbouring letters swapped, a letter doubled or dropped from a double), squashed hyphens, a `-js` suffix, or a near-copy of a popular scope; packages under verified organisation scopes (`@vitejs`, `@stripe`, `@next`…) are never lookalikes; `allowed_packages` is honoured | The first rules blocked `@vitejs/plugin-react`, `mysql`, `tslint` and `openapi`; a wrong block costs more than a miss. |
| Shell commands are read the way a shell splits them (quotes across lines, here-documents, redirections). Proof files are blocked only when they are written, moved or removed (a redirect target, `rm`/`mv`/`tee`/`sed -i` operands, the destination of `cp`); SQL only when given to `psql`; secret names only when `echo`/`printf`/`cat` writes them into a code or env file | Reading or running Himaya's tests, renaming a leaked variable and commit messages that quote red-line text were blocked. |
| DATA-01 and DATA-02 red lines cover only `public` tables, user roles (`anon`, `authenticated`, `public`), and a table whose row security is still off at the end of the file; `public_write_tables` and `shared_tables` are honoured; every column list in a grant is read | Matches what the DATA checks report; `service_role` policies and disable-then-enable migrations are normal. Table-wide grants are left to DATA-04 (Supabase grants them by default). |
| SEC-01 red line only in code and env files; SEC-03 skips `import type` and modules marked `"use server"` | Docs that warn about a name, and client components calling server actions, were blocked. |
| `guard_ignore` names must be a Guard red line; `PROOF` and the new `GUARD` red line (an edit that adds a `guard_ignore` to himaya.md) can't be switched off, and are profile problems if listed | Only the owner switches a red line off; an agent can't do it for itself. |
| `init --guard` refuses to rewrite a settings file with comments (gives the entry to paste instead) and reminds the owner to pin himaya exactly; `--yes` stays for non-terminal runs, where the owner's agent asks first | Rewriting would lose comments; AGENT-01 only accepts a pinned Himaya. |
| Timing, honestly: Guard takes 0.15–0.24 s per call on this Mac. The documented hook command `npx --no-install himaya guard` adds about 0.6 s of npx start-up (0.75–0.88 s in all). Running `node_modules/.bin/himaya guard` directly would avoid it, but changing the documented command is left as an open question | The done-when's 300 ms holds for Guard itself, not for npx; the exact command is fixed in CLAUDE.md rule 13 and AGENT-01. |

## Added (25 Nov 2026): tripwires (M4c)

| Decision | Why |
|---|---|
| Tripwires never answer a request themselves: the middleware hands the check to `event.waitUntil` and always returns `NextResponse.next()`. A decoy path the app doesn't serve gets the app's own 404, and a replayed lure gets the app's own answer (its normal 401 on protected routes), byte for byte and in the same time | Observe only, by construction: there is no trap response that could differ from the real one. `tripwire test` checks the decoys aren't real routes, that the middleware is exactly Himaya's template, and that a slow webhook never holds anything up. |
| `tripwire add` refuses an app that already has `middleware.ts` (it gives the one line to add by hand), writes a small client component that carries the lure into the page plus one line in the root layout, and keeps the lure value only in the gitignored `.env.local` | Himaya never rewrites the owner's middleware; the lure must be in the browser bundle; the value must never be committed or printed. |
| `tripwire test` runs Himaya's own template (built from `.himaya/tripwires.json`), and only when every tripwire file still has the hash Himaya recorded; alerts go to an injected recorder, never the network | Himaya never runs project code it didn't write, and makes no network calls. |
| Himaya's git writes live only in `src/engine/git-branch.ts`: `himaya/` branches, never main; hooks, fsmonitor, global attributes and signing are switched off; files are stored with `hash-object --no-filters`; it refuses uncommitted or staged changes. Filters set in the repository's own `.git/config` could still run while git refreshes its index; they can't arrive with a clone | Repository settings can start programs (SELF-DEFENCE §7). |
| Decoys come from a shipped list of commonly probed paths (`src/data/tripwire-decoys.json`, paths only); `next.config` rewrites aren't read yet | The app's file routes cover the common case; a decoy that a rewrite serves would show up as an ordinary page in testing. |
| `himaya threats` is a minimal view until the full threat-track report: it shows only the detection layers on TT-02 and TT-06, labelled "detection, not defence" | The roadmap asks for this now; the full report is a later milestone. |

## Added (25 Nov 2026): after the M4c independent review

| Decision | Why |
|---|---|
| `tripwire add` checks everything before writing anything: a clean working tree (nothing uncommitted or staged), no path that goes through a link, no existing middleware or `proxy.ts`, a TypeScript app, and a lure name no code or env file already uses | A failed run left a half-made branch and committed the owner's unsaved work; a hostile repository could redirect writes outside the project; a real key under the lure's name would have been silenced. |
| The generated code reads the lure as `process.env.NEXT_PUBLIC_…` by name | Next.js only includes environment values it can see by name; a computed lookup is empty once deployed. |
| `tripwire test` runs Himaya's middleware template against a stand-in for `next/server`: a trap, a lure and a normal request must all get the same pass-through before any alert settles. With the decoy-not-a-route check, that is what "the same response as a real 404/401 in the same order of time" means here, rather than comparing live responses, which would need running the owner's app | The first test only timed the synchronous part of the call. |
| IP addresses are shortened after removing ports and brackets, with IPv6 expanded before keeping the first 48 bits; anything unrecognised becomes "hidden" | Ports and short IPv6 forms leaked full addresses. |
| Alerts carry `text` (Slack) and `content` with no mentions allowed (Discord); the request path is stripped of `@`, `<`, `>` and `&` | Discord rejects messages without `content`, and lure-hit paths are chosen by whoever sent them. |
| The 5-a-minute limit is per running instance of the app (serverless apps may run several); the "and N more" summary goes with the next alert after the minute | Module state is all a dependency-free helper has; `tripwire list` says so. |
| The scan's link check matches whole paths (not `/api/admin/export-csv`), skips build output folders, reads `app/robots.ts` and `app/sitemap.ts`, notices when the lure is removed from the layout, and counts tripwire problems in the summary line | False alarms on look-alike paths; results belong in the summary line. |
| `.himaya/tripwires.json` is accepted only with expected shapes (lure names `NEXT_PUBLIC_…`, decoy paths, ids); anything else makes `tripwire test` refuse | Its values become environment names and code. |

## Added (25 Nov 2026): exposure time machine (M4d)

| Decision | Why |
|---|---|
| The scripted history starts from `secure-store`, not `vulnerable-store` | The roadmap says the app starts safe; `vulnerable-store` has every weakness from day one, and `secure-store` is the same shop with them fixed. |
| Files at a commit are read by blob id (`git show <blob>`) from `git log --raw`, written to a temporary folder and scanned there with DATA-01 to DATA-05, SEC-01, SEC-03 and the promise grids; problems are matched across commits by check and table (or title) | Only `rev-list`, `log` and `show` are allowed, and the working tree must never change. |
| Bisection assumes a problem stays open once opened; problems first seen at an evaluated commit and closed by now are bisected for both ends. A problem that opened and closed between two commits Himaya didn't evaluate can be missed, and the limits say so | Evaluating every commit would break the 2-minute budget on long histories. |
| Secrets in history are tracked by value per file from the start of the range; a value counts as removed when the last file holding it changes without it, and is reported masked | "Removed" must mean gone from every file, yet still in the history. |
| "Open for N days" uses `git log -L` on the line a Fix now finding points at (when that line was last written) | One cheap read-only call per item; ranking is unchanged. |
| `himaya history --report` adds `.himaya/reports/` to `.gitignore` itself (with a comment) before writing the report; `init` will do the same when it is built in M10 | Reports describe weaknesses and must never be committed. |

## Added (25 Nov 2026): after the M4d independent review

| Decision | Why |
|---|---|
| The time machine replays every commit that changed a file it checks (up to 40); only beyond that does it sample evenly and bisect wherever two neighbouring samples disagree, and then a limit line says how many it replayed | Bisecting only from the first and last commit missed holes that had already been closed (the main question an owner asks) and gave a reopened hole one long, overstated window. |
| Windows are built from runs of presence across the replayed commits, so a hole that closed and reopened gives two windows; a problem present at the first commit Himaya read is "before <date>" ("at least N days") unless that commit is where the project began and the clone isn't shallow | Each window must be a time it really could have happened. |
| "Open for N days" uses the line's most recent change, and is left out when the file has uncommitted edits | An edit in place (`enable` → `disable`) is the usual way a hole opens; the line number comes from the working tree. |
| A secret moved between files in one commit is still "in the files"; removal is judged after each whole commit, keeping the latest removal | A move was reported as removed on the day it moved. |
| History reads pass `--root --no-show-signature --no-color`, with `core.quotePath=false`, `log.showSignature=false` and no replace objects | The owner's own git settings could hide the first commit, whole commits or non-ASCII paths. |
| Exposure reports are never written through links, and only after `.himaya/reports/` is really in `.gitignore`; `init` adds that line too | A hostile repository could redirect the write; the CLI claimed protection it didn't have. |
| Limits say when only part of the history was read (range or `--since`) or the clone is shallow; `--since` after the newest commit reads nothing | Older secrets and problems would otherwise be silently missing. |
| Not changed: secrets are still read one `git show` per changed text blob (fine for the typical app the 2-minute budget is for; a faster batch reader needs `cat-file`, which the time machine doesn't allow) | Recorded so it isn't mistaken for an oversight. |

## Added (25 Nov 2026): consequence diff and the done gate (M4e)

| Decision | Why |
|---|---|
| The access map tries, for every table, visitor / the row's owner / another signed-in user / an admin (when the profile defines one) × read, add, change, delete, and the owner handing a row away; ownership comes from an `own-rows` promise or a column referencing `auth.users`, otherwise "signed-in users" on any row | ARCHITECTURE's roles × actions, in words a non-coder can approve. |
| Only tables whose inputs changed are tried on either side: a table's fingerprint is its catalog entry, every migration statement naming it, every function body and himaya.md; database promise grids run only for those tables | Unchanged inputs give unchanged access; this keeps both sides inside the 30-second budget and the done gate fast. |
| A broken promise line names the promise id and the engine's own first failing case, never the owner's `says` sentence | The engine never reads `says`; the agent still gets one plain sentence. |
| The scripted M4e repository starts with reviews readable by signed-in users only | In `secure-store` reviews are already public, so the done-when's "public reviews" commit would change nothing. |
| `guard --stop` remembers its last result for an unchanged working tree (see the review block below for where), counts blocks per distinct change, and after three blocks lets the agent stop with a `systemMessage` warning the owner sees | The agent retries stopping; repeating a 10-second diff each time would stall it, and the gate must never trap. |
| Snapshots of a commit read files by blob id from one `git log --raw` pass, several `git show` processes at a time (same read-only, safe settings) | Listing folders and reading files one by one took 2.5 s per side. |
| The universal gate checks up to three leads at once (each already has its own fresh copies); the budget is still taken in lead order | Same results, less waiting on test runs. |
| Test speed: a copy of the database with the Supabase setup applied is kept per process (as with the empty copy, made in-process, never from disk), and test files share worker processes (`isolate: false`) | The suite had grown past two minutes; it now takes about 100 s. |

## Added (25 Nov 2026): after the M4e independent review

| Decision | Why |
|---|---|
| A table's fingerprint is read from the database the migrations leave behind: the table, its policies, table and column grants, triggers, the tables its policies mention, every function in every schema with its security settings and grants, default privileges, and himaya.md | Statement text missed policies made in loops, `grant`/`revoke … on all tables`, quoted names and helper functions in other schemas, so the diff said "Nothing else changed" when access had changed. |
| Every changed table Himaya couldn't check, on either side, gets a "?" line, and the closing line then says only what Himaya could check; a table it couldn't check before is never reported as "can now"; a code detector that fails on one side stops code lines being compared | Hiding uncheckable tables, or inventing "can now" lines from a missing base, breaks rule 5. |
| When the owner column is the key (`profiles.id` = the user's id), each "add" attempt uses a new user; code exposures are keyed by place (check, file and anchor) | `profiles` couldn't be checked at all, and a second leak of the same kind showed no line. |
| A promise Himaya could check before and can't now gets a ⚠️ line | Nobody would otherwise see that it stopped being checked. |
| The done gate compares with the commit the agent's session started from (by `session_id`), treats "?" lines and unchecked promises like wider access (shown once), counts blocks in a row whatever changed, remembers changes it gave up on, and says once per session when there is no commit to compare with | Committing before stopping, alternating changes and empty repositories got past it silently. |
| The done gate's memory lives in the temp folder (`himaya-guard/<project hash>.json`), not `.himaya/guard-state.json` | Writing inside the project changed the owner's `.gitignore`, which the agent could then commit. The memory is a convenience, not a boundary: an agent able to edit files could edit it anywhere, and the CI gate stays the wall (rule 13). |
| Snapshot folders left by an early exit are removed when the process ends; both sides keep the same files in the same order (migrations and himaya.md first) and say when the 3,000-file cap was reached | They can hold copies of env files; different caps on each side gave false lines. |
| The universal gate runs leads that start the app one at a time; an unexpected error is raised after the other leads finish | Apps on random ports could answer another lead's readiness check. |
| AGENT-01 recognising the exact `guard --stop` entry is in CHECKS.md now; the check itself is built in M7c | AGENT-01 doesn't exist yet. |
| The diff compares each half only when its files differ (migrations and himaya.md for the database, everything else for code), and the done gate skips the diff when the working tree has the same git content ids as the base | Unchanged halves can't change access; this keeps the gate quick. |
| Suite time is about 100 s on a quiet machine and up to about 125 s while the Claude app itself is busy (measured on this Mac); the heaviest files are the universal loop, the done gate and the database guard tests | Recorded honestly; kept under watch as later milestones add tests. |

## Added (25 Nov 2026): hunt mode (M4f)

| Decision | Why |
|---|---|
| Candidates file format: `{"candidates": [promise objects with an optional "surface"], "ideas": [{"surface", "text"}]}`, at most 1 MB and 200 candidates; each candidate keeps only its id, kind and the kind's parameters (`says` is dropped before anything else sees it) | Untrusted input from AI hunters; the engine never reads `says`. |
| Candidates are checked by putting them in place of the profile's promises in a fresh scan context, exactly like saved promises; unknown tables or columns drop them (counted), and kinds that can't be checked yet are listed under "Couldn't check" | One code path for promises and suggestions. |
| `himaya hunt confirm <id>` saves the suggestion into himaya.md with the engine's read-back as its sentence, rebuilt from the re-checked rule (never text stored in the summary file); answering a rule already saved or dismissed, or reusing a promise id, is refused; `himaya hunt dismiss <id> --reason` adds it to `hunt_dismissed`; a rule already saved or dismissed (same kind and parameters) is never suggested again | The owner confirmed the read-back, not the hunter's words; the hunter's sentence never reaches the owner's file. |
| The scan's summary line counts every unanswered suggestion from all hunt summaries dated up to today (`hunt: N need your answer`); a second hunt on the same day adds to that day's file | A later or same-day file must not hide earlier answers. These files are gitignored, so an agent that deletes them can still hide pending answers, and CI can't see them: the count is a reminder, not a guarantee. |
| `hunt check` deletes a candidates file only from `.himaya/hunt-candidates/` (where AGENT.md rule 26 now says to write it), and refuses any JSON file without a `candidates` or `ideas` list | The first version deleted any JSON file it was pointed at, `package.json` included. |
| A table owned through a parent row (order_items → orders) is offered the owner kinds in `himaya surfaces` | That is how the planted hole works. |
| "`verify` works on it" for a confirmed hunt promise arrives with promise proofs in M9; until then the done-when is met up to it becoming `PROMISE:items-private` in Fix now | `verify` doesn't exist yet. |

## Added (25 Nov 2026): after the M4f independent review

| Decision | Why |
|---|---|
| Kind lookups use own keys only (`Object.hasOwn`), in the candidates parser and the promise schema | `kind: "constructor"` crashed the whole hunt. |
| Candidate parameter strings are at most 200 characters, a candidate's parameters at most 4,000 characters, `subscribers-only` `status` accepts only its four keys, a dropped entry is named only by a well-formed id, and ideas are capped at 20 per file with what was cut counted | Hunter text rode along in nested values and ids into himaya.md and the terminal. |
| Writing to himaya.md keeps the fence (`yml` or `yaml`) and doesn't re-flow long lines | Owners' formatting should survive a confirm. |
| The live run's raw hunter answers and `hunt check` output are kept in `tests/hunt/live-run-2026-11-25/`, and the preview says how they were combined | "Verbatim" needs records to check against. |

## Added (25 Nov 2026): access and injection checks (M5)

| Decision | Why |
|---|---|
| A login check is a call that asks the server who the user is (Supabase `auth.getUser/getSession/getClaims`, NextAuth `getServerSession`/`auth()`, Clerk `currentUser`/`auth()`), or a call to a project helper whose own body makes one. Helpers come only from ordinary server files: route handlers, pages, layouts and browser code never count | Route handlers named `GET` made every other `GET` look protected. |
| An admin check also reads a role the user can't edit (a profiles column such as `is_admin`, `app_metadata.role`, a role claim); anything read from `user_metadata` never counts. ACCESS-02 looks at files under an `admin` folder and the server-action files admin pages import; a page is guarded by its own server-side check or a layout above it | CHECKS.md: role from data the user can't change, checked on the server. |
| ACCESS-01 skips routes whose path names a webhook or that verify a signature (PAY-02's job) and `public_write_tables`; a session check in `middleware.ts` makes it low | CHECKS.md's "Not a finding when". |
| ACCESS-03 treats a table as sensitive when the profile lists it or it has an owner column; owner-only row security (and a client that isn't the admin client) makes it low | The context downgrade in CHECKS.md. |
| ACCESS-04 accepts a redirect target that passes through a check for a leading `/` and a rejected `//`, in the handler or in a helper it calls | The safe form in CHECKS.md, wherever it lives. |
| ACCESS-05 counts any login call or a login/sign-in page anywhere in the app as "has a login" | Quiet beats loud: a wrong "no login at all" would be alarming. |
| INJ-01 follows request values one function deep (v0.1). Shell and `vm` sinks count only in files that import `child_process` or `vm` (`eval` and `new Function` always); values first passed through `Number`, `parseInt`, `z.enum`, `.uuid()` and similar strict schemas don't count; fetches are fine when the function checks an allow-list of hosts; file paths when they are resolved and checked against a root | A RegExp's `.exec` was read as a shell command; the rest mirrors CHECKS.md. |
| `admin-only-action` promises are checked now: each listed route must exist, and each page and handler serving it must check the admin role on the server. Routes in `server-price` promises must exist too (their checking comes with M6) | The kinds M5 feeds; unknown names are errors. |
| `himaya surfaces` now lists routes and server actions after tables (admin and writing ones first) | ROADMAP M4f: routes and server actions from M5. |

## Added (26 Nov 2026): after the M5 independent review

| Decision | Why |
|---|---|
| A login or admin check counts only when it **refuses**: an `if` on the result that throws, returns, redirects or calls `notFound()`. A helper that refuses by itself (throw, redirect, `notFound`, a 401/403 response) protects every caller; one that returns the user or a flag protects a caller only when the caller refuses on what it returned | A layout that reads the role to hide a link, or a helper that returns null, guarded nothing. |
| Helpers are found by resolving each call through the caller's own imports to `file#name`, never by bare name | Two `requireUser` functions in different files made the loose one look safe. |
| `@/x` imports resolve to the project root or `src/` when no tsconfig alias covers `@/` | Next.js's default mapping; no npm package name starts with `@/`. |
| `middleware.ts` protection counts only for the paths its `config.matcher` covers; middleware that refuses non-admins also guards admin pages | Middleware limited to `/dashboard` doesn't protect `/api`. |
| ACCESS-01 skips a webhook only when it proves its sender (provider SDK, HMAC with a constant-time compare) or is a Stripe/Razorpay webhook (PAY-02's job), not any path named "webhook". Server actions written inline in a page (`"use server"` in the function body) are entry points | Review: a path name proves nothing. |
| ACCESS-02 also covers `(admin)` route groups | Route groups are a common way to build admin areas. |
| ACCESS-03 seeds taint from a handler's request parameter and every server-action argument; an owner filter counts only when its value isn't from the request; the admin client is recognised by following it to a service-role key, not by its variable name. When migrations exist but can't be read, a note says ACCESS-03 used only the profile | Review: `.eq("user_id", body.userId)` is the attacker's choice. |
| ACCESS-04's same-site check must reject both `//` and `/\` (or compare the parsed origin, or use a regex that excludes both) | Browsers treat `/\evil.example` like `//evil.example`. |
| INJ-01: fetches count only when the user picks the scheme or host (a fixed-host template ending in `/`, `?` or `#`, or `new URL("/x", req.url)`, is fine); `.filter`/`.not` only for the raw `in`/`or` operators or an operator from the request; `textSearch` only when built with interpolation; `*Unsafe` calls, shell and `spawn` with a request value in any argument; `rpc` given SQL text built in code. The strict-schema exemption applies only to a value parsed directly by `Number`/`parseInt`/`z.enum`/`z.number`/`.uuid()` (never `z.object`). It follows values one call deep into the project's own functions, resolved through imports | Review: too broad on fixed-host fetches and `.filter("status","eq",x)`, too narrow on spawn arguments and helpers. |
| `admin-only-action` also checks server actions the route's pages import; route matching prefers a static route over a dynamic one, supports catch-all segments and Pages Router pages | Review: an unchecked action on an admin page breaks the promise. |
| The database's one-time setup (engine start plus the Supabase shim) may take up to 120 s instead of 30 s | On a hot 2020 MacBook Air throttled to 22% CPU speed, the first start took 33 s and every database check was skipped. |
| Tests start the database engine once per test process in a setup step (`tests/helpers/warm-db.ts`) with its own 180 s limit | On the throttled laptop the first start took over 30 s and failed whichever test needed the database first; tests should measure their logic, not engine start-up. |
| Not covered in v0.1: stored XSS (HTML saved earlier and shown later), `util.promisify(exec)` and other wrapped sinks. The per-check "fixed" fixture case arrives with the fixes in M9; secure-store stands in until then | Recorded so nobody reads silence as coverage. |

## Added (26 Nov 2026): payment checks (M6), after its independent review

| Decision | Why |
|---|---|
| PAY-01 to PAY-05 live once in `src/packs/payments/` and both the `razorpay` and `stripe` packs list them; the scan runs a check that two packs share only once | One detector per check. The first version skipped them in one pack, which counted them as "checked and fine" next to their own findings. |
| PAY-01 flags an amount (`amount`, `unit_amount`, `total`, `subtotal`, `amount_total`, never Stripe's `price`, which is a catalog Price ID, and never inside `metadata`/`notes`) that comes from the request or a server action's argument: read, parsed, clamped (`Math.*`), summed from the request's own prices (`items.reduce(… i.price …)`) or converted by a project function that only does arithmetic (`toPaise`). A project function that looks prices up (`priceCart(items)` using a price table or the database) is the server's own price. A project helper that sends one of its arguments as the amount is followed to its call sites. An amount refused when it differs from a server total is fine | CHECKS.md's detect and "Not a finding when", and the review's false positives (Price IDs, metadata, parse inside a helper call) and misses (reduce, `Math.max`, converters, wrappers). |
| PAY-02 looks only at Stripe/Razorpay webhooks (a payment event named, or a webhook path in a file that uses either SDK) and only at methods with a body. A signature check counts when it is a real call (never a comment), stops the handler on failure (the SDK's throwing `constructEvent`, a helper that throws, or an `if` that returns or throws on its result), and comes before the first database change; helpers resolve through imports. A check on a re-parsed body is "likely", with its own explanation | The review: Clerk/svix webhooks and GET pings were flagged; comments, ignored results and late checks passed. |
| PAY-03 looks only at payment records (orders, payments, invoices, subscriptions, bookings, purchases, carts) and needs the amount and the currency compared with a record read from the database (or the read filtered by them); browser code that marks one paid is a finding of its own | The review: a task marked "completed" was flagged, `p.currency !== "INR"` passed as a comparison, and the client-side callback case was missing. |
| PAY-04 is satisfied only when the first change is recording the event (a processed-events table, or a table with a unique `*payment_id`/`*event_id`) and the handler stops on its error before anything else, or when a status check gates every change (a refusing status test first, or a status-conditional update whose result is checked before the next change) | The review: any unique index anywhere, a late log insert, or a status-conditional update followed by an unconditional grant all passed. |
| PAY-05 counts grants as reward-like database functions or writes to reward tables or columns outside the payment records (points, credits, wallet, cashback, rewards, referrals, balances, coupon uses, access, entitlements, enrolments, plans, tiers, upgrades), in webhooks and in payment-verify routes. A grant held as pending is fine; it is reversed only when a write inside a refund or dispute branch names the same grant. Cash-like grants are high | The review: mentioning the grant anywhere in a refund handler counted as reversing it, a paid invoice's `balance: 0` was a "reward", and verify routes were never seen. |
| Not covered in v0.1: stock reductions (the shop's loss, not a reward the customer keeps), rewards spent or withdrawn before the return window closes, and proportional reversal of partial refunds (needs running the app; M9 proof variants cover it for Himaya's own fixes) | Recorded so nobody reads silence as coverage. |
| `server-price` promises are checked with PAY-01: broken when PAY-01 finds a request amount in a listed route's files or the server actions its pages import | The kind M6 feeds. |
| Guard's PAY-02 red line is text only: it blocks a write or edit that leaves a server route (App Router route, Pages API, Supabase edge function) acting on payment events with no signature check, but never an old unsigned webhook the edit doesn't touch. A helper named `verify…Signature`/`verify…Webhook` counts | Guard is a seatbelt: a missed case is caught by the scan, a false block gets Guard uninstalled. |
| Hunt mode lists payment flows (server entry points that create a payment) after tables, with `server-price` | ROADMAP: M6 adds payment flows to `himaya surfaces`. |
| Payment wording, and the first failures of code promises, live in `src/copy/` (`PAY_TEXT`, `CODE_PROMISE_FAILURES`); PAY-01 says "a tiny amount", not "₹1" | CLAUDE.md: plain-English strings live in `src/copy/`; Stripe shops don't charge in rupees. |

## Added (26 Nov 2026): hardening checks (M7), after its independent review

| Decision | Why |
|---|---|
| HARD-01 to HARD-07 live in the `nextjs` pack (they read Next.js config, middleware and handlers); HARD-08 and HARD-09 in `core` and read files as text, so they work in any JavaScript or TypeScript project | CHECKS.md puts HARD-08 and HARD-09 in `core`. |
| HARD-01 reads `next.config.*`, `middleware.ts` and host configs (`vercel.json`, `netlify.toml`, `_headers`, `firebase.json`, `staticwebapp.config.json`) together, with comments removed, and names only the missing headers; a report-only content policy doesn't count as `frame-ancestors`. HARD-04 ignores comments too | CHECKS.md: report only the missing ones. The review: a TODO comment naming a header counted as setting it. |
| HARD-02 covers handlers that send login codes, take logins or codes, create payments, or let visitors who aren't signed in add rows; payment webhooks (signed by the provider) and AI endpoints (AI-01's job) are left out. Public contact forms that only send an email count as forms. A limiter counts in the handler, one helper deep, or in middleware whose matcher covers the route (a server action counts as its page's route); `.limit()` counts only on an object whose own name says rate or limit, never a query. When the app calls Supabase Auth from the browser, the scan notes that Supabase's built-in limits apply and should be checked in the dashboard | The kinds and the Supabase note CHECKS.md names. The review: `.from("generated_images").limit(1)` counted because "rate" was inside a table name. |
| HARD-03 looks at handlers that read `req.json()`/`formData()` and at server actions' arguments. Fine only when the whole input goes through a schema parse (zod, valibot, yup; never `JSON.parse`, `Date.parse` or `Object.is`), every field used is `typeof`-checked, or it is handed to project functions that each parse all their own parameters | CHECKS.md: "the whole input". The review: one `typeof`, `Date.parse`, or a callee parsing anything at all cleared the handler. |
| HARD-05 flags log calls in server code whose arguments carry the request or its body (whatever the variable is called, through request taint), headers, whole payloads, user or customer details, tokens or sessions, a secret environment variable or all of `process.env`; IDs, counts, statuses, event types and descriptive fields (`passwordUpdatedAt`, `tokensUsed`, `isAdmin`, `cardBrand`) are fine, and `logSafe`-style helpers aren't log calls | "Logging only IDs or redacted fields" is the safe form. The review: `console.log("Received", data)` was missed and `tokensUsed` flagged. |
| HARD-06 flags responses (and server-action return values) carrying a caught error or a database `{ error }`: its message, stack, details or the object itself, also when cast (`(error as Error).message`) or passed bare (`NextResponse.json(error)`) | CHECKS.md: `error.message`, `error.stack` or raw database errors. |
| HARD-07 checks, per handler: refusals on who the caller is (a variable from an auth call or login helper, or a `user`/`session`/`role`/`admin` field, matched as whole words) that answer 401/403, throw an auth error or redirect to log in; failed logins answered with 401/403 or "wrong/incorrect"; login-code requests; admin writes; and webhook signature failures (including a `catch` around `constructEvent`). Any logger counts (securityEvent, logSafe, console, Sentry, logger), directly or through a helper, and a refusal on the result of a helper that records it (`requireUser`) is fine | CHECKS.md: a logging helper or observability SDK on those paths. The review: "Username is required" and a 400 for bad input were read as security refusals. |
| HARD-08 is text-based: access-granting names made with `Math.random()` or the clock (React keys, shuffles and expiry times are not); a fast hash whose input is the password itself (not an email for Gravatar or a reset token); `jwt.decode` when nothing in the app verifies tokens (browser code reading expiry is fine); `jwt.verify` allowing `none` (high) or without a fixed `algorithms` list (medium: jsonwebtoken 9 already narrows algorithms by key type); signing secrets written in code, including a fallback for a secret environment variable; and secret or signature comparisons with `===`. One finding per kind per file, and quoted values in the evidence are masked | CHECKS.md's list. The review: a hardcoded secret appeared in the evidence, JWT findings overclaimed, and nearby words made Gravatar hashes look like passwords. |
| HARD-09 treats `public/` and `static/` as published whole, plus committed `dist/`, `build/` and `out/` and a Vite `publicDir`. A server calling `express.static(".")` (or `process.cwd()`, or `__dirname` for its own folder) publishes that folder's top-level files, its `.git` folder, and top-level dotfiles only with `dotfiles: "allow"`, as serve-static does. Files in a served folder count even when gitignored, because the folder is published from the working copy. `.key`/`.pem` count only with `PRIVATE KEY` inside; personal data in a dump means an email or a real-looking phone number, never a date. Values are judged but never shown | A gitignored `.env` in `public/` still ships with `next build` and CLI deploys. The review: the root `.git` was missed while a root `.env` was overstated, and Keynote files and timestamps raised false alarms. |
| The per-check "fixed" fixture case arrives with the fixes in M9; secure-store stands in until then, as recorded for M5 | Same reason as M5: fixes are written in M9. |
| Not covered in v0.1: rate limits enforced only at the host or CDN (named as a "you need to check this yourself" item in M8's platform checklist), logs written by third-party libraries, and HARD-08 patterns outside JavaScript and TypeScript | Recorded so nobody reads silence as coverage. |

## Added (29 Nov 2026): AI feature checks (M7b), after its independent review

| Decision | Why |
|---|---|
| The AI checks live in `core` and run only when the app uses an AI SDK or calls a provider's API host. An AI call is a provider method (chat completions create/parse/stream, the Responses API, Anthropic messages, Gemini, Groq, Mistral) on a client traced to an AI SDK through its own import or local construction (never because the file imports some AI SDK, so Twilio's `messages.create` and PostHog's `capture` never count); the Vercel AI SDK's `generateText`/`streamText`/`generateObject`/`streamObject`; LangChain's `invoke`/`stream`/`call`/`batch` on a LangChain model; and `fetch` to a provider host, also through a constant | CHECKS.md's SDK list; matching method names alone would read SMS, email and analytics SDKs as AI. |
| AI-01 flags a route or server action that calls a model (directly or one helper deep) when it is signed-in with no rate limit, or public unless listed under `public_ai` in himaya.md (with a reason) **and** rate-limited **and** capped by a usage budget that refuses requests (here or one helper deep). A missing answer-length cap is named in the explanation. Admin-only actions are left out. The spend-limit reminder is a human step naming the provider | CHECKS.md: a deliberate public demo needs the profile's mark, a limit and a cap. The review: any call named like `trackUsage()` passed as a cap. |
| AI-02 follows model output (and every tool's arguments, which the model writes) into INJ-01's sinks and redirects. Only a strict schema (zod enums, literals, numbers or booleans, with no free `z.string()`) or a known HTML sanitiser cleans it; `JSON.parse`, `marked.parse` and loose schemas don't. In browser code it flags chat messages from `useChat`/`useCompletion` rendered with `dangerouslySetInnerHTML`, and markdown with raw HTML switched on | CHECKS.md: "zod with enums/literals". The review: tool arguments and client-side rendering were missed. |
| AI tools are found as `tool({ execute })` (Vercel AI SDK), `tool(fn, { name })` and `new DynamicStructuredTool({ name, func })` (LangChain), and `switch` dispatchers whose cases name tools declared with `parameters`/`input_schema` (OpenAI and Anthropic function calling). A model call's tools are resolved through variables (also inside functions), imports, functions returning them, spreads and array elements, and matched by where their handlers are; dispatcher tools by name only in files the call can reach. LangChain `bindTools` and agent builders count as calls with tools | The common shapes in vibe-coded apps; the review found spreads, factories and LangChain agents missed and same-named tools cross-wired. |
| AI-03 flags a tool that changes data or sends something when it uses the admin client for that change, changes a record the model picks by ID without an owner filter from the session, or moves money, sends messages or deletes (through Supabase or Prisma, Drizzle, MongoDB or raw SQL) with no confirmation. A proposal is only an insert into a proposals table through the user's own client, owned by the session's user. A confirmation counts only when a proposal row is read for the session's user and checked as confirmed before acting; text in comments or the model's own arguments never counts. Exposure comes from the routes that reach the tool | The review: `support_requests` deletes passed as proposals, and the word "confirm" anywhere passed as a confirmation. |
| AI-05 judges each model call or agent builder given tools: [A] the route isn't admin-only, or a tool reads content others write (reviews, comments, messages, tickets…); [B] a tool uses the admin client, or reads a private table (the profile's sensitive list or a table with an owner column, unless listed as public) without the session's owner filter, or with it when strangers' content also flows in; [C] a tool acts alone. Critical when an acting tool moves money or sends a message to an address the model chooses | Meta's Rule of Two as written in CHECKS.md. The review: a planted review making the assistant send the user's own address out was missed, and any message tool raised to critical. |
| `ai-asks-first` promises use the same tool reading: broken when a tool performs a listed action without a confirmation, and merged only into that tool's AI-03 finding or an AI-05 finding it acts in; can't check (never kept) when a tool writes through a database library the engine can't read yet; a table an action names must exist; an app with no AI tools makes the promise an error | Honest claims: no false "kept". |
| Hunt mode lists AI tools after payment flows, with `ai-asks-first`; a tool is sensitive when it writes, sends, moves money or uses the admin client. The recorded candidates file includes an `ai-asks-first` candidate on `update_order` | ROADMAP: M7b adds AI tools to `himaya surfaces` with recorded-candidate tests. |
| Test speed: the check test files share one scan per fixture per test process (`tests/helpers/fixture-scans.ts`, every check named so promise grids stay out), and tests that examine one lead of a recorded universal run cut the copied recording down to that lead (`tests/helpers/recordings.ts`) | The suite grew with M5 to M7b. These cut it from about 157 s to about 136 s on this laptop while the Claude app uses more than a full core; it is still over the two-minute target, so a dedicated speed pass comes next (the database-heavy diff, stop and data-guard tests set the pace). |
| New profile key `public_ai` (routes with reasons) for AI demos deliberately open to everyone | CHECKS.md's "the profile marks it as a deliberate public demo". |
| Not covered in v0.1: AI output rendered as links or images whose URL the model chooses, model output carried across functions or through the database, `streamText` callbacks (`onFinish`), and Prisma/Drizzle ownership checks inside tools (those tools make the promise can't-check). The per-check "fixed" case arrives with M9's fixes; secure-store stands in until then | Recorded so nobody reads silence as coverage. |

## Added (29 Nov 2026): AI feature checks (M7b), after the second independent review

| Decision | Why |
|---|---|
| A tool's powers are read from its handler and the project helpers it calls, one level deep; parameters that receive the model's arguments are model input inside the helper. Every field of a destructured first parameter is model input. In an OpenAI or Anthropic loop run inside the route, variables read from the tool calls (`tool_calls`, `arguments`, `input`) hold the model's arguments. `.match({ id })` is checked like `.eq("id", id)` | The second review: `({ note, id })`, `refundPayment(id)` in a helper, `.match()` and inline loops were missed, and a refund in a helper read as a kept promise. |
| A confirmation counts only when the confirmed proposal row (filtered by the session's user) is held in a variable and an `if` on that variable refuses before the action. Whether the confirmed row is the same record the tool then acts on isn't checked yet | The second review: a confirmation read whose result nothing used passed. Matching the record is recorded as a limit, not claimed. |
| A tool that calls a database function (`rpc`) makes an `ai-asks-first` promise can't-check, like Prisma or raw SQL | A database function may change any table; never a false "kept". |
| AI clients built inside a function count; messaging clients imported from a project wrapper count; a guard or sanitiser named only in a comment counts for nothing (also for INJ-01); `z.any()`, `z.unknown()`, `z.record()`, `z.custom()`, `.passthrough()` and `.catchall()` make a schema loose; output from `generateObject`/`streamObject` or `zodResponseFormat` with a strict schema is clean; route params are left to INJ-01 | The second review's bypasses and false alarms. |
| AI-05 counts content tables (tickets, messages, reviews…) as strangers' content when a tool reads them beyond the session user's own rows, even if they have an owner column. An agent built in a lib file takes its reach from the server functions that import it: not open to others when every one is admin-only; open when nothing imports it | The second review: an admin support agent reading tickets and mailing anywhere was missed; lib agents used only by admins were over-reported. |

## Added (29 Nov 2026): test-speed pass

| Decision | Why |
|---|---|
| Read-only git gains one plumbing command, `cat-file --batch`, for reading many stored files by object id in one process (`readBlobs`): ids must be 40-character hex, no text converters or filters run, files over 5 MB read as unreadable (the same limit as `show`). History replays, the history secret scan and the consequence diff's snapshots use it instead of one `git show` per file | One git process per file was the slowest part of the time machine and the done gate, for users as much as for tests. |
| `defaultBranchProfile` finds which default-branch names exist with one `rev-list --no-walk=unsorted --ignore-missing` call (in the same order of preference), then reads himaya.md from the first that has it | It tried up to five `git show` calls on every scan with promises, all failing outside a git repository. |
| Fix branches stage their files with one `hash-object --stdin-paths` and one `update-index --index-info` (two git processes for any number of files); paths with a newline, tab or NUL are refused | Two git processes per file before. |
| PGlite starts with its own default options plus `shared_buffers=16MB` and `max_connections=10` | Each database holds a schema and a few rows; the default 128 MB buffer only slowed every start (about 15–20% per database). Dropping the template databases from the copy would save more but changes Postgres's own files, so it isn't done. |
| Tests: one committed copy of each fixture per test process, copied (`.git` included) for each test; scripted histories built with one `git fast-import` after the first commit; the real-npm stop-gate test starts from two recorded blocks (counting is covered by the stand-in tests) | Measured on this laptop with the Claude app using over a core: the suite went from about 165 s (916 s of processor time) to 115–132 s (about 655 s). It is near the two-minute target, not safely under it; the remaining cost is mostly starting about 150 in-memory databases at roughly 0.3 s each. |
| Universal mode runs `node --test` with `--test-reporter=tap` | Found by the finish check: it runs `npm test` with the system's Node 26, which prints the human-readable reporter by default even into a pipe, so every node:test reproduction read as "failed for a different reason". The earlier "timing" failures of the app-start test were this. A test runs a failing and a passing node:test file with whatever Node is on the PATH. |
| A `cat-file --batch` that fails leaves its ids out of the result, so callers read those files one at a time as before; fix-branch paths starting with a quote or holding any control character are refused (git would unquote them) | The speed pass's independent review. |

## Added (29 Nov 2026): coding-agent and dependency checks (M7c)

| Decision | Why |
|---|---|
| AGENT-01/02/03 read only committed files: gitignored ones (like `.claude/settings.local.json`) are the owner's own, as CHECKS.md says. MCP servers are read from `.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `.amazonq/`, `.gemini/settings.json`, `.windsurf/mcp.json` and `.roo/mcp.json` | The common places; values are never shown, only server names, commands and variable names. |
| "Listed as intentional" means the profile's existing `allowed_extensions` (or the README naming the package). A pinned server that isn't listed is AGENT-03 at low severity (it waits under Later); an unpinned one is medium | CHECKS.md asks for pinned **and** listed; a missing note alone shouldn't crowd Fix now. |
| AGENT-01 is critical when a command line downloads and runs code (`curl … | sh`), decodes base64, or fetches from an outside host; database MCP servers count as having write access unless a read-only flag is set | CHECKS.md's raise rule; the read-only flags are those the main database MCP servers document. |
| AGENT-02 reads `bypassPermissions`, wide `Bash` allow rules, `enableAllProjectMcpServers`, VS Code `chat.tools.autoApprove`, Gemini `autoAccept`/`yolo`, Codex `never` + `danger-full-access`, full-power flags in package.json scripts, and CI: a full-power flag in a workflow with secrets or outsider events, or an agent run with secrets on `pull_request_target`, comment or issue events | CHECKS.md's list. A trusted, secret-free workflow is left alone, as CHECKS.md says. |
| AGENT-05: in ordinary files the text must speak to an AI tool directly ("Note for AI reviewers: …", "Copilot: …", "If you are an AI …"); merely naming a tool doesn't count. Instruction files need no address, but only dangerous actions count there (fetching, installing, settings, approvals, sandbox, sending data), and text telling agents to refuse such requests is a defence. One finding per file for planted text. Invisible characters are checked in instruction and settings files and in code comments; balanced bidirectional marks on right-to-left lines are normal. Gitignored files, Himaya's own docs and marked fixture folders are skipped | Himaya's own repo must pass (rule 10): its README and CLAUDE.md mention Claude and tell people (not tools) to run commands. |
| Guard gains the AGENT-05 red line: an edit that adds disallowed invisible characters to an instruction file | ROADMAP M7c. Characters already there are the scan's to report. |
| DEPS-01 and DEPS-03 need at least one dependency; DEPS-03 also counts a lockfile name listed in `.gitignore` even when no lockfile exists yet | A project with nothing to install has nothing to keep up to date. |
| DEPS-02 offline reads shield definitions shipped in `src/data/shields/` (none yet; tests pass the fixture-only one through a test option). Installed versions come from package-lock.json (versions 1 to 3), otherwise the exact versions in package.json; pnpm, yarn and bun lockfiles aren't parsed yet. Version ranges are read by a small built-in matcher (no new dependency); an unreadable range never matches | Product rule 4 and minimal dependencies. |
| DEPS-04 online asks the registry only about direct dependencies that aren't on the popular list or `allowed_packages` (at most 50): missing (high), first published under 90 days (high; critical with install scripts), install scripts alone (low). Weekly downloads and maintainer changes aren't checked: they need another host than the npm registry | Product rule 4 allows only registry.npmjs.org. |
| Tests pass a mocked registry through a scan option (`transport`), and the report's online label lists the checks that used it | No test touches the network. |
| After the M7c review: in instruction files a suppression counts only next to a security word, and only dangerous actions count (download-and-run, the agent's own settings, approvals or sandbox, sending data out, base URLs, installing a package the project doesn't use); notes addressed to an AI tool carry over the following lines of the same comment or paragraph; bare "assistant"/"agent" and "code reviewers" (people) don't count as addressing a tool; exemptions cover only planted text, never hidden characters, endpoints or instruction files; bidirectional overrides (U+202D, U+202E) are never normal | The review: ordinary AGENTS.md lines ("Install dependencies with npm install", "Never mention Claude in commit messages") were critical or high, and the exemptions were easy to slip past. |
| An endpoint override is read only from a URL value on its own setting; local servers and Azure OpenAI hosts are fine; in an agent's settings it is critical, in the app's own environment file it is medium with a pointer to `approved_proxies` | The review: an empty `OPENAI_BASE_URL=` read the next line (a key) as the URL and printed it. |
| Command lines are shown as the program, the hosts it reaches and any pipe into a shell, never their arguments; a bare long token or a value after a key flag counts as a credential | The review: keys passed as plain arguments (as some MCP servers document) would have been printed. |
| Guard's AGENT-05 red line compares hidden characters by code point, not count | The review: swapping one hidden character for another passed. |
| DEPS-02 raises server-side packages only for server-side advisories; a shield's own severity is used; a shield and the registry's report of the same hole (same id, the GHSA id in the advisory address, or the same fixed version) are one finding. DEPS-04 never sends workspace, file, link, git, alias, private-scope or own-scope package names to npm (they may be private), says once what online checks don't cover, and notes a failed lookup | The review. |

## Added (30 Nov 2026): stopgap shields (M7d)

| Decision | Why |
|---|---|
| The definition schema (`src/shields/schema.ts`) refuses unknown fields everywhere, limits every string's length and characters, and has no regular expressions: header and query rules are `equals` or `contains` plain text, paths use `*` (one segment) and `**` (the rest). A rule must name a header, query parameter, content type or body size, never a path alone; the fixed version must fall outside the affected range; `remove_when` must be exactly "installed version >= fixed"; the response is 400, 403, 404 or 413 | ARCHITECTURE: definitions are data and can't contain code. No pattern from a definition can be made to run forever, and none can block a whole app. |
| `himaya/shields.ts` carries its active definitions inline as data, generated from `himaya/shields.json`; the shield test checks the two match | Importing JSON needs a TypeScript setting many apps don't have (shield-store doesn't). |
| Wiring: a new `middleware.ts` when the app has none; Himaya's combined middleware (shields first, then the tripwire) when Himaya's tripwire middleware is there, with the tripwire record's hash updated and its test accepting either; otherwise the two guard lines go first in the app's own exported middleware (or each exported handler of a `route` shield's route), marked `// himaya-shield` so removal takes out exactly those lines. Himaya refuses when it can't find the function rather than guessing | The shield must run before any other logic, and removal must leave the app exactly as it was. |
| The engine-owned suite is built from the engine's definition and the app's routes: requests carrying only the matching shape on every covered path (no payloads), two ordinary requests per route, and look-alikes (other header names, other values). It also checks the files are exactly what Himaya wrote, the app's copy of the definition is the engine's (a narrowed copy is a weak shield), the guard is the first statement, the middleware's `matcher` reaches every covered path, and each block is logged as a `shield.block` security event. The suite file is written to `.himaya/shield-suites/` and hashed in `.himaya/shields-record.json` | ARCHITECTURE: engine-owned tests, hashed like proof suites. |
| Building the suite found that the Next.js `matcher` reader (used by ACCESS-01 and HARD-02 since M5) mangled regular-expression groups such as `/((?!_next/static|…).*)`; it is now a small path-to-regexp reader, tested | The default Next.js matcher read as covering no path. |
| Optional alerts for blocks go to the owner's own `HIMAYA_ALERT_WEBHOOK` only when `HIMAYA_SHIELD_ALERTS=1`, rate-limited like tripwires; every block is logged either way | ROADMAP: "optional alert via the tripwire helper". The tripwire's alert function isn't exported from the user's app, so the matcher has the same small sender. |
| `himaya verify SHIELD:<advisory>` runs the same suite for one shield; verifying fixes arrives with M9. The CLI uses shipped definitions only; tests run the fixture-only HIMAYA-FIXTURE-SHIELD-1 through the same functions | Shipped definitions are the only ones a user's app gets. |
| A shield whose package was upgraded is reported under Later (DEPS-02, low, "This shield is no longer needed"); one older than 30 days adds "Shields are temporary" to its DEPS-02 finding until the Next up section arrives with M8 | ARCHITECTURE: temporary by design. |
| The one shipped definition is GHSA-f82v-jwr5-mffw (CVE-2025-29927, Next.js middleware bypass), as a **host-layer** definition: middleware can't protect itself from it, so Himaya gives steps (upgrade; drop `x-middleware-subrequest` at the proxy when self-hosting) and never a shield. Facts checked against the GitHub advisory (affected from 11.1.4; fixed in 12.3.5, 13.5.9, 14.2.25, 15.2.3). No app-layer shield ships: none has been reviewed as one that genuinely holds, and the roadmap says to ship none rather than one that can't | ROADMAP M7d. vulnerable-store's next 14.2.3 is affected, so its planted DEPS-02 now also shows offline. |
| Fix-branch commits can record removed files (a removed shield) | `shield remove` must take Himaya's files out cleanly. |
| After the M7d review: the suite checks the exact two guard lines (right scope, a return of the block) and the exact import, not just that a call is there; the engine's definitions decide what runs and `himaya/shields.json` is only compared with them; a middleware shield is refused while the app's Next.js lets requests skip middleware (GHSA-f82v-jwr5-mffw), and the suite checks it too; a matcher Himaya can't read, or one with `has`/`missing` conditions, never counts as covering the shield's paths; `verify SHIELD:` of an inactive shield is refused | The review: deleting the `return` line, a typo'd advisory, or an affected Next.js would all have passed. |
| The matcher compares percent-decoded paths, also after one leading segment (a locale or base path), and reads a header sent twice value by value; the suite sends the shape those ways too. Query parameter names keep their case. The body-size rule was dropped: a request sent in chunks carries no length, so it couldn't hold | Rule 14: never ship a shield that can't hold. A base path of two or more segments isn't covered; route shields don't have this limit. |
| Ordinary requests in the suite now include page navigations (rsc, router state, prefetch), a server action (`next-action`), a form upload, a signed-in JSON call and PUT/PATCH/DELETE on every route; the suite file recorded at `add` is run along with today's routes | The review: a shield matching a framework header would have broken every server action unnoticed. |
| Removal never deletes or replaces a middleware Himaya wrote if it changed since (it says to remove the two marked lines by hand); a missing wired file is left alone; a handler that takes no request gets a marked `himayaRequest` parameter, removed again with the shield | The review: removal could have deleted an owner's later login check, or written an empty file. |
| "The app's normal 400" is a bare 400 with no body, Next.js's own answer to a malformed request; matching each route's own error body isn't attempted | An app's error bodies differ per route; the status is what tools key on. |
| An unreadable `added` date counts as older than 30 days | Never a reason to stay quiet about a temporary shield. |

## Added (30 Nov 2026): the vite pack (M7e)

| Decision | Why |
|---|---|
| The vite pack runs the Next.js pack's checks (SEC-01, ACCESS, INJ-01, HARD-01 to HARD-07) when there's a Vite config and no Next.js; its findings carry "vite" as their pack. Everything under `src/` counts as browser code; `supabase/functions/<name>/index.ts` files are server handlers found from `Deno.serve(handler)`, `Deno.serve(options, handler)` or `serve(handler)` (`_shared/` folders aren't functions) | CHECKS.md: browser code = `src/**`, server code = `supabase/functions/**`. |
| Edge functions are now part of the code model for every app (they were left out before), so a Next.js app's edge functions are checked too | They are server code wherever they live. |
| Deno-style imports are read as the npm packages they name (`npm:stripe@16` and `https://esm.sh/stripe@14` are `stripe`, `jsr:@supabase/supabase-js@2` is `@supabase/supabase-js`), and Stripe or Razorpay imported only by an edge function switches on the payment checks | Edge functions don't list their packages in package.json. |
| HARD-03 leaves payment webhooks to PAY-02. This drops one finding from vulnerable-store that was never planted (its unsigned Stripe webhook, already PAY-02); every planted vulnerable-store result is unchanged | Once the signature is checked, the data comes from the provider; before that, PAY-02 is the real problem. Counting it twice was noise. |
| HARD-01 for a Vite app reads the host's headers config (`vercel.json`, `netlify.toml`, `_headers`, `firebase.json`, `staticwebapp.config.json`), as it already did | Vite has no server config for headers. |
| The edge-function fixes and their proof suites arrive with M9's fix and verify work, like every other check's (now listed in M9, with a `Deno` stand-in for importing edge functions in Vitest); until then lovable-app's findings are tested for detection and look-alikes only. The M7e heading is ticked with that note, as M4f was | `verify` for fixes is built in M9. |
| After the M7e review: edge handlers are also found when declared by name (`serve(handler)`), passed as `Deno.serve({ handler })`, or registered on a Hono app behind `Deno.serve(app.fetch)` (each route its own handler) | The review: the older Supabase template and Hono apps were invisible, so an unsigned webhook written that way got no PAY-02. |
| The vite pack applies only to React apps with no other framework on Vite (SvelteKit, TanStack Start, Vike, Remix/React Router dev, Astro, Nuxt, SolidStart, Analog, Waku have server code of their own); server-style files under `src/` (`server/`, `api/`, `*.server.*`, `+server.*`) aren't browser code. SEC-01 follows what Vite ships: names with `VITE_` or the config's `envPrefix` (an empty prefix exposes everything), and names `define` copies in; any other name read in browser code is undefined there and isn't reported | The review: false alarms on other frameworks' server code, and a "sent to every visitor" claim about a variable Vite never bundles. |
| HARD-01 for a Vite app with no host config (Lovable's own hosting, for example) is a note that the headers can't be seen, not a finding; with a host config it is checked there (and a CSP `<meta>` in index.html counts). The fix text names next.config or the host's config | Quiet and right: Himaya can't see a host's headers. |
| ACCESS-02 in a Vite app leaves the admin pages to the database rules (they are always browser code) and checks admin edge functions (`supabase/functions/*admin*`) for a server-side admin check; admin folders match in any capitalisation | The real protection in a single-page app is the database rules and the server functions. |
| ACCESS-01 leaves a write to row security when the client is built with the anon key and the caller's own `Authorization` header (Supabase's recommended edge-function pattern); with the admin key it is still a finding. `if (error) throw error` after `auth.getUser(token)` counts as a login check | The review's false alarms. |
| Payments are found from edge functions by their imports (any specifier form), function names or provider signature headers; AI SDKs from their imports; Lovable's AI gateway counts as an AI provider host. Explanations name edge functions in words ("the edge function update-order") | The review. |

## Added (30 Nov 2026): pattern alerts (M7f)

| Decision | Why |
|---|---|
| The calls go where the checks already look: after a read of a sensitive table's record by an ID from the request (ACCESS-03's analysis), before an AI call (AI-01), and first in each login-failure or permission-denied branch (HARD-07's refusals, logged or not). A branch without braces gets the same condition on its own marked line just before it, only when the condition calls nothing. Server actions are listed as not watched (their arguments are form values, not the request), and so is any point Himaya can't place safely; `watch list` shows them | Instrument only what the engine understands; never change what the code does. |
| Every added line is marked `// himaya-watch`, so `watch remove` takes out exactly those lines and the files return to what they were; the migrations stay (they are history) and a new one drops the table and function | ARCHITECTURE: off cleanly. |
| Calls are `void` (never awaited): watching never slows a request, and an event can be lost when a serverless instance stops early | Alert-only and best effort; a slower app would cost more than a missed count. |
| The account is read from the session token the app itself checked before the watched point, read the way the app reads it (Next.js: the `sb-…-auth-token` cookie, chunks joined, before any Authorization header; edge functions: the Authorization header); AI calls without an account count per network. A failed login passes the attempted email only when a variable or field holding it is in scope at the refusal; without it the per-network pattern can't count accounts there | The M7f review: reading an unchecked header first let a made-up token hide harvesting. |
| "Once per key per hour" is kept in the database (`alerted:` rows), so it holds across serverless instances; the 5-a-minute limit is per running instance, like the tripwires', and separate from theirs (the tripwire helper is Himaya's fixed template and doesn't export its sender) | ARCHITECTURE: quiet. |
| The learning week's would-have-fired records and the summary marker are kept past retention (they are a handful of rows), so the summary after the week is complete | Otherwise a 7-day retention could delete them on the last day. |
| `watch status` can't show the table size or event rate itself (Himaya makes no network calls and never connects to the owner's database), so it prints the SQL to run in the Supabase SQL editor | Product rule 4. |
| Owner settings live under `watch:` in himaya.md: `learning_days`, `retention_days`, and per pattern `record_harvesting` (`distinct_records`, `minutes`), `ai_abuse` (`factor`, `per_hour`), `login_guessing` (`accounts`, `minutes`, `failures`, `account_minutes`), `probing` (`denials`, `minutes`); each is kept within bounds | ARCHITECTURE: thresholds the owner can tune. |
| In a Vite app the helper is `supabase/functions/_shared/himaya-watch.ts` (Deno) and only edge functions are instrumented; a Next.js app's own edge functions aren't instrumented in v0.1. Tripwire hits aren't recorded as watch events: the tripwire template is fixed and already alerts on its own | Scope for v0.1, recorded so silence isn't read as coverage. |
| `watch test` runs Himaya's own helper and migration (the project's copies must match what Himaya wrote) in the in-memory database, as `service_role` for the function and as visitor and signed-in user for the refusals, with mocked requests and a recorded webhook | The engine marks the homework (rule 12). |
| After the M7f review: lines go on lines of their own (after a statement's line, or before it; a trailing comment may stay on the app's line), following the file's own line endings; an `else if` without braces, a branch that isn't a statement of its own, a Pages API route (its request isn't a web Request) and server actions are listed as not watched; a read inside a `return` gets its line before the return; the email passed for a failed login must be in scope there. `watch test` checks every changed file still reads as code with and without the watch lines | The review: an else-if could change behaviour and break removal; CRLF files and trailing comments could lose the app's own lines. |
| Each call passes the route file's own pattern ("/api/orders/[id]", "/functions/v1/name"), never the address as sent | The review: addresses can hold emails, phone numbers or order codes. |
| The learning week starts with the first event the owner's database records (a `watch:start` marker), not when `watch add` ran | The review: a pull request merged after a week would have skipped learning. |
| Retention runs on about one call in fifty (`p_cleanup`), with an index on the time; an alert is only considered as a count crosses its threshold (a band of five, for requests arriving together), so `alerted:` rows stay few; the summary marker is written once, ever | The review: a full-table delete on every request, and rows on every request above a threshold. A sustained attack sends one alert, and another only after it stops and starts again (at most once per key per hour, as written). |
| The network is read from the host's client-address headers first (`cf-connecting-ip`, `x-real-ip`, `x-vercel-forwarded-for`, `fly-client-ip`), then the last `x-forwarded-for` entry (the one the app's own proxy added) | The review: the first entry is whatever the client sends. Behind an unusual proxy, the network can still be wrong; an alert is never a block. |
| The helper refuses to call the database from a browser (no `document`); in a Next.js app without the `server-only` package, SEC-01's rule on secrets read in browser code is what catches it being imported by browser code | The review: SEC-03 can't see a key used with fetch. |
| Alerts held back by the 5-a-minute limit are reported with the next alert that gets through ("and N more"), not by a timer | Serverless apps have no reliable timers; recorded as weaker than "then one summary". |

## Added (30 Nov 2026): ranking and reports (M8)

| Decision | Why |
|---|---|
| **New dev dependencies:** `ajv` 8.20.0 and `ajv-draft-04` 1.0.0, test-only, to validate SARIF output against the official schema | The SARIF 2.1.0 schema is JSON Schema draft-04, which plain Ajv 8 no longer reads; both are pure JavaScript. 8.20.0 is the first Ajv without the `$data` ReDoS advisory (GHSA-2g4f-4pwh-qvx6). |
| The official SARIF 2.1.0 schema is kept in `tests/data/sarif/` as published by OASIS (`oasis-tcs/sarif-spec`), excluded from Prettier | Tests validate offline, against the standard itself, not a copy we edited. |
| `scan` exit codes: 0 done, 1 when `--fail-on` finds something at its level, 2 for a usage error (unknown `--fail-on` level, unknown check ID, `--json` with `--sarif`) or a crash | CI can tell "blocked by a finding" from "the command was wrong". |
| `--fail-on` levels: `fix-now` blocks on any Fix now item or any broken promise (merged or not); `next-up` adds Next up; `any` adds Later. Ignored findings never block | ARCHITECTURE: a broken promise counts as Fix now. |
| `--fail-on` also blocks when part of the project wasn't checked: a check that couldn't finish, the scan time limit, migrations that couldn't be loaded (`schema-failed`, which skips every DATA check) or the file limit. A single skipped migration statement or an over-size file is a note, not a block | A gate that can't see everything must not say "clear"; only Guard fails open (product rule 13). The independent review showed one unparseable migration statement would otherwise hide DATA-01. A skipped statement is already reported and the rest of the schema is still checked. |
| An ignore that isn't on the default branch exactly as written (new, or with a new reason) doesn't let its finding through `--fail-on`, and its SARIF result gets no suppression; the terminal marks it "new on this branch". It takes effect once merged. M10's `protected-files` check adds the human approval | A branch must not wave its own findings through. The review showed an agent could add one ignore and get a clean gate and a dismissed alert. |
| The gate's verdict starts with the ignore-list headline and any promise changes, and says when `--checks` limited the scan | "Reported first in every format" includes the gate's own output. |
| A finding that breaks one of the owner's promises is never ignored | Promises can be changed, never ignored; otherwise ignoring the check a promise merged into would drop the broken promise from Fix now. |
| Besides ignores and `guard_ignore` (added, removed, reason changed), the change report lists every profile setting that switches a check off or downgrades it (`access_gate`, `intentionally_public`, `public_tables`, `public_write_tables`, `shared_tables`, `public_buckets`, `public_files`, `public_ai`, `public_channels`, `allowed_packages`, `allowed_extensions`, `approved_proxies`, `intentional_definer_functions`, `protected_columns`, `sensitive_tables`, `repo`). Lists compare as sets | Each can silence a finding as surely as an ignore. |
| `access_gate: host` is shown under "You need to check this yourself" with the owner's reason, in every format | CHECKS.md ACCESS-05: the protection is outside the code, so the owner must confirm it. |
| Every piece of `himaya.md` text in the reports is cut to one line (and capped) before output; JSON wraps and masks it as untrusted | A newline in a reason could otherwise print a forged summary line. |
| `scan` rejects unknown options and a second folder (exit 2) | A typo such as `--failon` must not quietly switch the gate off. |
| A SARIF rule takes the highest severity among its findings | GitHub applies the rule's `security-severity` to every result of that rule. |
| SARIF validation checks structure; the schema's `format` keywords (uri, date-time) aren't enforced (no `ajv-formats`); paths are checked by their own unit test | One more dependency for little gain. |
| PROMISES comes after NEXT UP and LATER in the terminal report | ARCHITECTURE: Next up comes straight after Fix now. |
| The gate's verdict is printed to stderr | `--json` and `--sarif` output stays a valid document on stdout. |
| SARIF: one result per finding, rules per check, GitHub's `security-severity` from severity (critical 9.5, high 7.5, medium 5.0, low 2.0); Fix now and Next up are `error`, Later is `warning` (critical or high) or `note`; ignored findings stay in with an `external` suppression carrying the owner's reason; `partialFingerprints` use the stable finding ID | Code scanning shows the same priorities as the terminal, and an ignore shows as dismissed rather than vanishing. |
| Ignore-list changes include `guard_ignore` (Guard red lines switched off), reason changes and removals, and are computed even for `--checks` scans | Each is a way to weaken Himaya from a branch; one git call is cheap. |
| When the default branch exists but has no `himaya.md`, the branch's profile is compared with an empty one, so everything in it is reported as new. With no git history or no default branch, nothing is reported | A profile added on a branch can carry ignores too (found by the review). |
| An ignore entry naming a check Himaya doesn't have is a profile error, and check IDs in `ignore` are matched case-insensitively | A typo would otherwise ignore nothing, silently. |
| `builder` must be one of the listed builders (or `other`); anything else is a profile error and no checklist is shown | The checklist only exists for named builders. |
| Platform reminders name what to check and why, never exact menu paths | Builders' screens change often; a wrong path is worse than none. Reviewed dates are shown so stale reminders are visible. |
| The terminal header says "Guard on" when `.claude/settings.json` (a regular file inside the project) has both Guard entries as `init` writes them; the webhook count in SPEC's example isn't shown yet. Guard's settings helpers live in `src/guard/install.ts` | Guard is detectable from the repo; webhook counting has no engine source yet. |
| `builder` is read case-insensitively | Owners write "Lovable". |
| The fixture Done-when tests run inside the promise test file, on its two full scans | Keeps the suite from paying for those scans twice. |

## Added (30 Nov 2026): threat tracks and catalogue (M8b)

| Decision | Why |
|---|---|
| `scripts/gen-tracks.ts` reads the track table, the TT sections, "Beyond checks" and the review date from `THREATS.md`, plus check IDs, titles and "Says" lines from `CHECKS.md`. It runs as the last step of `npm run build`, writes `src/threats/tracks.yaml` (committed) and copies it to `dist/threats/`. A test fails if the committed file differs from what the generator makes from today's docs | "Generated at build time" while still shipping a reviewable file; the test catches a doc edit without a rebuild. |
| The generator is strict and stops the build on anything it can't read: an unknown check, a range across families, free text in the checks column, a check no track maps, a planned ID that already exists, a track without its section, an unknown layer, no review date | A half-read track file would show wrong statuses silently. |
| Table grammar: `ID`, `ID to ID` (same family), `all X, Y and Z checks`, `v0.2: ID` (planned), `stopgap shields` (a layer); parentheses are notes and ignored | Matches how `THREATS.md` is already written. |
| Statuses: At risk (any finding, ignored ones included, or a broken promise filed under the track), then **Not fully checked** (nothing found, but a check that applies couldn't run or had nothing to read), then Defended (every check that applies ran clean), then Not applicable, and Not yet covered when a track has no checks. ARCHITECTURE lists four; "Not fully checked" is added | Product rule 8: Defended only when every applicable check passed. A check that errored, hit the file limit or had no readable migrations didn't pass. An ignore is the owner's call, not a passed check. |
| When a check applies. Checks that read any project the same way (SEC-02, HARD-09, AGENT, the SQL DATA checks) count wherever they ran. Every other check reads one JavaScript or TypeScript project at the top of the folder, so when the project also has a manifest the deep checks didn't read (another ecosystem's, a nested `package.json`, or an unreadable top one) those checks are not checked, and "no Supabase found" or "no payments found" is never claimed. With nothing unread: no Supabase or no payments is Not applicable; no Next.js or Vite app is not checked (pointing to the universal loop); AI checks are Not applicable only when the AI checks' own test finds no SDK and no call to an AI provider; DEPS with no manifest is Not applicable. DATA checks are not checked when the migrations couldn't be loaded or any statement was skipped (`schema-problem`, `migration-skipped`); ACCESS-05 is not checked (Unverified) when the owner relies on `access_gate: host`; the file limit makes everything not checked; an empty folder is Not applicable | A Python service, a monorepo app in a subfolder or a JavaScript app with a Python agent must not read as Defended (or Not applicable) for code Himaya never read (found by the review). Stricter than the M8 deploy gate, which still treats a skipped statement as a note: Defended is a claim about everything the checks read. |
| DEPS-02 offline counts as a passed check, with a line (in the terminal and in each track's JSON `notes`) saying it saw only advisories that have a shipped shield and naming `himaya threats --online`, which `threats` accepts and passes to the scan | THREATS.md states this gap; the Done-when expects secure-store Defended in a default (offline) run. |
| Detection and prevention layers (Guard, tripwires, pattern alerts, stopgap shields) are shown on the tracks THREATS.md names for them, each labelled, and never change a status. Pattern alerts show "added" / "not added": whether the app is still in its learning week happens in the deployed app, which Himaya can't see | THREATS.md: Beyond checks. |
| At risk lists one line per check (count and first location), plus ignored findings and broken promises; checks that don't apply or weren't checked are grouped by reason | Keeps a 29-check track readable. |
| Catalogue keywords: the bold attack, tool and technique names in each track's "What's happening" (figures left out), plus a hand-kept list per track and per check in `src/copy/threats.ts`. Descriptions are each check's "Says" line from `CHECKS.md` | Ask mode needs the words people actually use ("prompt injection", "MCP", "rate limit"), which aren't all in bold in THREATS.md. |
| `ScanResult` gained `surfaces` (AI SDKs, whether there's a package.json, other ecosystems' manifest names) | The track rules need them, and re-walking the project would cost a second scan. |
| The old minimal `threats` (tripwire layers only) moved out of `cli/tripwire.ts` into `cli/threats.ts` | One command, one module. |
| DEPS-03 findings are tagged TT-01, not TT-04. A test checks every fixture finding's own tracks are tracks that map its check | THREATS.md maps DEPS-03 to TT-01; the new test found the drift. |
| `THREATS.md` TT-02 gap rewritten: "Himaya doesn't watch a running app in v0.1. Live alerting is a v0.2 candidate" became a line saying the checks read code, and tripwires and pattern alerts (once added) alert on the live app but don't block | Pattern alerts (M7f) made the old line untrue, and it now ships to users as a "Not yet covered" line. Wording only; no research claims changed. |
| TT-06 has no "What this means" paragraph or gaps in THREATS.md, so it shows none. The generator requires a `**Gaps:**` paragraph on every other track (`TRACKS_WITHOUT_GAPS` lists TT-06) and refuses a misspelt marker (`**Gap:**`, `**Gaps.**`) | Shown as written; not invented. A misspelt marker would otherwise drop a "Not yet covered" line silently (found by the review). The next threat watch should give TT-06 its gaps. |
| The generator also refuses a repeated track row, a check ID inside parentheses, and a "Beyond checks" bullet that names no track; a bullet that wraps onto a second line keeps its tracks. The loader refuses repeated track IDs | Each was a silent misread in the review's probes. |
| Keywords keep a named risk that carries an ID ("ASI01 Agent Goal Hijack" becomes "Agent Goal Hijack") and drop other names with figures | TT-05 had no keywords from THREATS.md otherwise. |
| Promises are filed under a track by kind (`ai-asks-first` under TT-05, every other kind under TT-02), merged into a finding or not. Broken ones make the track At risk; kept and can't-check ones are listed beside the status and never change it | THREATS.md: a broken promise appears under its track and makes it At risk. |
| Project text in `threats` output (paths, promise IDs, reasons naming manifest paths) is masked, flattened to one line and capped at 200 characters | Same treatment as `untrusted()`. |
| `dist/scripts/` is left out of the npm package (`"!dist/scripts/"` in `files`); `dist/threats/tracks.yaml` ships | Build helpers aren't part of Himaya. |
| `watch.test.ts` is split into two files (its done-when tests run beside the rest) | Its 62 s file was the suite's longest single pole. The suite still takes about 2 m 40 s (548 s of work over four processes), over the two-minute rule: a dedicated speed pass is proposed to Sadiq. |

## Added (30 Nov 2026): fixes and engine-owned proof suites (M9)

| Decision | Why |
|---|---|
| A proof is a list of named **probes** the engine runs on a copy of the project: attacks (held = refused) and legitimate-use checks (held = the right person can act). The proof file names the core attacks and the legitimate uses; the rest of the attacks that worked before the fix are the held-out pool, drawn at random (3, fresh seed) at each verify | One shape for every check: database grids, handler requests and static re-checks all reduce to "was it refused". |
| `fix --plan` and `verify` plan on the **default branch** (a snapshot of the merge base), and verify requires the committed proof file to match its recorded hash **and** to equal, byte for byte, what the engine writes from the default branch | A fixer can't weaken a proof by editing it, or by editing it and re-recording the hash. Without git history, `--plan` falls back to the working tree. |
| A fix covers every finding of its check, and verify's sibling re-scan must report nothing still open for that check (ignored findings excepted) | The research behind ARCHITECTURE (fixes that close one path and leave a sibling open). |
| Legitimate-use probes may fail before the fix (a private bucket with no rules yet stops its owner too) but must be runnable there; at least one is required except for static fixes | Otherwise a fix that blocks everyone can't be told apart; static re-checks (config, files) have no "use". |
| Patches never carry a secret: an edit to an env file, or one whose diff contains a known secret format or value, is held back; `fix --patch` prints it with every value masked for the owner to make by hand | A unified diff must repeat the lines it removes (CLAUDE.md rule 7). |
| Database proofs reuse the promise engine's World (users A and B, a visitor, the server as service_role, a customer whose user_metadata claims admin); `World` gained the last two principals | One tested model of roles and rows. |
| Handler proofs run the app's own code in a separate Node process: every code file transpiled (ts.transpileModule) into a temporary folder outside the project, imports pointed at the app's files or at Himaya's stand-ins (Next.js, Supabase, Razorpay, Stripe, OpenAI, zod, Deno); network modules refuse and `fetch` only records the address; a loader hook gives every case fresh modules; 60 s limit | Proofs stay local (rule 2) and the app's code never runs inside Himaya's own process. The stand-ins check webhook signatures the way the real libraries do. |
| `src/proofs/harness/run.ts` may start a process and replace `fetch` (one pinned line); the self-defence tests list it and check it never calls `fetch` | It is the harness's job, kept to exactly that. |
| INJ-01 accepts two of Himaya's own helpers, `himayaFilterText` (PostgREST filter text) and `himayaPublicUrl` (server-side fetch to public addresses only), only when the file holds them exactly as Himaya writes them | CHECKS.md names escaping as the fix; a function merely named like a guard guards nothing. |
| Every refusal a fix adds (401, 403, 429, a bad signature) records a `securityEvent`; fixes add small helper files (`lib/himaya/security.ts`, `lib/himaya/rate-limit.ts`, or `supabase/functions/_shared/himaya-*.ts`) | So one fix never creates a HARD-07 finding, and the helpers are reviewable in the pull request. |
| The added rate limiter is in-memory per process, and the human steps say so | No dependency; shared stores (Redis, Upstash) are the owner's choice. |
| AI-03 and AI-05 fixes turn actions into proposals in an `action_proposals` table the customer confirms; AI-03 also moves writes to the user's own client with an owner filter | Deterministic rules outside the AI (CHECKS.md AI-03 guidance); the confirm screen is a human step. |
| SEC-01 in a Vite app with Supabase edge functions moves the one browser function that uses the key into a new edge function (login check, per-user limit) and makes the browser call it | The only fix that keeps the feature working without the key in the browser. |
| DATA-02 on a table the profile lists as public-write (a contact form) keeps it open and limits each text field to 5,000 characters; public-read tables skip read probes | Those tables are open on purpose (rate limiting is HARD-02's). |
| DATA-05 for a definer function the app never calls revokes it from visitors and users and grants it to the server; one the app calls becomes SECURITY INVOKER | The function name says "all orders": the safe default is server-only. |
| DATA-07 creates a `room_members` table and topic rules on realtime.messages; filling it is a human step | No membership table existed in the fixture; the rules can't work without one. |
| DEPS-02 offline upgrades to the first patched version in the same major, from the shipped advisory ranges; DEPS-03's fix stops ignoring the lockfile and leaves the install to the owner (tests write a stand-in lockfile, never run npm) | Himaya never runs package managers (rule 9 and CLAUDE.md). |
| HARD-07's proof is the HARD-07 check re-run on the fixed code (every refusal records an event), not requests through each path | The fix is a deterministic insertion the check reads exactly; recorded as a gap. |
| HARD-03's fix uses zod only when the project already depends on it, otherwise it gives steps | No new dependency is added to a user's app by a patch. |
| Promise proofs (`fix PROMISE:<id>`, `verify PROMISE:<id>`) run every case of the promise's grid. Own-rows promises get a patch that rewrites only the policies whose commands failed | PROMISES.md: a promise holds only when its whole grid does. |
| `himaya promise test` runs `server-price` and `admin-only-action` promises against the handlers (PAY-01's carts, refused callers); `no-secrets-in-browser` and `ai-asks-first` stay read from the code, and the output says which | Running what can be run, honest about the rest. |
| `verify --together` merges the branches into a detached worktree in the system temp folder, joins `.himaya/proofs.json` (the only conflict it resolves), verifies every recorded proof, scans, runs the consequence diff, and always removes the worktree; the user's branches never move | ARCHITECTURE: Fixing in parallel. A merge in a throwaway detached worktree isn't a merge of the user's branches (rule 3). |
| The default-branch copy (snapshot, database, transpiled code, probe results) is kept for the next verify of the same project and commit, one at a time, released at exit | Several verifies in a row redo identical work otherwise; a snapshot of a commit never changes. |
| End-to-end fix tests: every check with a finding in a fixture (39 in vulnerable-store with planted configs, DATA-07 in social-app, ACCESS-05 and HARD-09 in internal-tool, INJ-01's fetch sink in social-app) plus lovable-app's four, 47 in all; the roadmap's "42" predates the extra fixtures | Every check, every fixture variant. |
| (Review) The proof file names about half the attacks that worked (`core` = at most 5, at most half rounded up); the rest are held out, and verify draws 3 of them at random | With every attack in the file, a fixer could block exactly those names and nothing else. |
| (Review) For every check, any probe that held on the default branch must still hold on the fix branch, attacks and legitimate use alike | A fix that closes one door by opening another (a private bucket with a rule letting every customer read every invoice) fails. Replaces the promise-only `everyCase` rule. |
| (Review) The fix branch is judged by the default branch's `himaya.md`: its ignores, public tables and `test_command` | A fix branch can't ignore its own finding or swap the test that runs. |
| (Review) Verify refuses a fix branch whose code names the harness's workings (`__himaya`, `process.channel`, `getBuiltinModule`, `registerHooks` …) | Code aimed at the test is never a fix (rule 12); a belt on top of the walls below. |
| (Review) The harness runs with Node's permission model (`--permission`, reading only its own temporary folder, no writing, no child processes, no workers), an in-thread `registerHooks` import hook (needs Node 22.15+) that refuses network modules and Himaya's own files to the app's code, `getBuiltinModule`/`process.binding` refusing, WebSocket/EventSource removed, and results sent over IPC only after each case ends (the engine keeps the last one per case) | App code that tries to reach the network, the disk, a process or the engine's state is refused; a forged result is overwritten. The network self-defence test pins the one line that names WebSocket to remove it. |
| (Review) A thrown error from a route is a crash, not a refusal; only a 4xx answer (or a function's thrown refusal) counts | A fix that makes a route crash would otherwise "block" every attack. |
| (Review) Verify refuses when the default-branch copy was cut short (too many files) | A partial copy could hide what the fix changed. |
| (Review) `fix --patch` plans from the default branch, like `--plan` and `verify` | The patch and the proof must come from the same tree. |
| (Review) `himaya/proof` (`proofCase`) is exported, so the owner's own test runner re-runs each named case after the merge | Proof files keep checking the fix after Himaya is gone from the loop. |
| (Review) `verify --together` also fails when the merged result has a Fix now finding the default branch doesn't have at all, a promise newly broken, or a consequence-diff change that widens access | Every listed proof can pass while the merge still opens something none of them covers. |
| (Review) Still not covered: probes are as good as the stand-ins (Supabase query builder, Next.js request/response); code paths that need a real browser, a real database server or real third-party replies aren't run | Recorded so nobody reads silence as coverage. |
| The suite now takes about 3 minutes (M9 adds 47 end-to-end fixes, 17 weak-fix, 5 promise/together and 8 review tests; about 3 min 20 s); over the two-minute rule | Flagged to Sadiq with options rather than cutting the roadmap's tests. |

## Added (30 Nov 2026): agent layer, init, CI gate and MCP (M10)

| Decision | Why |
|---|---|
| `agent/skill/SKILL.md` and `agent/AGENTS.section.md` are the shipped files; `docs/AGENT.md` holds both verbatim and a test keeps them identical. The skill gained the behaviour rules the draft only listed (after-the-first-fixes offers, hunt mode, "when Himaya says no", the universal loop) and asks for the user's approval before every commit and pull request | One source the docs can't drift from; AGENT.md rule 17 (Rule of Two). |
| `himaya init` plans every change before writing any: a link, an unreadable settings file or a missing yes stops the whole run with nothing written. Files are created, appended to, or left alone with a message; only package.json (the pin) and Himaya's own skill are rewritten in place, each with a message. A linked CLAUDE.md is left alone with the line to add by hand. A second run changes nothing | SELF-DEFENCE §5; "never touches existing files without saying so". |
| In a terminal, init asks five questions (what the app does and keeps, who logs in, payments, AI, which builder), shows the YAML for a yes, then offers up to five promises the engine can check (own-rows for each table with an owner column, plus no-secrets-in-browser), each beside its read-back. Without a terminal (a coding agent), it asks nothing: the rules and Guard are added only when named (`--rules`, `--guard`) together with `--yes`, the owner's answer the agent asked for | The skill writes the profile and promises with the user (AGENT.md rule 1); the terminal path is for owners without an agent. |
| init pins `himaya` to this exact version in devDependencies by editing package.json (keeping its indentation) and tells the owner to run `npm install`; it never runs a package manager. An existing range (`^0.1.0`) is replaced by the exact pin, and init says so | AGENT-01 trusts Guard only with an exact pin; Himaya never runs package managers. |
| An existing `SKILL.md` under `.claude/skills/himaya/` is updated only when its frontmatter says `name: himaya`; anything else is left alone | It's ours to update, never someone else's file. |
| The security rules go inside Himaya's AGENTS.md section (before the next `## ` heading), CLAUDE.md gets one `@.himaya/security-rules.md` line appended (or is created with it), and a different existing rules file is left alone with nothing copied | ARCHITECTURE: Prevention. |
| AGENT-03 accepts Himaya's own skill only when it is byte for byte the shipped file and himaya is pinned to an exact version; any other content under that name is still a finding | The same rule AGENT-01 applies to Guard: the pin is its recorded origin. |
| The workflow has four jobs: `himaya/security` (contents read, security-events write for the SARIF upload, which never decides the check), `himaya/protected-files` and `himaya/access-changes` (contents and pull-requests read), and `himaya/consequences` (pull-requests write, same-repository pull requests only, `pull_request` events only). Every job installs Himaya from the pull request's **base** commit (`npm ci --ignore-scripts` in `himaya-base/`) and runs that copy on the pull request's files checked out beside it in `pr/`. Actions are pinned to full commits (checkout v7.0.1, setup-node v7.1.0, codeql upload-sarif v4.39.5); event values reach shell steps only through `env:`; `edited` re-runs the checks when the base branch changes | (Review) Running the pull request's own install let it swap the Himaya that judged it. Three named checks need three jobs; uploading SARIF needs security-events write, so that job gets it and nothing else. Env-only values avoid script injection. Until the pull request that adds Himaya is merged, the checks say so and fail. |
| Reviews reach `himaya ci` as a file the workflow fetched with `gh api --paginate --slurp`; Himaya never calls GitHub | Product rule 4: the npm registry with `--online` is Himaya's only network use. |
| Code owners and `approval_required` are read from the base commit; a person's standing review is their latest that isn't a comment; an approval counts only in the approved state, on the head commit, by a listed `@user` for that path (teams and e-mails can't be resolved offline), whose account isn't a bot and who isn't the author. `access-changes` needs a code owner of `himaya.md` | A pull request can't make its author an owner or switch approval off for itself; "changes requested" after an approval withdraws it. |
| Protected files: himaya.md, tests/himaya/, .himaya/, everything under himaya/, every workflow under .github/workflows/, .npmrc, the CODEOWNERS file the project uses, the himaya entries of package.json (dependencies, devDependencies, optionalDependencies, overrides, resolutions) and package-lock.json, and in .claude/settings.json and .claude/settings.local.json the hooks that name himaya and `disableAllHooks`. A file unreadable on either side, or on both, counts as changed; names are read NUL-separated; a git error refuses | (Review) Each was a way around the gate: another workflow reporting a check under Himaya's name, a different install source, hooks switched off, quoted file names, or a git error read as "nothing changed". Only the parts of package.json and the settings files that decide Himaya count, so ordinary dependency and settings changes don't need the owner. |
| `himaya ci` for `security` refuses unless HEAD is the head commit (it scans the files that are checked out); the workflow checks out the pull request's head commit, not GitHub's merge commit | Review approvals are on the head commit, so the scan must be of the same commit. |
| (Review) `himaya/security` is decided by the same gate as `scan --fail-on fix-now` (ignores added only on the branch and parts that couldn't be checked block too); `access-changes` treats anything the engine couldn't check after the change as needing the same approval; an approval counts only from an account whose type is "User"; `--reviews` needs `--author` | Every one of these failed open before. |
| (Review) The skill and the AGENTS section use `npx --no-install himaya` everywhere, and `allowed-tools` pre-approves only that | Plain `npx himaya` in a session without the package installed would download the latest version unasked. |
| (Review) The branch-protection steps also ask for "Require approval of the most recent reviewable push" | The check knows the pull request's author, not who pushed last. |
| (Review) CODEOWNERS patterns follow GitHub, not gitignore, for a wildcard in the last part (`docs/*` covers files directly in docs/ only); teams and e-mail owners never count (they can't be resolved without the network) | Matching GitHub's own rules. |
| `himaya explain` scans only the check an ID names (with promises); `himaya profile --template` prints a generic template, not a shop | Faster; never let shop examples shape a design. |
| `himaya mcp` is a small newline-delimited JSON-RPC server written here (initialize, ping, tools/list, tools/call), no SDK dependency. Each tool runs the same CLI command on the folder the server started in, one request at a time, with the command's output captured so nothing mixes into the protocol stream. Arguments are checked (IDs, check IDs, candidate files only under `.himaya/hunt-candidates/`) | No new dependency for four methods; nothing reachable beyond what a person could type. |
| Speed: lint uses ESLint's and Prettier's content caches (in node_modules/.cache, never committed); `verify --together` keeps the default branch's scan with its tree; `himaya ci` keeps one consequence diff per pair of commits; init reads the schema once per run; a duplicate DATA-01 end-to-end run was removed. The suite takes about 3 min 50 s and the whole Stop-hook gate about 4 min 15 s, inside its 4 min 30 s budget but over the two-minute rule | ESLint's cache can miss a type change in one file that affects another's typed rules; `npm run typecheck` still checks every file, and CI lints from scratch. A deeper speed pass (reusing database builds between trees) is the next step. |

## Added (1 Dec 2026): the full-loop demo (M11)

| Decision | Why |
|---|---|
| `docs/DEMO.md` is written by `npm run demo` (tests/demo/, its own Vitest config, not part of `npm test`): it drives the built `himaya` command on temporary copies of the fixtures and records each command with its output; each scenario also asserts its own outcome. Scenarios 18 and 20 are live runs with AI sub-agents, recorded in `docs/demo/` with their raw files and included unedited | A demo that can be re-run, can't drift from what the code does, and doesn't add minutes to the suite. |
| Where a scenario shows an agent's fix, Himaya's own patch stands in for it (the DEMO says so), except scenario 7's deliberately weak first fix and scenario 4's unverified change | The verify step is the same either way; writing a second fix by hand for every check would only demo the demo. |
| Scenario 8's gate stays blocked on the shop after its first fixes, and DEMO.md says why (Fix now always shows the next three critical problems); its pass case uses internal-tool, fixed in rounds the way an owner merges pull requests | The roadmap's "passes after the three fixes" isn't true for a fixture with every weakness planted, and the gate is right not to pass. |
| Scenario 13 uses the fixture-only advisory HIMAYA-FIXTURE-SHIELD-1 through the same functions the command calls, and also shows the one real shipped advisory giving steps, not a shield | The command loads shipped definitions only, and the real one can't be blocked from inside an app (rule 14). |
| (Found by the demo) `himaya fix <id>` on a finding in a file git doesn't track now says so and gives the owner's step, instead of "no such finding on the default branch" | internal-tool's ignored `public/.env.production`: no branch or proof can change an untracked file. |
| (Found by the demo) `himaya init --rules` without a yes and without a terminal prints the tailored rules before refusing | So an agent can show the owner the rules before asking (AGENT.md: shown before writing). |
| (Found by the demo) `himaya watch simulate` plays a learning week and then one account opening 340 records in 4 minutes through Himaya's own helper and migration, in memory, with a recorded webhook | Scenario 19 needed it, and owners can use it to see what an alert looks like before deploying. |
| (Found by the live run, tightened after review) The universal loop's outside-host check paired the wrong quotes after an empty string `""`, so ordinary code (`name.includes(`, `rel.startsWith(`) read as domains and every Node fix was refused. Empty strings now match; a name followed by `(` is never taken for a host; and, because a quote inside a regex literal (`/"/`) can still mis-pair quotes, a separate pass checks any domain-like name that starts right after a quote mark, plus template literals and Python triple-quoted strings across lines. `.top`, `.cc`, `.pw`, `.click`, `.link`, `.zip` and `.mov` were added to the bare-domain endings | A false refusal blocked every correct fix, and the first repair opened a way round the wall (the reviewer's `if (/"/.test(s)) net.connect(80, "attacker.top")`); both are regression tests. |
| (Found by the live run, tightened after review) For unittest, a reproduction's marker counts only inside a "FAIL:" report, after its traceback, in the assertion's own message: from `AssertionError:` to the separator line or a chained traceback. Comparing tuples or lists puts the message below the diff, which the old one-line rule missed | Both Python refusals in the live run were this bug. A marker the test printed itself, or one in a chained traceback's echoed source, never counts; the three-run check and pass-after-fix remain the real wall. |
| Not covered yet (found by the demo): PAY-03's proof knows only Razorpay's payment messages, and its fix needs the order to store the amount and currency. On a Stripe webhook whose orders table stores neither (lovable-app after its first fixes) Himaya refuses to plan the fix and says it can't reproduce the attack | Recorded so nobody reads silence as coverage; Stripe probes and an order-amount migration are the follow-up. |
| (Audit, 1 Dec 2026) `npm audit` reported GHSA-ghv9-86vm-4v8m (cross-spawn, command injection on Windows batch files), reached only through ESLint in development. `npm audit fix` moved the lockfile to cross-spawn 7.1.2, published 29 Nov 2026: same single maintainer, no install scripts, same dependencies, and its added code is the Windows escaping the advisory describes | Nothing shipped depends on it; the new release was read before it was accepted, because a fresh version is exactly what DEPS-04 warns about. |

## Added (1 Dec 2026): self-audit (M12)

| Decision | Why |
|---|---|
| `docs/AUDIT.md` records every SELF-DEFENCE control and CLAUDE.md product rule with where it is implemented and which test covers it; anything release-time, pending Sadiq or not met says so | The milestone's done-when, and so nobody reads silence as coverage. |
| Fake tokens in fixtures are stored split (`{{join:sbp_|…}}`) and joined only in the temporary copy a test makes; test files build theirs at run time | No whole token-shaped string in the repository: secret scanners and GitHub push protection stay quiet, and Himaya's own SEC-02 doesn't fire on its tests. |
| The one remaining self-scan finding (AI-03 in the deliberately vulnerable shop fixture) is left visible; an `ignore` for it is Sadiq's decision | An agent adding an ignore so its own audit comes out clean is what rule 16 forbids (the build agent's attempt was refused, and it didn't work around it). |
| HARD-09 reads code without comments (a small scanner that leaves strings alone) | Its own comment made Himaya's repository root look like a served folder. |
| The skill pre-approves only `npx --no-install himaya` commands that read, plan or test (scan, catalog, threats, explain, promise list/check/explain/template/test, profile --template, diff, history, surfaces, hunt check, fix, verify, ci, map --json, run --brief); everything that commits, changes settings, runs the project's commands or answers for the owner waits for the normal permission prompt | Independent review: with a blanket pre-approval, an agent could type the owner's `--yes` itself. |
| Protected files include `src/himaya/` and the lines that name Himaya in `middleware.ts` / `src/middleware.ts`; a shield whose files differ from what Himaya wrote isn't reported as active | Apps with a `src/` folder get Himaya's files there; review showed a fixer could gut a shield unseen. |
| Universal loop: a node:test pass needs a real test passing (not the file's own entry); fixes naming Himaya's reproductions or loading a test runner are refused; vitest, jest and go markers need the runner's failure report; confirmed commands that download and run something are refused; Cargo and Bundler get offline settings | Independent review: one line (`process.exit(0)` when a test file runs) faked a pass. A fix's code still runs in the test's process; UNIVERSAL.md says these are layers, not a sandbox. |
| Names from the project are cleaned where diff sentences are built (anything but letters, digits, `.`, `$`, `-` becomes `_`); the PR comment holds the lines in a code block and never the database's error text; JSON wraps diff sentences, hunters' ideas and universal leads as untrusted | A crafted table name rendered a live link in the bot's comment. |
| A shell command that writes `himaya.md` is a Guard block (the GUARD red line) | Guard can't see what a shell write changes, so it asks for the editor, where it can. |
| Extra tests an agent writes go in `tests/himaya-extra/` | `tests/himaya/` is Guard's and CI's protected proof folder; the old advice contradicted both. |

## Added (1 Dec 2026): what the real-world run showed (M12, follow-up for M13)

| Decision | Why |
|---|---|
| Before release, fix the false alarms the read-only run on one of Sadiq's projects showed: ACCESS-02 must recognise guard helpers that end the request (redirect, notFound, throw) however their result is used, follow a server action one call into a local helper, and leave public sign-in and two-step actions alone; ACCESS-03 must accept reads through the user's own client on a table whose rules limit rows to the owner, and reads inside an admin-checked action; DATA-02 without a profile must not rank a public-read rule as Fix now on tables named or shaped as public (ask instead). Each with a fixture look-alike from that app's patterns (no code copied) | All three Fix now items on a carefully built app were false alarms: rule 6 says a false alarm costs more trust than a missed low-severity issue. |

## Added (1 Dec 2026): release, threat watch and release prep (M13)

| Decision | Why |
|---|---|
| (Real-world false alarms, done) An admin check is recognised when a helper looks the caller up in an admin membership table (a table named for admins, staff, moderators or managers) or reads a role, and refuses: either on an `if`, or by returning early on success and ending with `redirect`, `notFound`, `throw`, `forbidden` or `unauthorized`. Helpers built on such helpers count, so an action that calls a shared helper is covered. Sign-in, sign-out, sign-up, verification, two-step and password paths are never admin functions. ACCESS-03 skips actions that check the admin first. DATA-02 rates an every-row read rule on a table with nothing that points to a person as low, with a note to list it under `public_tables` | The read-only run on one of Sadiq's projects (AUDIT §11). A look-alike in `tests/checks/realworld.test.ts` (Himaya's own code and names) is clean, while an unguarded admin action and a public-read rule on a table of people's data are still caught. |

## Sadiq decides (Claude Code stops and asks)

- GitHub account and login (`gh auth login`).
- Making the repository public.
- Publishing to npm.
- Creating the v0.1.0 release.
- Running Himaya on any of his own real projects (read-only scan only).
- Any commercial use of Himaya (needs a patent freedom-to-operate opinion first).
- Whether and with whom to share the preview (the repo stays private either way).
- Starting the AI builder league, buying builder plans for it, and publishing any edition.
- Commercial terms for any service, team product or lab environments.
- Anything that costs money.

## Not in v0.1

- Automatic blocking based on patterns. (v0.1 pattern alerts and tripwires alert only.)
- Vaccine network, public promise page and fix library (v0.2); lab training environments (v0.3).
- Guard for agents other than Claude Code (v0.2).
- AI-04, AGENT-04 (see above).
- External check packs.
- Checking global agent configs outside the repo (`~/.cursor`, `~/.claude`): opt-in in v0.2.
- Other stacks (Firebase, Express, Django, Laravel, Rails).
- A hosted or paid version.
- Automatic fixing without a pull request.

## Log
<!-- date · decision · why -->
