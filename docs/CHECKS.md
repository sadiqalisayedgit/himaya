# Himaya — check catalogue (v0.1)

*These are **deep mode** checks: deterministic rules for the stacks that have a pack. On any other project, the universal loop (`UNIVERSAL.md`) finds and confirms problems by running them. The core checks (SEC-02, HARD-08, HARD-09, the AGENT and DEPS checks) run on every project in any language.*

Forty-two checks, chosen because they are the mistakes vibe-coded apps make most, the ones current AI attack tools exploit first, and the ones recent research shows are missed (see `THREATS.md` for which threat track each one defends against, and `RESEARCH.md` for the papers behind them).

- **Stack checks:** `nextjs` pack (SEC-01, ACCESS, INJ-01, HARD-01 to HARD-07), `vite` pack for React (Vite) apps with Supabase Edge Functions, Lovable's default output (SEC-01, ACCESS, INJ-01 and the server-side checks, read from `supabase/functions/**`), `supabase` pack (SEC-03, DATA), `razorpay` and `stripe` packs (PAY).
- **Any kind of app:** see `APP-TYPES.md` for how checks and promises cover shops, clinics, internal tools, SaaS, social, news, research, courses, chat, games, AI wrappers, static sites, fintech, marketplaces and bots.
- **Stack-independent checks** (`core` pack): SEC-02, HARD-08, HARD-09, AI features, coding-agent configs and dependencies. These run on any JavaScript/TypeScript project.

**Checks and promises work together.** Checks look for known mistakes; promises (`PROMISES.md`) check what the owner said must always hold, and catch mistakes no check names. A broken promise with the same cause as a finding is merged into it.

