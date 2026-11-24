# Himaya — what people build with AI, and what Himaya covers

*Research done 24 Nov 2026. Sources at the end. Re-checked in the quarterly threat watch.*

## What the research says, in six findings

1. **Most builders aren't developers, and most are building real businesses.** Lovable surveyed 14,300+ users in May 2026: about 80% work in non-technical roles, 54.6% say they're building a business and 24.6% describe side projects. In Stack Overflow's 2026 survey, Lovable led prompt-to-app builders (38.3% past-year use), then Replit (28.3%), v0 (27.5%), Bolt (17.2%) and Base44 (11.3%).
2. **Supabase is the default backend, but not the only one.** Lovable and Bolt integrate Supabase natively. Firebase stays common for mobile and real-time apps. Convex is the main alternative for real-time TypeScript apps. Neon and other plain Postgres hosts, SQLite options (Turso, Cloudflare D1, PocketBase) and MongoDB Atlas follow.
3. **The biggest builder doesn't make Next.js apps.** Lovable generates React (Vite) apps with a Supabase backend; server logic lives in Supabase Edge Functions. Bolt also makes React/Vue/Node apps. Replit and Bolt build native mobile apps with Expo. Replit also builds Python backends, bots, games and data dashboards.
4. **The same mistakes repeat at internet scale, whatever the app type:**
   - **UpGuard (Sep 2026):** 16,326 Supabase databases with publicly readable tables, more than half with signs of personal data. They skewed towards e-commerce and restaurant apps (payment data) and unlicensed betting sites (passwords).
   - **RedAccess (May 2026):** about 380,000 publicly accessible assets built with Lovable, Base44, Replit and Netlify. About 5,000 were corporate apps, and around 2,000 of those held sensitive data with no authentication. Many were **internal tools published publicly by default**: hospital rosters, bank finance data, customer-service logs, shipping schedules.
   - **RedHunt Labs:** about 130,000 vibe-coded sites across 13 platforms. One in five exposed at least one secret in the frontend, mostly AI keys.
   - **Firebase:** one misconfiguration in an AI-generated platform exposed 406 million records (Jan 2026, per CSA). The Tea app leaked about 72,000 images (about 13,000 ID selfies) and over a million private messages from Firebase storage with no rules (Jul 2025).
   - **Moltbook** (an AI-agent social network, Jan 2026): a Supabase table without row security exposed about 1.5 million API tokens and 35,000 emails.
5. **New app shapes bring their own holes:**
   - **Mobile apps:** in one study, 72% of analysed AI apps on Google Play had at least one hardcoded secret. App Store submissions rose 84% year on year in Q1 2026, driven largely by AI-assisted development.
   - **MCP servers** (19,000+ open-source repositories): command injection, path traversal and request forgery dominate.
   - **Automation and bots:** 321 n8n instances accepted API tokens leaked in public GitHub commits.
   - **Live features** (chat, presence, multiplayer): Supabase's own docs say that without Realtime Authorization, any authenticated client can subscribe to any public channel and send and receive any messages.
   - **Games:** scores and coins decided in the browser can be set to anything. Several "vibe-coded" game leaderboards were broken in 2026.
6. **Some failures sit in the platform, not the app.** These include Base44's 2025 auth bypass, Lovable's public-project exposure, Replit's public Repls on free plans and an AI agent deleting a production database. Himaya can't fix a platform. It can only check the app and remind the owner which settings to check themselves.

## Coverage map: app types

"Covered" means by checks, promises, or both, on the supported stack.

| App type | Main risks | How Himaya covers it |
|---|---|---|
| Online shop, restaurant, bookings | Public tables, payment tampering, webhooks, refunds | DATA, PAY, ACCESS checks; `own-rows`, `parties-only`, `server-price` |
| Clinic, health, therapy | Records seen by the wrong staff, edited notes, shared records, anonymised analytics | `parties-only`, `append-only`, `shared-with`, `hidden-columns`, `own-files` |
| Internal tool, admin dashboard, CRM | **Published with no login at all** (RedAccess) | **ACCESS-05 (new)**, ACCESS-02, DATA-01 |
| Team SaaS | One company's data visible to another | `tenant-isolation`, DATA-02, DATA-04 |
| Social media and community | Audience settings ignored, blocked users, DMs, fake likes, link previews, live channels | `audience`, `blocks`, `parties-only`, `role-only-column` (server-only counters), INJ-01 (link previews), **DATA-07 (new)** |
| News, blogs, creator platforms | Drafts and embargoed stories read early, paywall bypass, writers self-publishing | `audience` (status and publish time), `subscribers-only`, `role-only-column` |
| Research, surveys, data apps | Participant identities, reviewer anonymity, unpublished results | `hidden-columns`, `audience`, `tenant-isolation`, `append-only` |
| Courses and schools | Students seeing others' grades, changing grades, paid content | `own-rows`, `role-only-column`, `subscribers-only` |
| Chat and messaging | Conversations readable by outsiders, live channels | `parties-only`, DATA-07 |
| Games (web) | Self-set scores, coins and XP; hidden state; live rooms; purchases | `role-only-column` with `server-only`, `hidden-columns`, DATA-07, `server-price`, `append-only` ledgers. Double-spend races: v0.2 |
| AI wrappers and chatbots | Keys in the browser, open AI endpoints, prompt injection into actions | SEC-01/02, AI-01/02/03/05, `ai-asks-first` |
| Landing pages and static sites | Keys in the frontend, **`.env`, `.git` and backups downloadable** | SEC-01/02, **HARD-09 (new)**, HARD-01 |
| Fintech, wallets, ledgers | Editable transactions, self-set balances | `append-only`, `role-only-column` with `server-only`, PAY. Double-spend races: v0.2 |
| Marketplaces | Buyer/seller visibility, payouts | `parties-only`, PAY, DATA-04 |
| Bots and automations (Telegram, Discord, Slack, n8n) | Leaked tokens, open webhooks | SEC-02 (bot and automation token formats added), PAY-02-style webhook signature checks where the code is in the repo |
| The developer's own AI setup | Agents with production write access, poisoned configs | AGENT-01 (database MCP servers with write access added), AGENT-02/03/05 |