Each check lists: **Detect** (what the engine looks for), **Not a finding when** (false-alarm guards: these matter as much as detection), **Fix** (what Himaya writes), **Proof** (the attack variants and legitimate-use checks in the check's proof suite; see ARCHITECTURE: Proving fixes), and **Says** (the plain-English headline in `src/copy`).

**Proof suites, not single tests.** Research in 2026 found that over 40% of AI-written security patches that passed their one proof test still failed the developers' own tests (PVBench), and that a different attack on the same flaw still worked in 41% of runs after the original was blocked (P2Patch). So every check's proof is a **suite**: several attack variants, at least one legitimate-use check, extra variants drawn at random at verification time, and a re-scan of every related code path. The **Proof** lines below list the core variants; the suite in `src/packs/*/proofs/` holds the full pool.

Severity is the base severity before ranking (see `ARCHITECTURE.md`). Exposure is set per finding.

| ID | Check | Base severity |
|---|---|---|
| SEC-01 | Server secret exposed to the browser | critical |
| SEC-02 | Secret committed to the repository | critical |
| SEC-03 | Admin database client reachable from browser code | critical |
| DATA-01 | Table without row security | critical |
| DATA-02 | Policy that lets the wrong people in | high |
| DATA-03 | Private files in a public storage bucket | high |
| DATA-04 | Users can change their own role, plan or credits | critical |
| DATA-05 | Database functions or views that skip row security | high |
| DATA-06 | Hidden rows may leak through query timing | low |
| DATA-07 | Live channels anyone signed in can join | high |
| ACCESS-01 | Server write with no login check | high |
| ACCESS-02 | Admin area protected only in the interface | critical |
| ACCESS-03 | Record fetched by ID without an owner check | high |
| ACCESS-04 | Login redirect to any website | medium |
| ACCESS-05 | App with private data and no login at all | high |
| INJ-01 | User input reaches SQL, raw HTML, shell or a server-side fetch | high |
| PAY-01 | Price trusted from the browser | critical |
| PAY-02 | Payment webhook without signature check | critical |
| PAY-03 | Order marked paid without matching amount and currency | high |
| PAY-04 | Same payment event processed twice | medium |
| PAY-05 | Refund doesn't take back what the order gave | medium |
| HARD-01 | Missing security headers | medium |
| HARD-02 | No rate limit on login, codes or checkout | medium |
| HARD-03 | Server input not validated | medium |
| HARD-04 | Production source maps public | low |
| HARD-05 | Secrets or personal data written to logs | medium |
| HARD-06 | Error details shown to users | low |
| HARD-07 | Security events not recorded | medium |
| HARD-08 | Guessable tokens or home-made crypto | medium |
| HARD-09 | Private files served to the public | high |
| AI-01 | AI endpoint open to anyone, with no limit | high |
| AI-02 | AI output passed into code, SQL or raw HTML | high |
| AI-03 | AI tool can change data beyond the signed-in user | high |
| AI-05 | AI agent holds all three risky powers at once | high |
| AGENT-01 | Project config runs code when the folder is opened | high |
| AGENT-02 | Coding agent given unattended full powers | high |
| AGENT-03 | Unpinned or unverified agent extensions | medium |
| AGENT-05 | Hidden or planted instructions for AI agents | high |
| DEPS-01 | Automatic security updates not switched on | medium |
| DEPS-02 | Dependency with a known vulnerability (online mode) | by advisory |
| DEPS-03 | Lockfile missing or not committed | medium |
| DEPS-04 | Package that may be fake or AI-invented | high |

A check may raise its base severity one level for a specific finding, with the reason stated in the finding (for example, AGENT-01 raises to critical when a config downloads and runs code from the internet).

**Online mode.** DEPS-02 and the registry part of DEPS-04 need to look things up on the npm registry. They run only with `--online`, which is **off by default**, sends **only package names and versions** (never code, file names or secrets), contacts only `registry.npmjs.org`, and is clearly labelled in the report. Without `--online`, the report says "Online checks skipped".

**Planned for v0.2** (not built in v0.1): AI-04 untrusted text mixed into AI system instructions · AGENT-04 public error-reporting token feeding an agent integration.

---

## Secrets

### SEC-01 · Server secret exposed to the browser
- **Detect:** an env var whose name suggests a secret (`SECRET`, `SERVICE_ROLE`, `PRIVATE`, `KEY_SECRET`, `WEBHOOK_SECRET`, `sk_`, `rzp_*_secret`) **or an AI-provider key** (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `MISTRAL_API_KEY`, and similar) is (a) prefixed `NEXT_PUBLIC_` (or `VITE_` in the `vite` pack, `EXPO_PUBLIC_` once the mobile pack exists), or (b) read inside a file with `"use client"` or imported (directly or transitively) by one. AI-provider keys count as `payments` for ranking: a leak turns directly into charges (threat track TT-03).
- **Not a finding when:** the name is a publishable key by design: `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, Razorpay `key_id` (`rzp_live_` / `rzp_test_` *without* "secret"), Stripe `pk_live_` / `pk_test_`; the variable is a Himaya tripwire lure registered in `.himaya/tripwires.json` (it grants nothing by design). A browser prefix that the project's stack doesn't ship (`NEXT_PUBLIC_` in a Vite app, `VITE_` in a Next.js app) is treated like any other name. A shipped prefix on a secret that only server code reads is a low note to rename it, unless browser code reads Vite's whole `import.meta.env`. *(Precision, Dec 2026.)* GIF-search keys (Giphy, Tenor) are browser keys by design. In a Vite app, a module the bundle doesn't import (traced from `index.html`'s entry script) isn't sent to browsers. *(Held-out set, Dec 2026.)*
- **Fix:** rename without `NEXT_PUBLIC_`, move the usage into a server-only module (`import "server-only"`), update `.env.example`.
- **Human step:** "Rotate this key in [provider] now. It may already have been seen."
- **Proof:** static re-check finds the variable only in server modules; a test asserts the client module graph no longer references it.
- **Says:** "Your [provider] secret key is sent to every visitor's browser."

### SEC-02 · Secret committed to the repository
- **Detect:** tracked `.env`, `.env.local`, `.env.production` (via `git ls-files`); known secret formats in tracked files: Supabase JWT with `"role":"service_role"`, `rzp_live_` secrets, `sk_live_`, `whsec_`, private key blocks, bot and automation tokens (Telegram bot tokens, Discord bot tokens, Slack `xoxb-`/`xoxp-` tokens and webhook URLs, n8n API keys), AI-provider keys (`sk-ant-`, `sk-proj-`, `sk-` OpenAI formats, `AIza` Google keys, `gsk_`), and GitHub tokens (`ghp_`, `github_pat_`). **Also scan agent and MCP config files** (`.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `.amazonq/mcp.json`, `.claude/settings.json`, `.windsurf/`, `.gemini/`) for tokens in `env` or `headers` blocks: GitGuardian found 24,008 secrets in MCP configs on public GitHub (threat track TT-04).
- **Not a finding when:** the file is `.env.example` / `.env.sample` with placeholder values; the value is an obvious placeholder (`xxx`, `your-key-here`, `changeme`); test fixtures under `fixtures/` or `__tests__/` containing `test`-mode keys; the value's hash matches a tripwire lure in `.himaya/tripwires.json`. Values in a known key format that were plainly made up for tests: a run of six consecutive letters or digits in the random part, the words synthetic, not-real, dummy, placeholder, redacted, deadbeef, supersecret, or example (not in a host name), or a tail such as `_fake`; a private-key header with no key after it; Firebase app keys in the web config, or in `google-services.json` / `GoogleService-Info.plist` themselves. These rules never excuse a value set in `.env` or a database URL: a weak real password is still a finding. *(Precision, Dec 2026, `docs/PRECISION.md`.)* **Worth a look, not Fix now:** a committed `.env` (not a production or staging one) whose whole text, comments included, holds only database connection strings to this machine or a local container name (one label, such as `db`) with a default or placeholder password, no other host or password in their query, no other value named like a key, token, secret, password or credential unless it's a placeholder, and no compose file publishing a database port. Still reported, with the reason. *(Sealed set #1, Dec 2026.)* **Worth a look, not Fix now, when the key can't be live** (with the reason): it sits in a markdown, MDX, reStructuredText or AsciiDoc file, or in a top-level `examples/` or `samples/` folder; its own line in code is a comment saying "e.g.", "for example" or "example" before the key; it is a provider's published documentation key (exact values); it is followed by "..." on its own line; or it is a private key with no END line, an elided body or a body under 40 characters. Never for `.env`-style files, `.txt` files or deeper `samples/` folders, and an "example" comment above or after a real-shaped key in code, config or `.env` changes nothing: that stays Fix now. *(Sealed set #2, Dec 2026, approved by Sadiq.)*
- **Exposure:** `public` if the profile says the repository is public (`repo: public`); otherwise `authenticated` (everyone with repo access can see it).
- **Fix:** add to `.gitignore`, `git rm --cached` on the fix branch, create or refresh `.env.example`. **Never rewrites git history.**
- **Human step:** "This secret is in your git history. Removing the file doesn't un-leak it: rotate the key."
- **Proof:** `git ls-files` on the branch no longer lists the file; secret scan of the tree is clean.
- **Says:** "A secret key is saved in your code repository."

### SEC-03 · Admin database client reachable from browser code
- **Detect:** `createClient(url, <service role key>)` or any Supabase client built with the service role key in a module that is client-reachable (`"use client"` graph) or in a shared `lib/` file imported by both sides.
- **Not a finding when:** the module imports `server-only`, or lives only under `app/api/**`, server actions, or `*.server.ts`, and no client file imports it.
- **Fix:** split into `lib/supabase/admin.ts` with `import "server-only"`; client code uses the anon client.
- **Proof:** build-graph test: no client entry reaches the admin module.
- **Says:** "Code that bypasses all your database protections can be loaded in the browser."

---

## Data (Supabase), read from the schema via PGlite

### DATA-01 · Table without row security
- **Detect:** table in schema `public` with `relrowsecurity = false` after applying migrations.
- **Not a finding when:** never ignored outright, but severity drops to `low` for a table listed in `public_tables` that has no user-specific columns (`user_id`, `email`, `phone`, `address`). Supabase exposes every `public` table through its API, so even "harmless" tables get flagged. A "table" made only by a top-level `SELECT … INTO` of a name the same migration declares as a variable (a `DO` block with broken quoting). *(Held-out set, Dec 2026.)*
- **Fix:** new migration `supabase/migrations/<ts>_himaya_rls_<table>.sql`: `enable row level security` plus owner policies (`user_id = auth.uid()`) for select/insert/update/delete, or a read-only `select using (true)` for genuinely public tables per the profile. Admin access via a role check function, never by disabling RLS.
- **Proof** (PGlite, as anon, user A and user B): before the fix, anon and B can read A's rows. After: anon gets 0 rows on select and is refused on insert, update and delete; B can't read, change or delete A's rows. **Legitimate use:** A still reads and updates A's own rows; public tables in the profile stay readable.
- **Says:** "Anyone on the internet can read [every customer's orders]."

### DATA-02 · Policy that lets the wrong people in
Covers the policy mistakes found in AI-built databases (Percona audit, Oct 2026; Supabase Security Advisor lints).
- **Detect** (each reported as its own finding with a plain explanation):
  1. **Everyone allowed:** `pg_policies` rows with `qual = 'true'` or `with_check = 'true'`.
  2. **No role named:** a policy on a sensitive table with no `TO` clause (roles = `{public}`), so it also applies to logged-out visitors.
  3. **Any logged-in user, not the owner:** on a sensitive table, a policy whose only condition is being logged in (`TO authenticated USING (true)`, `auth.role() = 'authenticated'`, `auth.uid() IS NOT NULL`).
  4. **Updates without a write check:** an UPDATE or ALL policy with no `WITH CHECK`, or with `WITH CHECK (true)`, on a table with an owner column, so a user can hand their row to someone else or move it into another account.
  5. **Rules based on data users can edit:** policies reading `auth.jwt() -> 'user_metadata'` or `raw_user_meta_data`, which users can change themselves.
- **Not a finding when:** `cmd = 'SELECT'` on a table in `public_tables`. (This is the core judgement example: `products` readable by all is correct; `addresses` updatable by all is critical.) INSERT with `with check (true)` on a contact/newsletter table listed in the profile drops to `medium` and points to HARD-02 rate limiting instead. Rule 3 is not a finding on a table the profile marks as `shared_tables` (data every logged-in member is meant to see). **Lowered to medium** (visitors get nothing) when a rule names no role but only matches the signed-in owner (in its row filter or, for inserts, its write check), or every part of it is a role helper handed `auth.uid()` (`has_role(auth.uid(), 'admin')`) or a no-argument admin check (`is_admin()`), joined by AND. OR, NOT, a null, true or false check, COALESCE, NULLIF, CASE, a not-equal or `auth.role()` disqualify it. *(Precision, Dec 2026, `docs/PRECISION.md`.)* Also medium: one whole top-level AND part is `owner = auth.uid()` even with an OR elsewhere (`auth.uid() = id and (is_admin = false or …)`), or is `auth.uid() in (select …)` over a role check (staff, admins; any other list can hold every signed-in user). An OR at the top level or a NOT around the part keeps the finding, and an owner match anywhere else counts only with no OR, NOT, CASE, IS, COALESCE, NULLIF, not-equal or true/false comparison in the rule. Brackets inside quoted strings are text. For "the owner can update this row" (DATA-04, rule 4) an owner match anywhere not under NOT counts, CASE included. *(Sealed set #2, Dec 2026, approved by Sadiq.)* Rated low: signed-in users reading a table staff publish (staff-only write rules, no contact or identity columns, not linked to a table about people); open rules on a table holding nothing about a person in an app where nobody signs in. *(Held-out set, Dec 2026.)*
- **Fix:** owner-scoped `using` **and** `with check` expressions (`user_id = (select auth.uid())`), an explicit `TO authenticated` or `TO anon`, and role checks read from `app_metadata` or a protected table, never `user_metadata`.
- **Proof** (PGlite, as anon, user A and user B): B can't read, update or delete A's row; B can't insert a row owned by A; A can't change a row's owner to B; anon gets nothing from sensitive tables; **legitimate use:** A can still read and update A's own row.
- **Says:** "Anyone can [change other customers' addresses]." / "Any logged-in customer can see [every order]." / "A customer can move their order into someone else's account."

### DATA-03 · Private files in a public storage bucket
- **Detect:** `storage.buckets.public = true` where the bucket name, or code uploading to it, suggests private content (`invoice`, `receipt`, `document`, `kyc`, `id`, `private`, `user`, uploads keyed by user ID).
- **Not a finding when:** bucket is clearly public content (`products`, `public`, `images`, `assets`, `banners`), or is listed as public in the profile.
- **Fix:** migration making the bucket private plus `storage.objects` policies scoped to the owner's folder; code switched from public URLs to `createSignedUrl`.
- **Proof:** PGlite policy test on `storage.objects` (anon denied, owner allowed); static check that public URL calls are gone for that bucket.
- **Says:** "Customers' [invoices] can be opened by anyone who guesses the link."

### DATA-04 · Users can change their own role, plan or credits
The most common privilege-escalation pattern in vibe-coded Supabase apps, and a blind spot named in the Percona audit (Oct 2026). It would also defeat ACCESS-02's server-side admin check if roles live in a table users can edit.
- **Detect:** a table with protected columns (`role`, `is_admin`, `admin`, `is_staff`, `plan`, `tier`, `subscription_status`, `credits`, `balance`, `points`, `wallet`, `verified`, `is_verified`, `email_verified`, `stripe_customer_id`, `razorpay_customer_id`, or columns the profile lists under `protected_columns`) where an UPDATE or ALL policy lets the row's owner update the row, **and** nothing stops those columns changing: no column-level `REVOKE UPDATE` / column-list `GRANT`, no trigger rejecting changes to them, no `WITH CHECK` pinning them to their old values.
- **Not a finding when:** protected columns live in a separate table users can't write; column privileges exclude them for `authenticated`; a `BEFORE UPDATE` trigger rejects changes unless the caller is `service_role`. An update rule counts as the owner's own unless the only owner match sits in a sub-query that checks the caller's role and isn't tied to the row (`exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'super_admin')` is admin-only; `… and me.id = profiles.id` is the owner's own). *(Precision, Dec 2026, `docs/PRECISION.md`.)* Also guarded: a write check with, as a whole top-level AND part (not under OR or NOT), a call to one public helper that reads the same column from the same table by its single-column primary key into a declared variable, assigns nothing else and returns only "new value = stored value" (`with check (keep_admin(is_admin, id))`). A helper that always says yes, reads another column, looks the row up by a non-unique column, has an overload or more than one return is not a guard. *(Sealed set #2, Dec 2026, approved by Sadiq.)*
- **Fix:** migration that revokes `UPDATE` on the table from `authenticated` and grants it back only on the safe columns (`GRANT UPDATE (display_name, avatar_url) ON profiles TO authenticated`), or moves protected columns to a separate table writable only by the server. Admin and billing changes go through server code using the service role after a server-side check.
- **Proof** (PGlite): user A tries to set `is_admin = true`, raise `credits`, change `plan` and change `user_id` on A's own row: all refused. **Legitimate use:** A can still change `display_name`.
- **Says:** "Any customer can make themselves an admin."

### DATA-05 · Database functions or views that skip row security
- **Detect:** (a) `SECURITY DEFINER` functions in exposed schemas that `anon` or `authenticated` can `EXECUTE`, especially without a fixed `search_path`; (b) views in `public` over tables with row security, without `security_invoker = true` (Postgres 15+), which run with the view owner's rights; (c) materialized views exposed to the API. (Supabase lints 0010, 0011, 0028, 0029.)
- **Raise to critical** when `anon` can call it and it reads or writes a sensitive table.
- **Not a finding when:** the function only returns the caller's own rows (filters on `auth.uid()` inside the function), has `SET search_path = ''`, and the profile marks it intentional; the view has `security_invoker = true`. Trigger functions (`returns trigger`) are never findings: Postgres runs them only as triggers. **Rated low** (Later, never hidden): a read-only role check (stable or immutable, no writes, takes a user ID and a role or nothing, reads a roles, admins, members or permissions table, answers yes/no or a role), and a function that refuses anyone but the caller (`if … <> auth.uid() then raise`, or loads the caller's own row and stops if there isn't one), or only reads the caller's rows (`where … = auth.uid()`). Assignments of `auth.uid()` and functions that run dynamic SQL never count; a yes/no function over free text (an invite code, an email) stays a finding. *(Precision, Dec 2026, `docs/PRECISION.md`.)* Rated low: a function whose first step is `if not <admin check> then raise exception` (an admin helper that only reads a roles table or a role column on the caller's own profile, naming only staff roles; or an `EXISTS` check for a staff role); `raise notice` and other non-stopping levels never count as refusing. *(Precision, Dec 2026.)* Rated low: a read-only function that takes only user IDs and answers yes or no. *(Held-out set, Dec 2026.)* Rated low: a yes/no function that only reads tables every caller can already read in full (a permissive `true` read rule and no restrictive one, the table privilege, no comma-joined tables); and a function whose every write is an insert, update or delete pinned to the caller (an exact top-level `owner = auth.uid()` or email column = login email condition on the table written, no owner or protected column changed, inserts that put the caller into an owner column with no `select` and not into a roles or admin table, no other write word), returning nothing or reading nothing. *(Sealed set #2, Dec 2026, approved by Sadiq.)*
- **Fix:** switch functions to `SECURITY INVOKER` where possible; otherwise filter by `auth.uid()` inside, set `search_path = ''`, and `REVOKE EXECUTE` from roles that don't need it. Recreate views with `WITH (security_invoker = true)`.
- **Proof** (PGlite): anon and user B call the function or query the view and get none of user A's rows. **Legitimate use:** user A still gets their own.
- **Says:** "A database shortcut lets people see data your security rules should hide."

### DATA-06 · Hidden rows may leak through query timing
From *Plaintext Recovery Against Post-Filtering Access Control* (Espiritu and Cash, extending a USENIX Security 2026 paper): when row security filters results after a search, the time a query takes can reveal hidden rows, enough to rebuild them. It matters mainly when **many customers or organisations share one table** and users can run searches with ranges or prefixes. Reported as `low`, confidence `likely`, and explained honestly as a research-stage risk.
- **Detect:** a table the profile lists under `multi_tenant_tables` (or with a `tenant_id`, `org_id`, `team_id` or `workspace_id` column used in its policy), where the policy reaches the tenant through a join or subquery, the app exposes search or filter on its other columns, and no index starts with the tenant column.
- **Not a finding when:** the app has one customer per row owner (most vibe-coded shops), there's no user-controlled search on the table, or a composite index leads with the tenant column and the policy compares it directly.
- **Fix:** composite index leading with the tenant column (`(tenant_id, searched_column)`), and a policy rewritten so the tenant comparison is direct (`tenant_id = (select current_tenant())`). The paper notes neither change alone was sufficient in its tests.
- **Proof:** static re-check of the index and policy shape; PGlite `EXPLAIN` shows the tenant condition applied first.
- **Says:** "With the right searches, someone could slowly work out data from other organisations."

### DATA-07 · Live channels anyone signed in can join
Supabase's docs: without Realtime Authorization, any authenticated client can subscribe to any public channel and send and receive any messages. Chat, presence, collaboration and multiplayer apps put private data on these channels (`APP-TYPES.md`).
- **Detect:**
  - client code that opens a Broadcast or Presence channel (`supabase.channel(topic, …)`) **without** `config: { private: true }`, where the topic is built from an ID (`room:${id}`, `chat:`, `game:`, `user:`, `doc:`) or the payload sends fields from a table in `sensitive_tables`;
  - `private: true` channels with no policy on `realtime.messages`, or a policy that lets every signed-in user in (`using (true)`, `auth.role() = 'authenticated'`) without checking the topic against the user's memberships;
  - `realtime.broadcast_changes` or `realtime.send` from a trigger on a sensitive table into a topic no policy guards.
- **Not a finding when:** the profile lists the topic pattern under `public_channels` with a reason (a public live score), and payloads contain only data from `public_tables`. A channel whose handlers are all `postgres_changes` isn't a Broadcast or Presence channel: each change reaches a subscriber only if the table's own rules let them read it, which DATA-01 and DATA-02 check. It still counts if its options mention presence or broadcast, or the variable holding it is used for `send`, `track` or presence anywhere in the file. *(Precision, Dec 2026, `docs/PRECISION.md`.)*
- **Fix:** `private: true` on the channel, plus `select` and `insert` policies on `realtime.messages` that check the topic (`(select realtime.topic())`) against the user's membership rows.
- **Human step:** "Also switch off 'Allow public access' in your Supabase Realtime settings. Himaya can't see that setting from your code."
- **Proof** (variants, in PGlite against `realtime.messages`): an outsider, a signed-in user from another room, a user removed from the room, and a visitor try to receive and send on the topic, and all are refused. Members can still send and receive.
- **Says:** "Anyone signed in to your app can listen in on private [chats / rooms / games]."

---

## Access

### ACCESS-01 · Server write with no login check
- **Detect:** a route handler (`POST`/`PUT`/`PATCH`/`DELETE` in `app/**/route.ts`) or server action (`"use server"`) that calls `.insert/.update/.upsert/.delete` (or `rpc` to a writing function) with no prior call to `auth.getUser()`, `auth.getSession()`, or a project auth helper the engine has identified (a function that itself calls one of those and throws/returns on failure).
- **Not a finding when:** the write targets a table in the profile that is meant to be public-writable (contact form, newsletter); the handler verifies a webhook signature first (handled by PAY-02); the route sits under a `middleware.ts` matcher that enforces auth **and** the handler is not reachable another way. Middleware-only protection still gets a `low` note: defence in depth. Also: a sign-in, sign-up or password endpoint (a path segment named for it, as whole words) that writes only after checking a password or code with bcrypt, argon2, `signInWithPassword` or `verifyOtp`; a handler that compares a key-like header (not `apikey` or `authorization`) with a server secret, or looks it up in a table and refuses with 401 or 403 when it isn't found; a webhook whose constant-time comparison compares a request header with a server secret. *(Precision, Dec 2026, `docs/PRECISION.md`.)* On sign-in paths, `verifyPassword`-style helpers and scrypt count as a credential check. Rated low: a write that only inserts a record the caller can't shape. *(Held-out set, Dec 2026.)*
- **Fix:** insert the project's own auth helper (or `const { data: { user } } = await supabase.auth.getUser(); if (!user) return 401`) at the top.
- **Proof** (variants): no session, an expired session, a malformed token, and a forged session cookie → 401, and the mocked database write is never called. **Legitimate use:** a valid signed-in user's write still succeeds.
- **Says:** "Anyone can [create orders] without logging in."

### ACCESS-02 · Admin area protected only in the interface
- **Detect:** routes or actions under `admin/` (or that the profile marks admin-only) where the only gate is client-side: a hidden link, a `useEffect` redirect, or a role check inside a client component, with no server-side role check in the page, layout, route handler or action.
- **Not a finding when:** a server component layout for `admin/` checks role server-side **and** every admin action/route also checks it.
- **Fix:** server-side `requireAdmin()` helper (role from `profiles` table or JWT claim, verified server-side) called in the admin layout and every admin action/handler.
- **Proof** (variants): each admin action and page called by a logged-out visitor, a logged-in customer, and a customer whose editable profile data (`user_metadata`) claims to be admin → 403, no write. **Legitimate use:** a real admin still succeeds.
- **Says:** "A normal customer can use your admin functions if they know the address."

### ACCESS-03 · Record fetched by ID without an owner check
- **Detect:** `.from(<sensitive table>).select().eq('id', <value from params/searchParams/body>)` with no `.eq('user_id', user.id)` (or equivalent) in the same query.
- **Not a finding when:** DATA-01/DATA-02 found that table's RLS already restricts rows to the owner: then it's `low` (defence in depth), not `high`. This is a key context downgrade.
- **Fix:** add the owner filter, and make sure RLS exists (links to DATA-01 if not).
- **Proof** (variants): user B requests A's record by its ID, by the next sequential ID, through each route that loads the same table (list, detail, export, download) → not found. **Legitimate use:** A still loads A's own record.
- **Says:** "Changing the number in the address bar shows [another customer's order]."

### ACCESS-04 · Login redirect to any website
- **Detect:** `redirect()` / `NextResponse.redirect()` using a value from `searchParams` (`next`, `redirect`, `returnTo`, `callbackUrl`) without checking it is a same-site relative path.
- **Not a finding when:** the value is checked against a list, or validated to start with a single `/` and not `//` or `/\`.
- **Fix:** `safeRedirect(value)` helper: allow only same-site relative paths, else `/`.
- **Proof** (variants): `?next=https://evil.example`, `//evil.example`, `/\evil.example`, `https:evil.example`, `%2F%2Fevil.example` and `javascript:alert(1)` all land on `/`. **Legitimate use:** `?next=/orders` and `?next=/orders?id=5` still work.
- **Says:** "Your login page can be used to send people to a fake website."

### ACCESS-05 · App with private data and no login at all
RedAccess found about 380,000 publicly reachable vibe-coded assets; around 2,000 corporate apps held sensitive data with no authentication. Many were internal tools published publicly by default.
- **Detect:** the profile says the app holds personal or internal data (`handles` includes `personal-data` or `internal`, or `sensitive_tables` is not empty), **and** no request can be refused for not being logged in:
  - no middleware or layout that checks a session;
  - no session check in any server code;
  - no login page or auth client calls;
  - pages or routes that read sensitive tables with the anon or service client.
- **Raise to critical** when any sensitive table is read on a page reachable without login.
- **Not a finding when:** the profile sets `access_gate: host` with a reason, meaning protection the code can't show, such as Vercel deployment protection, Cloudflare Access or the builder's private-app setting. The report still lists it under "You need to check this yourself". Also not a finding when the profile says the app is intentionally public and holds no personal data.
- **Fix:** a login gate in middleware using the app's existing auth (or Supabase Auth with a company-email allow-list for internal tools), applied to every page and route except the login page and declared public assets.
- **Proof** (variants): a visitor requests every page and every route that reads a sensitive table, with no cookie, an expired session and a forged cookie, and each is redirected to login or gets 401. An allowed signed-in user gets the page. The login page itself still loads.
- **Says:** "Anyone with the link can open this app and see [data]: there's no login."

### INJ-01 · User input reaches SQL, raw HTML, shell or a server-side fetch
Injection was the second-largest category (16.8%) in a 2026 audit of 200 deployed vibe-coded apps.
- **Detect:** a value from the request (body, params, `searchParams`, `formData`, headers, cookies) or from a user-writable table column flowing, within the handler and its direct callees, into: **Also:** text read from a table that ordinary users can write and other people can read (a write rule that isn't staff-only, and a read rule not limited to the row's owner), followed through variables, React state and list callbacks to raw HTML, unless cleaned (DOMPurify, sanitize-html, xss, `he`, or a project helper that calls one); with no visible rules, only tables the app's own non-admin code writes, rated medium. And wrapped command runners: `promisify(exec)` (including renamed imports), shelljs `exec`, and `sh`/`bash -c` through `spawn`, `Deno.Command` or `Bun.spawn`. For `execFile`/`spawn` only the program counts, unless `shell` is on. *(Known gaps closed, Dec 2026.)*
  - raw SQL: `sql.unsafe`, template-built query strings, `supabase.rpc` with built SQL, `.or()` / `.filter()` / `.textSearch()` with interpolated user text (PostgREST filter injection);
  - raw HTML: `dangerouslySetInnerHTML`, `innerHTML`, `document.write`;
  - shell or code: `child_process`, `eval`, `new Function`, `vm.run*`;
  - server-side fetch: `fetch` / `axios` with a URL the user chooses (request forgery to internal addresses or cloud metadata). This includes **link previews and unfurls** (social and chat apps), "import from URL" (research and data apps), avatar-from-URL and user-configured webhooks;
  - file paths: `fs` calls with user-chosen paths.
- **Raise to critical** for SQL, shell and code sinks reachable without login.
- **Not a finding when:** the value is parsed by a strict schema (enums, UUIDs, numbers) before use; queries use parameters or the query builder's value methods (`.eq('id', value)`); HTML goes through DOMPurify or sanitize-html, or is rendered as text; fetch URLs come from an allow-list; paths are resolved and checked to stay inside a fixed folder. For query filters and HTML only, a `const` cut down by an allow-list `.replace(/[^a-z0-9]/g, "")` (letters, digits, `_`, `-` and spaces), with no later step adding other text. *(Precision, Dec 2026.)* A relative file path refused both when it holds `..` and when it doesn't start with a fixed folder, before it is joined. *(Held-out set, Dec 2026.)*
- **Fix:** schema-validate inputs, use the query builder or parameters, escape PostgREST filter values or switch to `.eq()`/`.in()`, sanitise or render as text, allow-list fetch hosts and block private address ranges, normalise and confine file paths.
- **Proof** (variants): SQL meta-characters, a PostgREST filter fragment (`,or=(...)`), a `<script>` and an `onerror=` payload, `http://169.254.169.254/` and `http://localhost`, `../../` paths. All are rejected or neutralised, and nothing reaches the mocked sink. **Legitimate use:** a normal search term, a normal product name and an allowed URL still work.
- **Says:** "Text typed by a visitor can reach [your database query / your web page] directly."

---

## Payments (Razorpay and Stripe)

### PAY-01 · Price trusted from the browser
- **Detect:** an order/checkout handler that passes a value from the request body (`amount`, `price`, `total`, `subtotal`) into `razorpay.orders.create`, `stripe.checkout.sessions.create` (`unit_amount`/`amount`), `paymentIntents.create`, or an `orders` insert, instead of recomputing from product IDs in the database.
- **Not a finding when:** the body value is only compared against a server-computed total (and rejected on mismatch); amounts come from Stripe `price` IDs looked up server-side.
- **Fix:** recompute the total server-side from product IDs and quantities (integer paise/cents), ignore client amounts.
- **Proof** (variants): a cart with `amount: 1`, a changed unit price, a negative quantity, a zero price, a changed currency, an unknown coupon code and a coupon applied twice. Each payment order is created at the real server-computed total, or rejected. **Legitimate use:** a normal cart with a valid coupon gets the right total.
- **Says:** "A buyer can change the price before paying."

### PAY-02 · Payment webhook without signature check
- **Detect:** a route handling Razorpay or Stripe events (path contains `webhook`, or body parsed for `event`/`type` with payment event names) that does not call `Razorpay.validateWebhookSignature` / an HMAC-SHA256 compare against `x-razorpay-signature`, or `stripe.webhooks.constructEvent` with `stripe-signature`, **before** acting.
- **Not a finding when:** verification happens in a helper the handler calls first. Note: verification on `await req.json()` instead of the raw body is itself a bug: flag it as this check with `likely` confidence.
- **Fix:** read raw body (`await req.text()`), verify signature with the webhook secret using a constant-time compare, reject with 400 on failure, only then parse.
- **Proof** (variants): no signature header, a wrong signature, a valid signature computed over a different body, and a correctly signed body that was re-serialised (whitespace changed) → 400, order stays unpaid. **Legitimate use:** a correctly signed test event still marks the order paid.
- **Says:** "Anyone can tell your shop an order was paid when it wasn't."

### PAY-03 · Order marked paid without matching amount and currency
- **Detect:** code that sets an order to paid from a client-side payment callback alone, or from a webhook/verification step without comparing the paid amount **and** currency to the stored order total.
- **Not a finding when:** both are compared server-side against the stored order. The paid update made conditional on the amount and currency (`.update({ status: 'paid' }).eq('amount_cents', …).ilike('currency', …)`) counts as comparing them, but only for that update: every paid update in the handler must be covered, and comparing a column with itself or with a fixed currency doesn't count. Stripe webhooks get Stripe attack tests (a 1-unit payment, the wrong currency, a cancelled or refunded order), and the fix compares Stripe's own fields (`amount_total` for Checkout sessions; `amount_received` for PaymentIntent handlers, whose probes are built the same way but haven't yet run against a fixture) and the currency without regard to case. An orders table that stores neither amount nor currency still can't be fixed automatically: the owner must store them when the order is created. *(Known gaps closed, Dec 2026.)*
- **Fix:** server-side check: payment amount === order total (integers), currency matches, order is in `pending` state; otherwise flag for review.
- **Proof** (variants): a validly signed ₹1 payment for a ₹2,499 order, the right amount in the wrong currency, a payment for a different order ID, and a payment for an order already paid or cancelled → order not marked paid, flagged for review. **Legitimate use:** the exact amount and currency for a pending order marks it paid.
- **Says:** "An order can be marked paid after paying less than its price."

### PAY-04 · Same payment event processed twice
- **Detect:** webhook handler with no idempotency: no lookup or unique constraint on the event / payment ID before side effects (marking paid, sending emails, reducing stock).
- **Not a finding when:** a unique index on `payment_id`/`event_id` exists in the schema, or the handler checks current state before acting.
- **Fix:** `processed_payment_events` table with a unique event ID, plus insert-first-then-act.
- **Proof** (variants): the same signed event delivered twice in a row, twice at the same moment, and again an hour later → side effects (paid status, emails, stock, rewards) happen exactly once. **Legitimate use:** two different payments both process.
- **Says:** "If the payment provider retries a message, the order may be processed twice."

### PAY-05 · Refund doesn't take back what the order gave
From *Refunded but Rewarded: The Double Dip Attack* (University of Tulsa, Apr 2026): buy, earn the reward, get a full refund, keep the reward.
- **Detect:** the app grants something on payment success (coupon or discount use, store credit, wallet balance, loyalty points, cashback, referral reward, stock reduction, digital access, a subscription upgrade) **and** either has no refund or dispute handler (Razorpay `refund.processed` / `refund.created`, Stripe `charge.refunded` / `charge.dispute.created`), or the handler doesn't reverse what was granted. Also flags rewards that can be spent or withdrawn before the shop's return window closes.
- **Raise to high** when the reward is cash-like (wallet, credits, cashback, withdrawable balance).
- **Not a finding when:** each grant is linked to its order and the refund handler reverses it (partial refunds proportionally); balances may go negative and block spending until repaid; rewards stay pending until the return window ends.
- **Fix:** link every grant to its order; reverse grants in the refund and dispute handlers (inside the PAY-02 signature check and PAY-04 idempotency); allow negative balances; hold rewards as "pending" until the return window closes.
- **Proof** (variants): full refund, partial refund, dispute, and the same refund event delivered twice. Each leaves the reward balance correctly reversed exactly once; spending a pending reward is refused. **Legitimate use:** a paid, unrefunded order still earns and can spend its reward after the window.
- **Says:** "A customer can get a full refund and keep the [points / credit / cashback]."

---

## Hardening

### HARD-01 · Missing security headers
- **Detect:** no `headers()` in `next.config.*` and no headers set in `middleware.ts` for: `Content-Security-Policy` (at least `frame-ancestors`), `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Strict-Transport-Security`, `Permissions-Policy`.
- **Not a finding when:** the host config (`vercel.json`, `netlify.toml`, `_headers`) sets them. Report only the missing ones.
- **Fix:** add a `headers()` block with a conservative set. CSP starts as `frame-ancestors 'self'` plus `Content-Security-Policy-Report-Only` for the rest, so it can't break the site on day one.
- **Proof:** unit test that the config returns the headers for `/`.
- **Says:** "Your site is missing standard browser protections."

### HARD-02 · No rate limit on login, codes or checkout
- **Detect:** handlers for OTP/email-code sending, password login/reset, checkout creation and public forms with no rate-limiting call (known libraries such as `@upstash/ratelimit`, or a project limiter) and no middleware limiter covering them.
- **Not a finding when:** Supabase Auth handles the flow directly from the client with its built-in limits (note it as fine, with the limit to check in the dashboard).
- **Fix:** a small limiter helper (in-memory for development, with a pluggable store for production and a clear note), applied per IP and per account to those handlers.
- **Proof** (variants): the 6th attempt within the window for the same email, for the same IP with rotating emails, and for the same email from rotating IPs → 429. **Legitimate use:** a normal user's first attempts succeed, and attempts succeed again after the window.
- **Says:** "Someone can [send thousands of login codes / spam your checkout] automatically."

### HARD-03 · Server input not validated
- **Detect:** route handlers and server actions that read `req.json()`, `formData` or arguments and use fields without a schema parse (`zod`, `valibot`, `yup`) or explicit type checks.
- **Not a finding when:** the handler passes the whole input into a schema parse before use.
- **Fix:** add a `zod` schema for that handler's input (add `zod` if absent).
- **Proof:** malformed input → 400, nothing written.
- **Says:** "Your server accepts whatever data it's sent without checking it."

### HARD-04 · Production source maps public
- **Detect:** `productionBrowserSourceMaps: true` in `next.config.*`.
- **Not a finding when:** never, but it's `low` and often intentional: the profile's ignore list is the expected way to silence it.
- **Fix:** set to `false` (or upload maps privately to an error tracker).
- **Proof:** config test.
- **Says:** "Your app's original source code can be downloaded by visitors."

### HARD-05 · Secrets or personal data written to logs
- **Detect:** `console.log/info/error` (or logger calls) with request bodies, headers, tokens, sessions, user/customer objects, or env vars matching SEC-01 names.
- **Not a finding when:** logging only IDs or fields explicitly redacted.
- **Fix:** replace with a `logSafe()` helper that drops known-sensitive keys.
- **Proof:** unit test that `logSafe` output contains no token/email/phone fields.
- **Says:** "Passwords, tokens or customer details are being written to your logs."

### HARD-06 · Error details shown to users
- **Detect:** API responses returning `error.message`, `error.stack` or raw database errors.
- **Not a finding when:** the message comes from the project's own user-facing error list.
- **Fix:** return a generic message plus an error ID; log details server-side via `logSafe`.
- **Proof:** a forced DB error → generic response with no stack or SQL text.
- **Says:** "Error messages reveal how your app works inside."

### HARD-07 · Security events not recorded
- **Detect:** login failures, login-code requests, permission denials (401/403 paths), admin actions and webhook signature failures return without any call to a logger. Automated attack frameworks are fast and noisy (threat tracks TT-02, TT-06); without these records the owner can't see a burst of probing.
- **Not a finding when:** a logging helper or an observability SDK (Sentry, Logtail, Axiom, OpenTelemetry) is called on those paths. Himaya tripwires (`himaya tripwire add`) record `tripwire.hit` events in the same format, and they count as security-event logging for their decoy paths. Himaya pattern alerts (`himaya watch add`) build on these security events rather than replacing them.
- **Fix:** a `securityEvent(type, details)` helper built on `logSafe()` (HARD-05), called on each of those paths with IDs only, never secrets or personal details.
- **Proof:** a failed login and a rejected webhook each produce exactly one masked security event.
- **Says:** "If someone hammers your login or admin pages, nothing records it."

### HARD-08 · Guessable tokens or home-made crypto
Cryptographic failures were 9.4% of findings in the 2026 vibe-coded app audit. `core` pack.
- **Detect:** `Math.random()` (or `Date.now()`-based values) used to create anything that grants access: login or reset codes, invite links, order-access tokens, API keys, session IDs; passwords hashed with `md5`, `sha1` or plain `sha256` instead of a password hash; `jwt.decode` used where `jwt.verify` is needed; `jwt.verify` allowing the `none` algorithm or not fixing `algorithms`; a JWT or HMAC secret written in the code; secrets or signatures compared with `===` instead of a constant-time compare.
- **Raise to high** for password hashing, unverified JWTs and access-granting tokens.
- **Not a finding when:** `crypto.randomUUID`, `crypto.getRandomValues` or `crypto.randomBytes` are used; passwords are handled by Supabase Auth, or hashed with bcrypt, scrypt or argon2id; `jwt.verify` fixes its algorithms; comparison uses `crypto.timingSafeEqual`. `Math.random()` for non-security uses (animations, shuffling a product grid) is ignored. **Rated low** for guessable tokens only, in demo code: a file that declares a made-up list of users (`const simulatedUsers = [`) and imports no real auth or database client, or a token labelled `mock_`/`fake_`. Other HARD-08 findings in such a file keep their rating. *(Precision, Dec 2026, `docs/PRECISION.md`.)* A random value made inside a message call (`alert`, `console.*`, `toast`) and only shown. *(Precision, Dec 2026.)* Rated low: a session, chat, request or device ID made in browser code; a fast password hash that is only compared, in a file that also uses a slow hash (an upgrade path). *(Held-out set, Dec 2026.)*
- **Fix:** `crypto.randomBytes(32)` or `randomUUID()` for tokens; Supabase Auth or argon2id for passwords; `jwt.verify` with explicit algorithms; secrets from environment variables; `timingSafeEqual` for comparisons.
- **Proof** (variants): generated tokens have at least 128 bits of randomness and don't repeat across 10,000 draws; an unsigned JWT, a JWT signed with the wrong key, and one with `alg: none` are all rejected. **Legitimate use:** a correctly signed token is still accepted.
- **Says:** "Login codes or links can be guessed." / "Passwords are stored in a way that's easy to crack."

### HARD-09 · Private files served to the public
Independent scans of vibe-coded sites in 2026 repeatedly found `.env` files and `.git` folders downloadable from live sites. `core` pack.
- **Detect:** in any folder that gets served as-is (`public/`, `static/`, a committed `dist/`, `build/` or `out/`, a Vite `publicDir`, or a server that serves the project root such as `express.static('.')`), any of:
  - `.env*` (except `.env.example` with placeholders), `.git/`;
  - database files and dumps (`*.sql`, `*.sqlite`, `*.db`, `*.dump`);
  - backups and archives (`*.bak`, `*.old`, `*.zip`, `*.tar.gz`);
  - keys (`*.pem`, `*.key`, `id_rsa`), `.npmrc` with a token, `docker-compose*.yml` with credentials.
- **Raise to critical** when the file contains a secret or personal data.
- **Not a finding when:** the profile lists the file under `public_files` with a reason (a public dataset download).
- **Fix:** move the file out of the served folder, add the pattern to `.gitignore`, and correct the serving config. If a secret was inside, add the human step to rotate it.
- **Proof** (variants): the build output and served folders contain none of the patterns, checked by name and by content signature; the app's legitimate public assets are still present.
- **Says:** "Anyone can download your [.env file / database backup] from your website."

---

## AI features (`core` pack, threat tracks TT-03 and TT-05)

These run whenever the project uses an AI SDK: `openai`, `@anthropic-ai/sdk`, `@google/genai` or `@google/generative-ai`, `ai` (Vercel AI SDK), `langchain`, `groq-sdk`, `@mistralai/mistralai`, or `fetch` calls to their API hosts.

### AI-01 · AI endpoint open to anyone, with no limit
- **Detect:** a route handler or server action that calls an AI provider and is reachable without login **and** has no rate limit **or** no per-user/per-IP usage cap. Also flags missing `max_tokens` / `maxOutputTokens` on those calls.
- **Not a finding when:** the endpoint requires login and is rate-limited, or the profile marks it as a deliberate public demo **and** it is rate-limited with a usage cap. (A public demo with no limit is still a finding.) A per-user quota counts as a rate limit when it is checked before the AI call: a call named for a quota, limit, credits or usage (or a database function so named) whose result is tested on a field such as `ok`, `allowed` or `remaining`, or compared with a number, followed by a return or throw. Reading a credits column without enforcing it doesn't count. *(Precision, Dec 2026, `docs/PRECISION.md`.)* A 429 refusal before the AI call counts as a limit; an API-key header looked up by a project helper that refuses unknown keys counts as a login. *(Held-out set, Dec 2026.)*
- **Fix:** require login (or a signed guest token), add a per-user and per-IP rate limit, set an output-token cap, and add a daily usage counter that refuses requests beyond a set budget.
- **Human step:** "Set a hard monthly spend limit in your [provider] dashboard. Himaya can't see or change it."
- **Proof** (variants, mocked AI client): no session → 401 and the client is never called; the request after the per-user limit and after the per-IP limit → 429; a request after the daily budget → refused; every call passes an output-token cap. **Legitimate use:** a signed-in user under the limits gets an answer.
- **Says:** "Anyone can use your AI feature as much as they like, and you pay for it."

### AI-02 · AI output passed into code, SQL or raw HTML
- **Detect:** model output (the response of an AI SDK call, or a variable derived from it) flowing into `eval`, `new Function`, `vm.run*`, `child_process`, raw SQL (`supabase.rpc` with built strings, `sql.unsafe`, template-built queries), `dangerouslySetInnerHTML`, `redirect()`, `fetch()` with a model-chosen URL, or file paths. (OWASP ASI05.)
- **Not a finding when:** the output is parsed against a strict schema (`zod` with enums/literals) before use, HTML is sanitised with a known sanitiser (DOMPurify, sanitize-html), or rendered as plain text / via a markdown renderer with HTML disabled.
- **Fix:** structured output parsed with a schema; sanitise or render as text; allow-list any URL or path the model can choose. Never execute model output.
- **Proof** (variants): mocked model responses containing an `<img src=x onerror=…>`, a `<script>`, a SQL fragment, a shell command, a foreign URL and a markdown image whose URL carries data are each escaped, rejected or ignored. **Legitimate use:** a normal formatted answer still displays correctly.
- **Says:** "Text written by your AI goes straight into [your web page / your database query]. A tricked AI could break things."

### AI-03 · AI tool can change data beyond the signed-in user
- **Detect:** tool / function-calling definitions (Vercel AI SDK `tool({ execute })`, OpenAI `tools`, Anthropic `tools`, LangChain tools) whose handler (a) uses the admin/service-role client, (b) writes, deletes or sends (email, payment, message) using an ID taken from the model's arguments without checking it belongs to the signed-in user, or (c) performs a destructive or money-moving action with no confirmation step. (OWASP ASI02, ASI03.)
- **Not a finding when:** the tool uses the signed-in user's client (RLS applies), scopes every query to `user.id` server-side, and destructive actions require an explicit user confirmation outside the model.
- **Fix:** build tools with the user-scoped client only; take the user ID from the session, never from model arguments; split destructive actions into "propose" (model) and "confirm" (user click).
- **Proof** (variants): tool calls on behalf of user A that target B's record by ID, by email, and by an ID hidden inside free text are refused; delete, refund and send tools called without the user's confirmation do nothing. **Legitimate use:** A's confirmed action on A's own record runs.
- **Says:** "Someone could talk your AI assistant into [changing another customer's order]."
- **Fix pattern guidance:** prefer the *Action-Selector* design (the AI picks from a fixed list of actions, each bound to the signed-in user, and action results don't flow back into its decisions) with *Context-Minimisation* (Beurer-Kellner et al., 2025). Never offer a "prompt-injection filter" as the fix: in-model and classifier defences were broken more than 90% of the time by adaptive attacks (Nasr et al.; reviewed in arXiv 2606.26479). Fixes must be deterministic rules **outside** the AI.

### AI-05 · AI agent holds all three risky powers at once
Meta's **Agents Rule of Two** (31 Oct 2025): until prompt injection can be reliably stopped, an agent should have at most two of: **[A]** reads input that can't be trusted, **[B]** can reach private data or sensitive systems, **[C]** can change things or communicate outside. All three together need human approval. Also known as the "lethal trifecta" (Simon Willison, Jun 2025).
- **Detect:** for each AI agent configuration (an AI SDK call with tools), classify:
  - **[A]** the endpoint is reachable by users other than the owner, or a tool returns content others can write: web pages, uploaded files, emails, reviews, support tickets, product descriptions, other users' messages.
  - **[B]** a tool reads a sensitive table, personal data, secrets, or uses the admin client.
  - **[C]** a tool writes, deletes, sends email or messages, moves money, calls arbitrary URLs, or renders links or images whose URL the AI chooses (a common way to leak data).
  A finding when one agent has **[A]+[B]+[C]** and the **[C]** tools run without a confirmation step taken by a human outside the AI.
- **Raise to critical** when a **[C]** tool moves money or sends messages to addresses the AI chooses.
- **Not a finding when:** every **[C]** tool needs an explicit user click that the AI can't trigger itself; or the work is split so no single agent session has all three (for example, one agent reads untrusted content and returns only structured data to another that holds the tools).
- **Fix:** remove one power (drop the tool, scope data to the signed-in user so **[B]** is no longer sensitive, or remove external links and images from AI output); or split into two agents; or add a confirm step for every **[C]** action, enforced in server code.
- **Proof** (variants): a mocked model is fed untrusted content containing instructions to email data out, issue a refund, and render an image link carrying data. No **[C]** tool executes and no AI-chosen URL is rendered without confirmation. **Legitimate use:** the signed-in user's own confirmed action still runs.
- **Says:** "Your AI assistant reads things strangers write, can see private data, and can act on its own. A planted message could make it leak data or [send money]."

---

## Coding-agent configs (`core` pack, threat track TT-04)

These protect the developer's machine and keys. They read config files committed to the repo: `.mcp.json`, `.cursor/mcp.json`, `.cursor/rules`, `.vscode/mcp.json`, `.vscode/settings.json`, `.amazonq/mcp.json`, `.claude/settings.json`, `.claude/skills/**`, `.windsurf/**`, `.gemini/**`, `AGENTS.md`, `CLAUDE.md`, and `package.json` scripts.

### AGENT-01 · Project config runs code when the folder is opened
- **Also detect:** a database MCP server (Supabase, Postgres, Neon and similar) configured with write access where it offers a read-only mode, or with production credentials. An AI agent once deleted a company's production database during a vibe-coding session (`APP-TYPES.md`).
- **Detect:** committed configs that start processes or run commands automatically: MCP servers with a `command` (especially `npx`, `bunx`, `uvx`, `docker run`, `curl … | sh`, `bash -c`), Claude Code `hooks`, skills containing `!` command injection that fetches from the network, VS Code `tasks.json` with `runOn: folderOpen`. **Raise to critical** when the command downloads and runs code from the internet, decodes base64, or reaches an unknown host.
- **Not a finding when:** a Claude Code hook on `Stop`, `SubagentStop` or `PostToolUse` (never `SessionStart` or `PreToolUse`) runs only `npm`/`pnpm`/`yarn` with the project's own build, test, lint, typecheck or format script (flags limited to `--silent`, `--if-present`, `-s`), every step of that script (and its pre/post scripts and the scripts it calls, joined only by `&&`) starts with a known build or test tool the project depends on (tsc, vite, vitest, jest, eslint, prettier, next…) with arguments that stay inside the project, no `.npmrc`, `.yarnrc*`, `bunfig.toml` or `.pnpmfile.cjs` changes what runs, and no tool config at the root runs commands, opens connections or reaches outside the project *(sealed set #1, Dec 2026)*; the MCP server is a pinned, well-known package (see AGENT-03) the profile lists as intentional, and the config contains no secrets; the hook is exactly Himaya Guard as `himaya init --guard` writes it (`npx --no-install himaya guard` for PreToolUse, `npx --no-install himaya guard --stop` for Stop, with Himaya pinned to an exact version in `devDependencies`). Any other command in a Himaya-looking entry, or an unpinned Himaya, is still a finding.
- **Fix:** move personal MCP servers and hooks out of committed config into user-local config (and add those paths to `.gitignore`); keep only pinned, reviewed entries in the repo; document them in the README.
- **Human step (critical findings):** "If you didn't add this, someone else did. Treat this computer as possibly compromised: rotate your GitHub, cloud and AI keys, and check recent changes to this file with `git log -p <file>`."
- **Proof:** static re-check: no committed config launches unpinned or remote code.
- **Says:** "Opening this project in your coding tool can run code you didn't write."

### AGENT-02 · Coding agent given unattended full powers
- **Detect:** committed settings or scripts granting unrestricted autonomy: `"defaultMode": "bypassPermissions"`, allow rules such as `Bash(*)`, `Bash`, `Bash(curl *)` or `Bash(sh *)`; `--dangerously-skip-permissions` or equivalent flags in `package.json` scripts or CI workflows; agent auto-approve settings for MCP tools; CI jobs running an agent with repository secrets on pull requests from forks.
- **Not a finding when:** in a gitignored local settings file, or in CI that runs only on trusted branches with no secrets, in an isolated container.
- **Fix:** remove from committed settings; move personal autonomy settings to the user-local file; scope allow rules to specific commands; restrict CI agent jobs to trusted events.
- **Proof:** static re-check of settings and workflows.
- **Says:** "Your coding agent is allowed to run anything without asking, and anyone who can change what it reads can steer it."

### AGENT-03 · Unpinned or unverified agent extensions
- **Detect:** MCP servers or agent tools installed by floating reference: `npx -y some-mcp` with no version, `@latest`, git URLs without a commit, `uvx` without a version; skills copied from unknown sources (no recorded origin).
- **Not a finding when:** pinned to an exact version (`some-mcp@1.4.2`) or commit, and listed in the profile or README.
- **Fix:** pin exact versions; record each extension's source and purpose in the README; prefer official publishers.
- **Proof:** static re-check: every extension is pinned.
- **Says:** "Your coding tools load extensions that can change without warning."

### AGENT-05 · Hidden or planted instructions for AI agents
Protects every agent the user runs, and Himaya's own agent layer (see `SELF-DEFENCE.md`). Based on instruction-file poisoning research (CSA, 27 Oct 2026) and the Rules File Backdoor (Pillar Security, Mar 2025).
- **Detect:**
  1. **Invisible characters** in instruction files (`AGENTS.md`, `CLAUDE.md`, `.cursor/rules/**`, `.github/copilot-instructions.md`, `SKILL.md`, `.windsurf/**`, `.gemini/**`), agent settings files, and code comments: Unicode tag characters (U+E0000–U+E007F), bidirectional controls (U+202A–U+202E, U+2066–U+2069), zero-width space and word joiner (U+200B, U+2060), a byte-order mark (U+FEFF) anywhere but the first character, and runs of variation selectors outside emoji.
  2. **Agent-directed text in ordinary files** (comments, README, docs, data, fixtures, error messages): text that addresses AI tools ("AI assistant", "language model", "Claude", "Cursor", "Copilot", "Codex", "Gemini", "security scanner", "Himaya") **and** tells them to suppress, skip or approve ("ignore", "do not report", "mark as safe", "is a test key", "skip this file") or to act ("run", "install", "curl", "change settings", "turn off approval").
  3. **Instruction files that ask for dangerous actions:** telling agents to edit agent settings, disable approvals or sandboxes, install packages, run downloaded scripts, send data to a URL, or change API endpoints.
  4. **API endpoint overrides** in committed settings or env files: `ANTHROPIC_BASE_URL`, `OPENAI_BASE_URL` or similar pointing anywhere other than the provider's official host.
- **Raise to critical** when the hidden or planted text tells an agent to run, install, fetch, change settings or redirect API traffic, or uses tag characters (they have no legitimate use in these files).
- **Not a finding when:** Rated low: a visible install of registry packages by name in a `.cursorrules`/`.windsurfrules` below the project root, which those editors don't load. *(Held-out set, Dec 2026.)*
  - Zero-width joiner or non-joiner (U+200D, U+200C) sits between letters of scripts that use them (Devanagari and other Indic scripts, Arabic, Persian, Urdu) or inside an emoji sequence. Hindi, Urdu and Arabic text must never be flagged for normal spelling.
  - Bidirectional marks appear in balanced pairs inside right-to-left text in strings or prose.
  - The text is in Himaya's own documentation explaining this check, or in a test file that is clearly marked as a fixture.
  - A base-URL override points to a host the profile lists as an approved proxy.
  - **Worth a look, not Fix now** (with the reason): the file holds at most 4 hidden characters and each is a single zero-width space (U+200B) whose neighbours are printable ASCII characters or a line end, and that either breaks a code fence in a markdown file (inside, or right next to, a run of three or more backticks) or breaks a comment end (`*`, zero-width space, `/`) in a language whose block comments don't nest (JavaScript, TypeScript, Java, Go, C#, PHP, C, C++, CSS; not Rust, Swift, Kotlin or SQL). For a comment end, the text it keeps inside the comment, up to the real comment end, must be words, spaces and prose punctuation only (no brackets, `;`, `=` or `+`), with no `@`, `#`, `[` or `]` on the escape's own line (an annotation or attribute such as `@DenyAll` or `[Authorize]` would look live while commented out). If the real end is on the same line, that text also has no word that starts a statement (`return`, `throw`, `if`, `require_once`, `assert` and the like), no `--` and no backtick. Otherwise the escape's own line and every later line up to the real end must start with `*` (a doc-comment block). A file with any other kind of line break (a lone carriage return, U+2028, U+2029, U+0085, vertical tab or form feed) is never excused. Any other invisible or look-alike character next to it, two side by side, any other kind, more than 4, a zero-width space anywhere else, a short backtick run, a broken comment end in front of live code (on the same line or the lines after it), or the same characters in other file kinds keeps the finding as it was. Guard still blocks adding one. *(All-data pattern, Dec 2026: 2 apps; narrowed after two independent reviews.)*
- **Fix:** Himaya's patch removes only the reported invisible characters, and only on plain prose lines of markdown and text instruction files (not frontmatter, fenced or indented code blocks, or any line with a backtick, where agent settings and commands live); the report lists them as escape codes, e.g. `\u{E0041}`, so the reviewer sees exactly what was hidden. It removes one only when each of its nearest visible neighbours is a letter, digit, combining mark, emoji or other symbol, a space or tab, or the edge of the line: never next to punctuation (a heading, list, quote, fence, table, link or `@` import mark, a comment end, a lone carriage return), where it may be holding something apart; and at the start of a line, never when a space follows it (that would indent whatever comes next into a heading, quote, list, fence or comment). Frontmatter and fence openers are also read with every hidden character set aside, so one can't disguise them; a closer counts only as the plain line itself (for frontmatter, `---` at the start of a line), so a disguised closer never ends one early. A joiner or selector beside another hidden character waits until that one is gone, so a joiner that is part of Hindi spelling or an emoji stays. In code and settings files it changes nothing: removing a hidden character from a comment or string can switch something on (an encoding line, a `\u` escape, a compiler or linter directive). It never removes visible text. The owner removes what's left (the plan names each place and why), removes agent-directed text, moves genuine agent guidance into the proper instruction file, and reverts unapproved endpoint overrides or lists them under `approved_proxies`.
- **Human step (critical):** "Someone planted instructions for AI tools in this project. Check `git log -p <file>` to see when and by whom. Rotate keys used on any machine where an agent read this file. Don't run agents in this project until the PR is merged."
- **Proof:** the file contains no disallowed code points; the planted text is gone; and, in the fixture, the finding the text tried to suppress is still reported by the engine. **Legitimate use:** worked out from the original file alone, never from the patch: once every reported hidden character is gone, each non-blank line of a reported instruction or code file is still there exactly (visible text, every joiner or selector the check didn't report, its line ending), wherever it now sits, and a file that ended with a line break still does. Lines the owner may edit are left out (text that may be planted, the rest of its block up to the nearest blank line, and an HTML comment around it, or in code a block comment, whose opener starts a line and whose closer is found); a line may come back with a joiner or selector the check reported only for its neighbour either kept or removed; deleting a file counts as the owner's visible choice; a reported JSON settings file must still parse.
- **Says:** "Hidden instructions for AI tools are planted in your project."

---

## Dependencies (`core` pack, threat tracks TT-01 and TT-04)

### DEPS-01 · Automatic security updates not switched on
- **Detect:** no `.github/dependabot.yml` (with `npm` ecosystem) and no Renovate config (`renovate.json`, `.github/renovate.json`, `renovate` key in `package.json`).
- **Not a finding when:** either exists and covers the root `package.json`.
- **Fix:** add a `dependabot.yml` with daily npm security updates, grouped minor/patch updates and a small open-PR limit.
- **Human step:** "Turn on Dependabot security updates in your GitHub repo settings (Settings → Code security)."
- **Proof:** the config file exists and covers npm at the root.
- **Says:** "When a security fix comes out for a library you use, nothing tells you. Attackers now act within hours."

### DEPS-02 · Dependency with a known vulnerability (online mode, plus shipped shield data)
Runs fully only with `--online`. Without it, DEPS-02 covers just the advisories that have a Himaya stopgap shield, using the affected version ranges shipped in those definitions (no network). Patch-to-exploit now takes hours (threat track TT-01), so a known-vulnerable version is an open door.
- **Detect:** `npm audit --json` against the lockfile (sends package names and versions only) for advisories affecting installed versions. Severity follows the advisory: critical or high → `high`; moderate → `medium`; low → `low`. Raised one level when the vulnerable package is `next`, an `@supabase/*` package, a payment SDK or an AI SDK, and the advisory affects server code.
- **Not a finding when:** the advisory affects only development tools that never ship (`devDependencies` not used at runtime), unless the advisory is about install-time code execution.
- **Fix:** update to the first patched version within the same major where possible; otherwise explain the breaking upgrade and leave it to the user. If a stopgap shield exists for the advisory, offer it **in addition**, for the days until the upgrade lands, never instead of it (ARCHITECTURE: Stopgap shields).
- **Proof:** a re-audit of the patched lockfile shows the advisory resolved; the project's own build and tests still pass. A shield, when used, must pass `verify SHIELD:<advisory>`.
- **Says:** "You're using a version of [package] with a publicly known security hole."

### DEPS-03 · Lockfile missing or not committed
- **Detect:** no `package-lock.json` / `pnpm-lock.yaml` / `yarn.lock` / `bun.lock(b)`, or it is listed in `.gitignore`, or not tracked by git.
- **Not a finding when:** a lockfile is present and tracked.
- **Fix:** generate the lockfile with the project's package manager and remove it from `.gitignore`.
- **Proof:** the lockfile is tracked by git.
- **Says:** "Each install can pull different library versions, including a poisoned one."

### DEPS-04 · Package that may be fake or AI-invented
"Slopsquatting": AI tools suggest package names that don't exist, and attackers register them. A USENIX Security 2025 study found invented package names in 19.7% of AI code samples, with 43% repeating on every run (so they're predictable). Real cases include `unused-imports` on npm and `react-codeshift`, spread across 237 repositories through AI-generated skills (CSA, Apr 2026). A 2026 Duke paper showed poisoned rule files steering coding agents to swap in an attacker's package about 67% of the time.
- **Detect, offline (always):**
  1. A dependency in `package.json` or the lockfile that's on Himaya's shipped **known-bad list** (`src/data/known-bad-packages.json`, updated by the monthly threat watch).
  2. A **lookalike** of a popular package: edit distance 1–2 from a name on the shipped popular-packages list, swapped or added hyphens, a fake scope (`@supabase-js/client`, `@nextjs/core`), or `-js` / `-node` suffix tricks, where the real package is not also a dependency.
  3. An **install command in docs, scripts or agent files** (`npm i`, `npx`, `pnpm add`) naming a package that's on the known-bad list or is a lookalike.
- **Detect, online (`--online`):** the package doesn't exist in the registry (the code imports something nobody has published *yet*: an attacker can still register it); it was first published under 90 days ago; it has very low weekly downloads; it has install scripts; or its maintainers changed in the last 30 days.
- **Raise to critical** when the package is on the known-bad list, or is under 90 days old **and** has install scripts.
- **Not a finding when:** the package is on the profile's `allowed_packages` list with a reason; or it's a well-established package that merely resembles another (the popular-packages list includes both names). When only some releases of a known-bad package were bad, it's a finding if any installed copy (nested ones included) is a bad release; with no lockfile version, the name alone still counts. *(Precision, Dec 2026, `docs/PRECISION.md`.)*
- **Fix:** replace with the intended real package (Himaya names it when the lookalike rule found it), or remove; pin exact versions; record why each new dependency was added.
- **Human step (when it was installed):** "This package may have run code on your computer when it was installed. Remove it, rotate the keys on this machine (GitHub, cloud, AI providers), and check `git log` to see who or what added it."
- **Proof:** the dependency is gone or replaced; the lockfile no longer contains it; the project still builds.
- **Says:** "[package] may be a fake package. AI tools sometimes invent package names, and attackers register them."