## Coverage map: stacks (which packs to build, in order)

With universal mode (`UNIVERSAL.md`), **every** stack is covered at the "confirmed by running" level as long as its tests or app can run locally. The packs below add deep mode (deterministic checks, promise grids, Guard and the rest) and are ordered by how many vibe coders use them and how often they're breached.

| Stack | Why it matters | Plan |
|---|---|---|
| **Next.js + Supabase** | The most common hand-coded and agent-coded stack | v0.1 |
| **Vite React SPA + Supabase + Edge Functions** (Lovable's default output) | The largest prompt-to-app builder's stack | **v0.1 (new milestone M7e)**: the Supabase checks already apply; add `VITE_` secrets, and treat `supabase/functions/**` as server code for ACCESS, INJ, PAY and AI checks |
| **Firebase** (Firestore, Realtime Database, Storage rules) | Mobile and real-time apps; the Tea and 406M-record exposures | v0.2, first new pack. Rules files are in the repo. Testing them for real needs the Firebase emulator (Java), so start with static rule checks plus promise kinds mapped to rules |
| **Expo / React Native mobile** | App Store surge; secrets in bundles; tokens in plain storage | v0.2: `EXPO_PUBLIC_` secrets, AsyncStorage tokens, deep links |
| **Convex** | Main real-time alternative; access control lives in TypeScript functions | v0.2–v0.3: public queries and mutations without an identity check |
| **Plain Postgres + ORM** (Neon, Prisma, Drizzle) | Common with Cursor and Claude Code; no RLS, so access control is all in code | v0.2–v0.3: ACCESS checks already apply; promises tested through route handlers |
| **MCP servers** people build | 19,000+ repos; command injection and path traversal dominate | v0.3 pack |
| **Python** (Flask, FastAPI, Streamlit on Replit) | Replit's backends and dashboards | Later, via WebAssembly parsers from TypeScript (no second language) |
| **Chrome extensions** | AI extensions are a growing target | Later: manifest permission checks and keys in the extension bundle |
| **Appwrite, PocketBase, MongoDB Atlas, Turso/D1** | Smaller shares | On demand |

## Out of scope, and why

- **Smart contracts and web3:** a different discipline with its own tools; a wrong check there costs real money instantly.
- **Native game engines** (Unity, Unreal, Godot): different languages and anti-cheat needs; web games are covered.
- **Platform-level flaws** (a builder's own API or auth): only the platform can fix those. Himaya adds a **platform checklist** to its report instead: plain reminders for the builder the owner uses, such as "make sure your Lovable project is private" or "on Replit, check your Repl isn't public on the free plan". Each is labelled "You need to check this yourself".

## Sources
- Lovable, *The Build Economy* survey (May 2026), and Stack Overflow 2026 survey, via commandlinux.com "Vibe Coding Statistics 2026"
- Lovable, "Bolt vs Replit vs Lovable (2026)"; Zapier, "Lovable vs. Bolt vs. Replit (2026)"; unicoconnect.com builder comparison (Nov 2026)
- Newly, "Backend Databases for Vibe Coding"; prompttoprod.app, "Best database for vibe-coded apps (2026)"; momen.app backend tools (2026)
- UpGuard Supabase study, via Cybernews (26 Sep 2026) and the vibe-coding-security advisory repository on GitHub
- RedAccess, via Axios (7 May 2026), TechTarget, VentureBeat and Security Boulevard
- RedHunt Labs, Project Resonance Wave 15
- Cloud Security Alliance research note, "Vibe Coding Security Debt" (Apr 2026)
- SANS ISC and others on the Tea app breach (Jul 2025); Wiz via SiliconANGLE and Infosecurity Magazine on Moltbook (Feb 2026)
- Cybernews via Techloy on AI apps on Google Play (Feb 2026); NowSecure on vibe-coded mobile apps (Apr 2026)
- Trend Micro, "Hunt Them All: 19,000 MCP Servers" (2026)
- GitGuardian via The Hacker News on leaked n8n tokens (Aug 2026)
- Supabase docs and blog, Realtime Authorization (2024, current)
- Game leaderboard write-ups (MetalBear Minesweeper, Jul 2026; others)
