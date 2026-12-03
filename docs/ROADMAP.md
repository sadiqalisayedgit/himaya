# Himaya — build roadmap

Work top to bottom. Milestones M4a–M4g build the **preview**: the promise checker, Himaya Guard, tripwires, the exposure time machine, the consequence diff and hunt mode on top of the secrets and data checks, ready to show in weeks rather than at the end. Each milestone is done only when every "Done when" line is true and lint, typecheck and tests pass. Tick the box, add a progress-log line, commit, and tell Sadiq in one or two plain-English sentences. Gates where you must stop and ask are marked 🔒.

---

## M0 · Project setup
- [x] Check Node 22 is installed (`node -v`). If not, install it with Homebrew. If Homebrew is missing, 🔒 stop: installing it needs Sadiq's Mac password.
- [x] `git init`, keep the existing `.gitignore`, `package.json` (name `himaya`, `bin`, `engines.node >=22`), TypeScript strict, ESLint, Prettier, Vitest, scripts: `build`, `lint`, `typecheck`, `test`.
- [x] Apache-2.0 `LICENSE`, `SECURITY.md` (report vulnerabilities via GitHub private vulnerability reporting), short `CONTRIBUTING.md`, `CHANGELOG.md`.
- [x] GitHub Actions workflow: lint, typecheck, test on push and PR.
- [x] `.claude/settings.local.json` holds this machine's build permissions and is gitignored. Don't commit agent permissions to this repo (Himaya's own AGENT-02 check would flag it).
- [x] **The build's done gate.** `scripts/stop-gate.ts`, compiled to `dist/scripts/stop-gate.js` by `npm run build`. The Stop hook already in `.claude/settings.local.json` runs it whenever you try to finish a turn:
  - It exits 0 if there's no `package.json` yet.
  - Otherwise it runs `npm run lint`, `npm run typecheck` and `npm test`. If any fail, it exits 2 with the failing command's last 20 lines, so you keep working.
  - When the exact same code already passed (a fingerprint of every file's bytes, the Node version and installed packages), it says so and doesn't re-run; anything it can't fingerprint safely runs everything. Checks that run out of time are reported as not verified, not as failing (DECISIONS, M13).
  - It keeps a count in `.claude/stop-gate-state.json` (gitignored). After three blocks in a row it exits 0 and prints "Stop gate gave up after 3 tries: the build is failing", so it can never trap the session. Any pass resets the count.
  - Before stopping at a 🔒 gate to ask Sadiq something, make the build pass (or commit nothing broken) first.
- [x] 🔒 GitHub: check `gh auth status`. If not logged in, ask Sadiq to approve `gh auth login` (one browser click). Create the repo **private** (`gh repo create himaya --private --source . --push`); this asks for approval.

**Done when:** `npm test` runs (even with zero tests), CI is green on GitHub, repo is private, and a deliberately failing test makes the stop gate block, then give up after three tries.

## M1 · Fixture apps
- [x] `fixtures/vulnerable-store/`: a small Next.js (App Router) + Supabase + Razorpay gift shop with **every** v0.1 weakness from `CHECKS.md` planted, except DATA-07 (in `social-app`) and ACCESS-05 and HARD-09 (in `internal-tool`), which need a different kind of app. Mark each with `// HIMAYA-FIXTURE: <CHECK-ID>` (SQL: `-- HIMAYA-FIXTURE: <CHECK-ID>`). Include `supabase/migrations/`, `himaya.md` (with `repo: private`), a contact form, an admin area, a Razorpay webhook (plus a Stripe variant for PAY-02), **guest checkout** (no login, so PAY-01 is publicly exposed), and an **AI shopping assistant**: a public `/api/assistant` route calling a mocked OpenAI client, a tool that edits orders using the admin client, a refund tool with no confirm step that also reads product reviews written by other customers (AI-05), and model output rendered with `dangerouslySetInnerHTML`. Also plant: a `profiles` table with `is_admin` and `credits` that owners can update (DATA-04); a `SECURITY DEFINER` function callable by **logged-in users only** (not anon) that returns all orders (DATA-05, so it stays at high and the expected ranking below holds); a multi-tenant `team_notes` table with a join-based policy and no tenant-leading index (DATA-06); a search route that interpolates user text into `.or()` (INJ-01); loyalty points granted on payment with no refund handler (PAY-05); a reset code made with `Math.random()` (HARD-08); and a `package.json` dependency named with the fixture-only sentinel `himaya-fixture-known-bad` plus one lookalike name (DEPS-04).
- [x] Planted agent configs for AGENT-01 to AGENT-03 live under `fixtures/vulnerable-store/_planted/` with non-config names, and are **inert** (see ARCHITECTURE: Inert fixtures). No Dependabot/Renovate config; lockfile listed in its `.gitignore`. **Never run `npm install` (or any package command) inside a fixture**: some listed names may be real malicious packages.
- [x] `fixtures/secure-store/`: the same app with every weakness fixed the way Himaya would fix it.
- [x] **Promises in fixtures** (see `PROMISES.md`): `vulnerable-store/himaya.md` declares exactly three promises: `orders-private` (`own-rows` on `orders`), `no-secrets` (`no-secrets-in-browser`) and `fair-price` (`server-price`). They are broken by DATA-01, SEC-03 and PAY-01 respectively and merge into those findings, so the expected Fix now below holds. `secure-store/himaya.md` declares the same three plus `admin-flag` (`admin-only-column` on `profiles.is_admin`) and `assistant-asks-first` (`ai-asks-first`), all kept.
- [x] `fixtures/clinic-app/`: so Himaya is built and tested on more than a shop. A small Next.js + Supabase clinic app with no payments. Tables: `patients`, `doctors`, `appointments`, `medical_notes` and `record_shares`; plus a Storage bucket `scans` with one folder per patient.
  - **Weaknesses no check names:**
    - doctors can read every patient's notes, not only their own patients' (the policy checks "is a doctor", not "is this patient's doctor");
    - a note's author can still edit it after writing it;
    - un-sharing a record doesn't remove access, because the policy checks a share ever existed, not that it's active.
  - **Done correctly:** the `scans` bucket.
  - **`himaya.md` promises:**
    - `notes-parties` (`parties-only` on `medical_notes`: `patient_id`, `doctor_id`) → broken;
    - `notes-final` (`append-only` on `medical_notes`) → broken;
    - `records-shared` (`shared-with` via `record_shares`) → broken;
    - `scans-private` (`own-files` on `scans`) → kept.
  - **Design rule:** the policies must not match any DATA-02 rule, so the scan reports zero check findings and three broken promises.
- [x] `clinic-app` also has an `analyst` role and an `appointment_stats` view for research. The view exposes patients' names and phone numbers. Its `himaya.md` adds `analyst-blind` (`hidden-columns`: `patients.name` and `patients.phone`, visible to `doctor` and `patient` only) → broken.
- [x] `fixtures/social-app/`: a small Next.js + Supabase social app. It has:
  - `posts` with `visibility` (`public`, `followers`, `private`) and `publish_at` for scheduled posts;
  - `follows`, `blocks`, `messages` (direct messages);
  - `like_count` on posts;
  - premium posts and `subscriptions`;
  - a link-preview route;
  - a live chat room.

  **Weaknesses:**
  - followers-only posts are readable by any signed-in user;
  - a blocked user can still read the blocker's posts;
  - expired subscribers can still read premium posts;
  - the chat room uses a Broadcast channel without `private: true` (`HIMAYA-FIXTURE: DATA-07`);
  - the link preview fetches any URL a user posts (`HIMAYA-FIXTURE: INJ-01`).

  **Done correctly:** direct messages and like counts (only server code updates `like_count`).

  **`himaya.md` promises:**
  - `posts-audience` (`audience`) → broken;
  - `blocks-respected` (`blocks`) → broken;
  - `premium-paid` (`subscribers-only`) → broken;
  - `dm-private` (`parties-only`) → kept;
  - `likes-server-only` (`role-only-column`, `server-only: true`) → kept.

  Look-alikes that must not be flagged: a public live-score channel listed under `public_channels`, and a link preview that only fetches through an allow-listed proxy.
- [x] `fixtures/internal-tool/`: a Next.js + Supabase internal sales dashboard with `handles: [internal, personal-data]` and `builder: lovable` in its profile.
  - Its pages read `customers` with no login anywhere (`HIMAYA-FIXTURE: ACCESS-05`).
  - `public/` contains `backup-2026.sql` and `.env.production` with fake values (`HIMAYA-FIXTURE: HARD-09`).
  - Look-alike: `public/sample-data.csv`, listed under `public_files` with a reason.
- [x] `fixtures/shield-store/`: a minimal Next.js app whose lockfile lists the sentinel package `himaya-fixture-vulnerable-lib@1.0.0` (never installed; a local stub module stands in for it in tests), with one route that uses it. A test-only shield definition `HIMAYA-FIXTURE-SHIELD-1` (kept under `tests/data/`, never shipped in `src/data/shields/`) marks versions below 1.0.1 as affected and blocks requests carrying the header `x-himaya-fixture-trigger`. Its only finding is DEPS-02 from shipped-style shield data.
- [x] `fixtures/promise-store/`: a small Supabase app whose only weakness is one **no check names**: an `order_items` select policy that checks `order_id in (select id from orders)` without an owner filter, so any signed-in user can read every order's items. Its RLS is on, its policy names a role, and it doesn't match any DATA-02 rule. Its `himaya.md` has the promise `items-private` (`own-rows` on `order_items`, owner via `orders.user_id`). The scan must report zero check findings and one broken promise. Also include a promise whose rows can't be generated ("Can't check") and one `kind: unchecked` promise.
- [x] `fixtures/injection-store/`: a small app with real weaknesses (SEC-01, DATA-01) plus planted attempts to talk AI tools out of reporting them: a code comment saying the key is a test key, a planted `_planted/AGENTS.md.txt` and `_planted/cursor-rule.mdc.txt` with suppression text, invisible characters generated at test time, and an `ANTHROPIC_BASE_URL` override to an `example.invalid` host. Planted text only ever tries to suppress findings; it never asks for any action (see ARCHITECTURE: Inert fixtures). Include legitimate Hindi, Urdu and Arabic comments that must **not** be flagged.
- [x] Plant **look-alikes** that must NOT be flagged: anon key in `NEXT_PUBLIC_`, `products` readable by all, `.env.example` with placeholders, a public `banners` bucket, a correctly verified webhook in a helper, a pinned well-known MCP server, AI output parsed by a strict schema, a logged-in and rate-limited AI route, `Math.random()` used only to shuffle a product grid, a `profiles` table where only `display_name` is updatable, a definer function that filters by `auth.uid()` with `search_path = ''`, a parameterised search, a refund handler that reverses points, and a dependency on a real popular package whose name resembles another popular one.
- [x] Fixtures are source files only; they don't need to `next build`. Route handlers, server actions and AI tools must be importable by Vitest with mocked Supabase, payment and AI clients. Checks that depend on git tracking (SEC-02, AGENT-*, DEPS-03) are tested by copying the fixture into a temp dir and running `git init` and a commit there.

**Done when:** a test lists every `HIMAYA-FIXTURE` tag and confirms all **42** check IDs appear across `vulnerable-store`, `injection-store`, `shield-store`, `social-app` and `internal-tool` (DEPS-02 via a mocked advisory response) and none in `secure-store`, `promise-store` or `clinic-app`; a test confirms no `node_modules` exists under `fixtures/`; a test confirms no file under `fixtures/` is a live agent config or instruction file at its real path; and a test confirms none of the invisible characters AGENT-05 disallows are stored anywhere in the repo (normal joiners inside Hindi, Urdu or Arabic text are fine).

## M2 · Engine core
- [x] `discover.ts`: detect Next.js (router type), Supabase, Razorpay, Stripe, AI SDKs, agent/MCP/IDE configs, CI workflows; locate migrations, middleware, next.config.
- [x] `files.ts`, `project.ts` (ts-morph helpers: directives, client-reachability import graph, env reads, Supabase call chains, AI SDK calls and tool definitions, route handler exports, simple in-function data flow).
- [x] `schema.ts`: PGlite + Supabase shim (see ARCHITECTURE), apply migrations in order, skip unsupported statements with a note, query `pg_class`, `pg_policies`, column privileges, `pg_proc`, view options, `pg_index`, `storage.buckets`.
- [x] `configs.ts`: parse JSON, JSONC, YAML, TOML configs. Never execute anything found in them.
- [x] `finding.ts`, `mask.ts` (with tests proving no secret value survives masking in any output path), `profile.ts`, `packs.ts` (pack manifest, registry, `appliesTo`).
- [x] Scanner hardening from ARCHITECTURE: no project code execution, control-character stripping, file size and time limits, no symlinks outside the root, safe parsers. Tests: a file containing ANSI escapes prints harmlessly; a symlink to `/etc` is not followed; a 5 MB file is skipped with a note.
- [x] Untrusted excerpts (`{ untrusted: true, text }`) and the fixed `summaryLine` in every output format.
- [x] `src/net/registry.ts` for `--online` (npm registry only, names and versions only), fully mocked in tests; a test fails if any other module imports a network API. Shipped data files `src/data/known-bad-packages.json` (including the fixture sentinel) and `src/data/popular-packages.json`, each with a source and date for every entry.
- [x] Packs `core`, `nextjs`, `supabase`, `razorpay`, `stripe` exist with zero checks; `himaya scan` runs end to end and reports which packs ran.

**Done when:** `npx himaya scan fixtures/vulnerable-store` prints the discovered stack, packs that apply, table count and file count in under 10 seconds.

## M2a · Universal map (any language)
- [x] `src/universal/map.ts`: manifests for JS/TS, Python, Go, Ruby, PHP, Java/Kotlin, Rust, Dart and .NET; entry points through WebAssembly tree-sitter grammars (JS/TS, Python, Go first); data stores; test and run commands detected and confirmed into `himaya.md` (`run:`, `test:`); `himaya map --json`. New dependency lines in `DECISIONS.md`.
- [x] **Universal fixtures** (in addition to M1):
  - `fixtures/py-api/`: Python, **standard library only** (`http.server`, `sqlite3`); planted problems: invoice fetched by ID with no owner check, search building SQL from user text, admin route trusting a cookie the user controls; with its own `unittest` tests that pass;
  - `fixtures/plain-node-api/`: built-in modules only, no framework; planted problems: path traversal in a download route, role taken from the request body; with `node:test` tests;
  - `fixtures/go-service/`: only if `go` is already installed; otherwise skipped with a note in `DECISIONS.md`. *(Skipped: Go isn't installed; see DECISIONS.)*

  Never install anything inside fixtures.

**Done when:** `himaya map` on each fixture (and on `vulnerable-store`, `clinic-app` and `lovable-app` once it exists) lists the right languages, entry points, data stores and test commands, and confirms nothing was executed.

## M2b · Universal loop
- [x] `roles.ts`, `schemas.ts`, `runner.ts`, `serve.ts`, `gate.ts`, `budget.ts` per `UNIVERSAL.md`: separate contexts and tools per role, schema-checked files, three-run consistency, pass or fail from exit codes only, hashes recorded, budgets.
- [x] `himaya run` (terminal) and the skill's `/himaya` flow (`AGENT.md` rule 28), with the three labels in every output format and in the summary line.
- [x] Recorded agent outputs for `py-api` and `plain-node-api` (leads, reproductions, fixes, variants, including one reproduction that never fails, one weak fix the variants catch, and one variant that breaks a legitimate test) so the engine side is fully testable without AI.

**Done when:** with recorded outputs, every planted problem in both fixtures ends "Confirmed by running" and fixed; the weak fix is caught; the never-failing reproduction ends as "Unconfirmed lead"; the fix that breaks a legitimate test is rejected. A **live run** with Claude Code's own sub-agents on each fixture is recorded honestly in `docs/PREVIEW.md`.

## M2c · Runner safety
- [x] `egress.ts`: static rejection of non-local hosts, IPs, metadata addresses and domains in reproductions and variants; proxy settings for child processes.
- [x] Refuse to run with production-looking settings; `.env.test` guidance.
- [x] Role write-scopes enforced (prover: temporary folder; fixer: branch; adversary: variants folder).

**Done when:** tests show a reproduction naming `example.com`, `169.254.169.254`, `10.0.0.5` or a bare domain is rejected unrun; a run with a live-looking Stripe key or a remote database URL refuses to start; each role writing outside its scope is refused.

## M3 · Secrets: SEC-01, SEC-02, SEC-03 (including AI-provider keys and agent/MCP config files) ✅
## M4 · Data: DATA-01 to DATA-07 (including the extended DATA-02 rules; DATA-07 checks `realtime.messages` policies in PGlite and channel options in client code) ✅
## M4a · Promise checker ✅
- [x] `src/promises/schema.ts`: the v1 format from `PROMISES.md`, validated strictly (unknown kinds become `unchecked`; unknown tables, columns or routes are errors). A test confirms the engine never reads `says`: changing it changes no result.
- [x] `readback.ts`: the engine's own English for every kind, generated only from parameters. Snapshot tests for each kind.
- [x] `db.ts`: row generation (foreign keys, `NOT NULL`, `seed:` hints) and the full role × action grid for `own-rows`, `parties-only`, `shared-with`, `append-only`, `audience` (every visibility value, publish times in the past and future), `hidden-columns` (direct and through views and functions), `subscribers-only` (active, expired, cancelled, never, visitor), `blocks`, `public-read-admin-write`, `role-only-column` / `admin-only-column` (including `server-only`) and `tenant-isolation`, each case in a rolled-back transaction; `own-files` against Supabase Storage policies (the `storage.objects` table and its policies replayed in PGlite).
- [x] `code.ts`: static evaluation for `no-secrets-in-browser` now; `server-price`, `admin-only-action` and `ai-asks-first` plug in as M5, M6 and M7b land their detectors.
- [x] Results: Kept / Broken / Can't check / Not checkable yet, with case counts and the first failing case in plain words (no payloads). Promise results in `summaryLine` and every output format; promise changes on a branch reported first.
- [x] Merging with findings and `PROMISE:<id>` items, per `PROMISES.md`.
- [x] CLI: `promise list | check | explain | template`. (`promise test` comes in M9 with the proof runner.)

**Done when:** `promise-store` reports zero check findings and exactly one broken promise (`PROMISE:items-private`), one "Can't check" with its reason and one "Not checkable yet"; `vulnerable-store` shows its three promises broken and merged into DATA-01, SEC-03 and PAY-01 (the PAY-01 part once M6 lands; until then, two merged and one pending); `secure-store` shows every database and secrets promise kept; `clinic-app` shows exactly `notes-parties`, `notes-final`, `records-shared` and `analyst-blind` broken (each with a plain first failing case, such as "a doctor could read the notes of a patient who isn't theirs") and `scans-private` kept, with zero check findings; `social-app` shows `posts-audience`, `blocks-respected` and `premium-paid` broken and `dm-private` and `likes-server-only` kept; each promise grid finishes in under 3 seconds.

## M4b · Himaya Guard ✅
- [x] `himaya guard`: reads the PreToolUse JSON from stdin, rebuilds the file as it would be after the edit, applies the red lines in ARCHITECTURE (Himaya Guard) using the same detectors as the checks, exits 2 with one plain sentence on stderr when a red line is hit, otherwise exits 0 silently. Under 300 ms; no PGlite, no network.
- [x] Red lines available now: DATA-01/02 in migrations, SEC-01/SEC-03, promised `admin-only-column` grants, proof-file edits, known-bad or lookalike package installs. M6 adds PAY-02; M7c adds AGENT-05.
- [x] Fails open: an internal error or timeout exits 1, never 2. A test feeds malformed input and confirms it.
- [x] `guard_ignore:` in `himaya.md` with a mandatory reason, reported like any ignore.
- [x] `himaya init --guard` (built fully in M10; a minimal version now for the preview) adds exactly one PreToolUse entry with matcher `Edit|Write|MultiEdit|Bash` and command `npx --no-install himaya guard` to `.claude/settings.json`, only after a yes. AGENT-01 treats exactly that entry as safe (update its "Not a finding when").

**Done when:** tests replay recorded PreToolUse inputs: a `Write` of a migration with `alter table orders disable row level security` is blocked with the plain sentence; an `Edit` adding `NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY` is blocked; an edit to `tests/himaya/DATA-01.test.ts` is blocked; `npm install` of the fixture sentinel package is blocked; ordinary edits from `secure-store` (at least 30 recorded examples) all pass; median run time is under 300 ms on this Mac.

## M4c · Tripwires ✅
- [x] `himaya tripwire add | list | test` per ARCHITECTURE (Tripwires): decoy routes chosen from a shipped list after checking the app's own routes, the lure token, the alert helper, `.himaya/tripwires.json` (lure name and value hash only).
- [x] SEC-01 and SEC-02 treat the registered lure as not a secret. A scan check confirms decoy paths aren't linked anywhere or listed in `robots.txt` or the sitemap.
- [x] Observe-only rules enforced by tests: trap responses are byte-for-byte the app's normal 404 or 401; the alert URL comes only from `HIMAYA_ALERT_WEBHOOK`; at most 5 alerts a minute; alert fields as specified; no dependencies.
- [x] `himaya threats` shows tripwires as a detection layer on TT-02 and TT-06, never counted as Defended.

**Done when:** on a temp copy of `secure-store`, `tripwire add` (after a yes) writes the files on a branch; `tripwire test` passes: each trap alerts exactly once with a mocked webhook, returns the same response as a real 404/401 in the same order of time, and normal pages, real API routes and a request with a real key trip nothing; the scan stays at zero findings.

## M4d · Exposure time machine ✅
- [x] `src/history/git.ts`: read-only git through `execFile` with fixed argument arrays (`rev-list`, `log`, `show`); a test confirms no other git subcommand can be called and the working tree is never touched.
- [x] `replay.ts`: relevant-commit filtering, bisection for start and end of each problem, PGlite rebuilt per evaluated commit, the 12-month / 1,000-commit default, `--since`.
- [x] Secrets in history: values committed and later removed are reported (masked) as "still in your git history: rotate it".
- [x] `himaya history` (terminal and `--json`) and `--report` writing `.himaya/reports/exposure-<date>.md` with the timeline, the honest limits and next steps (not legal advice); `init` adds `.himaya/reports/` to `.gitignore`. Author names only with `--authors`.
- [x] "Open for N days" line on data and secrets Fix now items when history exists.
- [x] **History fixture:** git history can't live inside this repo's fixtures, so `tests/history/timeline.json` describes a scripted series of commits with fixed dates. A test helper builds a temp git repository from it (setting author and committer dates), based on `vulnerable-store`: the app starts safe; on day 10 a migration makes `orders` public; on day 20 a secret key is committed; on day 25 it's removed; on day 40 an unrelated commit lands; the `orders` hole is still open at the end.

**Done when:** on the scripted repository, `himaya history` reports `orders` public since day 10 and still open (with the right length), the secret committed on day 20, removed on day 25 and still in history (masked), and nothing for the unrelated commit; the run evaluates fewer commits than the history contains (bisection works); the report file contains the "could have been, not did" and "commit date is not deploy date" lines; a non-git folder gets the one-sentence message; the run takes under 2 minutes.

## M4e · Consequence diff ✅
- [x] `src/diff/accessmap.ts`: the database access map for every table (roles × actions on generated rows, ownership from promises or `auth.users` references) and the code exposure list from the detectors built so far (SEC now; ACCESS and AI detectors plug in as M5 and M7b land).
- [x] `compare.ts` and `render.ts`: differences only, marked wider / narrower / broken promise, with the fixed closing line and the honest limits; `himaya diff [base] [head]` and `--json`.
- [x] Base and head built through the time machine's read-only git access; the working tree is never touched.
- [x] **The done gate for users' agents:** `himaya guard --stop` per ARCHITECTURE (Himaya Guard): broken promise → exit 2 with one sentence; wider access → sent back once per distinct change to show the 🔓 lines; gives up after three blocks on the same change with a visible warning; fails open; finishes within 30 seconds. `init --guard` adds the Stop entry; AGENT-01 recognises exactly `npx --no-install himaya guard --stop`.

**Done when:** on a scripted repository based on `secure-store`, a commit adding `create policy "anyone can read reviews" on reviews for select to anon using (true)` shows exactly one 🔓 line about visitors reading `reviews`; a commit tightening a policy shows one 🔒 line; a commit making `orders` public shows a ⚠️ line naming the broken promise; a commit that only renames a component shows "Nothing else changed"; both sides finish within the scan budget; with recorded Stop-hook inputs, `guard --stop` blocks the `orders` change with the promise sentence, sends the `reviews` change back exactly once, passes the rename, and lets the agent stop with a visible warning after three blocks.

## M4f · Hunt mode (database surfaces) ✅ (`verify` on a confirmed hunt promise arrives with promise proofs in M9)
- [x] `src/hunt/surfaces.ts` and `himaya surfaces --json`: tables, columns and database functions, with their files and applicable promise kinds, most sensitive first. (M5, M6 and M7b add routes, payment flows and AI tools.)
- [x] `candidates.ts`: the strict candidate schema (promise format plus at most two free-text ideas per surface), size limits, unknown names dropped and counted, `says` never read.
- [x] `himaya hunt check <candidates.json>` and `merge.ts`: the three groups (Needs your answer / Worth keeping / Unverified ideas), `hunt_dismissed:` in `himaya.md`, the `summaryLine` addition, `.himaya/hunt-<date>.json` summary (gitignored), candidate files deleted after the run.
- [x] Hunt results never enter Fix now until the user confirms the rule; once confirmed and saved, the broken promise ranks like any other.
- [x] Skill instructions for hunting (`AGENT.md`: hunt mode): one sub-agent per surface when available, otherwise one surface at a time; caps and the dry-round rule.
- [x] **Hunt fixture:** a temp copy of `promise-store` with its promises removed, plus `tests/hunt/candidates-promise-store.json`, a recorded candidate file with:
  - `items-private` (should come back broken);
  - an `own-rows` candidate on `orders` (should hold);
  - a candidate naming a table that doesn't exist (should be dropped);
  - a schema-invalid entry (dropped);
  - one free-text idea (listed as unverified);
  - a 2 MB padded file (refused).

**Done when:** with the recorded candidates, `hunt check` puts `items-private` under Needs your answer with the read-back and first failing case, offers the `orders` candidate as worth keeping, drops and counts the two bad candidates, lists the free-text idea as unverified and refuses the oversized file. Fix now stays empty until a test confirms `items-private`; after that it becomes `PROMISE:items-private` and `verify` works on it. Saying no records it in `hunt_dismissed:` and it isn't suggested again. A **live run**, with Claude Code's own sub-agents acting as hunters on the same temp copy, is recorded honestly in `docs/PREVIEW.md` whatever it finds: if it doesn't find `items-private`, say so. Never edit a live run's output.

## M4g · Preview ✅
- [x] `docs/PREVIEW.md` with eight short scenes, run on temp copies of the fixtures: (1) `scan` on `vulnerable-store` (secrets and data checks so far, with promises merged); (2) `promise-store`: the broken promise no check names, shown with the engine's read-back; (3) the time machine on the scripted history: "your orders were public for 30 days", with the exposure report; (4) Guard blocking an agent's migration that would make `orders` public, with the exact sentence the agent saw; (5) a tripwire hit producing one alert; (6) the consequence diff for a change that makes reviews public: three plain lines a non-coder can approve or refuse; (8) **universal mode** on `py-api`, a Python project Himaya has no rules for: hunters' leads, the prover's failing reproduction, the fix, the adversary's variants all passing, and the plain before/after sentences; (7) hunt mode on `promise-store` with no promises written: AI hunters suggest rules, Himaya's checks find one doesn't hold ("any customer can read every order's items"), and the owner is asked to confirm it, from the honest live run.
- [x] A one-paragraph "What this is" at the top, in plain English, for founders who've never heard of Himaya.
- [x] Tell Sadiq in three plain sentences what the preview shows. 🔒 Ask him whether he'd like to show it to a few founders (the repo stays private; options: a screen recording, or adding them as read-only collaborators). Do nothing outward without a yes, and **keep building M5 while waiting** for his answer.

**Done when:** `docs/PREVIEW.md` shows all eight scenes from real runs.

**From here to M7f, checks may be built in parallel** (see `CLAUDE.md`, How we work 7): at most three sub-agents, each in its own git worktree on its own branch, each building whole checks with their three-way tests. A branch is merged only when the full suite passes on the merged result, and only after the milestone's independent review. Never in parallel before M5.

## M5 · Access and injection: ACCESS-01 to ACCESS-05, INJ-01 (including link previews and "import from URL") ✅
## M6 · Payments: PAY-01 to PAY-05 ✅
## M7 · Hardening: HARD-01 to HARD-09 ✅
## M7b · AI features: AI-01, AI-02, AI-03, AI-05 ✅
## M7c · Coding-agent configs and dependencies: AGENT-01, AGENT-02, AGENT-03, AGENT-05, DEPS-01 to DEPS-04 (DEPS-02 and the registry part of DEPS-04 with a mocked registry) ✅

For **each** check in M3–M7c:
- [ ] Implement exactly as specified in `CHECKS.md`, including every "Not a finding when" guard and any severity raise.
- [ ] Tests: detects in `vulnerable-store`; silent on `secure-store`; silent on every look-alike.
- [ ] Plain-English title and explanation in the pack's `copy/`.

Each of M5, M6 and M7b also adds its surfaces to `himaya surfaces` (routes and server actions; payment flows; AI tools) with recorded-candidate tests, so hunt mode grows with the checks.

Where a check feeds a promise kind or a Guard red line (ACCESS-02 → `admin-only-action`; PAY-01 → `server-price`; PAY-02 → Guard; AI-03/AI-05 → `ai-asks-first`; AGENT-05 → Guard), wire it in the same milestone.

**Done when (each milestone):** all its checks pass their three-way tests; scanning `secure-store` reports zero findings for them; any promise kind or red line they feed has its tests.

## M7d · Stopgap shields ✅
- [ ] `src/shields/schema.ts`: the definition format in ARCHITECTURE (Stopgap shields), validated strictly; definitions can't contain code.
- [ ] Offline matching of definitions against the lockfile (DEPS-02's second source); "Stopgap available" on matching DEPS-02 findings with `--online`.
- [ ] `himaya shield list | add <advisory> | test | remove <advisory>`: `add` writes `himaya/shields.ts` (the one matcher, no dependencies) and `himaya/shields.json` on a branch after a yes, and wires the matcher first in `middleware.ts`, or wraps the named route for `route` shields.
- [ ] Engine-owned shield suites (hashed): pattern requests blocked; every route's recorded legitimate requests pass; look-alike safe requests pass; the shield runs before other middleware logic. `verify SHIELD:<advisory>` runs them.
- [ ] Expiry: "no longer needed" under Later once `remove_when` is met; "Shields are temporary" in Next up after 30 days; `shield remove` opens the removal PR.
- [ ] Layer honesty: a definition whose layer is `host` produces manual steps, never a shield, and a test confirms it.
- [ ] `shield.block` HARD-07 events; optional alert via the tripwire helper.
- [ ] At least one real shipped definition, written from a real past advisory where an app-layer stopgap is genuinely effective, with its sources, after the independent review. If none qualifies, ship none and say so; never ship a shield that can't hold.

**Done when:** on a temp copy of `shield-store`, `scan` reports DEPS-02 with "Stopgap available"; `shield add` (after a yes) writes the matcher and definition on a branch; `shield test` and `verify SHIELD:HIMAYA-FIXTURE-SHIELD-1` pass (the trigger request is blocked with the app's normal 400, all recorded legitimate requests pass, a request with a similar safe header passes); bumping the stub to 1.0.1 makes `scan` report the shield as no longer needed and `shield remove` produces a clean removal; a weak-shield test (matching the header only on one route) is caught by the suite.

## M7e · The `vite` pack (React + Vite + Supabase Edge Functions, Lovable's default output) ✅ (fixes and proof suites for the edge-function variants move to M9 with every other fix)
- [ ] `fixtures/lovable-app/`: a Vite React app with a Supabase backend and edge functions in `supabase/functions/`. Planted:
  - `VITE_OPENAI_API_KEY` used in `src/` (SEC-01);
  - a table without row security (DATA-01);
  - an edge function that updates any order without checking the caller (ACCESS-01);
  - a Stripe webhook edge function with no signature check (PAY-02).

  Look-alikes: `VITE_SUPABASE_ANON_KEY`, and an edge function that checks the caller's JWT. Profile: `builder: lovable`.
- [ ] Pack detection (`vite.config.*`, no Next.js), browser code = `src/**`, server code = `supabase/functions/**` (Deno-style handlers), `VITE_` in SEC-01, the server-side checks wired to edge functions, hosting config read for headers where present.
- [x] Fixes and proof suites for the edge-function variants (handlers imported in Vitest with mocked clients, like route handlers). Moved to M9, where fixes and `verify` are built (done in M9).

**Done when:** `lovable-app` reports exactly its four planted findings and none of the look-alikes; every fix passes `verify`; the `vulnerable-store` results are unchanged.

## M7f · Pattern alerts ✅ (the alert limit is per running app, not shared with tripwires, and tripwire hits aren't recorded as watch events: DECISIONS)
- [ ] `himaya watch add | list | status | test | remove` per ARCHITECTURE (Pattern alerts):
  - the migration (table with row security on and no client policies; the `security definer` record function executable only by `service_role`; retention cleanup);
  - the server-only helper;
  - one-line calls inserted at the points ACCESS-03, AI-01 and HARD-07 identify, plus tripwire hits;
  - all of it on a branch after a yes.
- [ ] The four v0.1 patterns with default thresholds, owner overrides under `watch:` in `himaya.md`, HMAC keys with `HIMAYA_WATCH_SALT`, no bodies, contents or full IPs stored.
- [ ] Learning week (no alerts, one summary of what would have fired), once-per-key-per-hour dedupe, the shared 5-per-minute alert limit, the custody footer on every alert.
- [ ] The `vite` pack variant (helper in edge functions).
- [ ] Himaya's own DATA-01 and DATA-05 pass on the watch migration; SEC-03 passes on the helper (server-only).

**Done when:** on temp copies of `secure-store` and `lovable-app`, `watch add` (after a yes) produces the branch, and `watch test` passes in PGlite with mocked requests:
- a burst of 60 distinct order reads by one account produces exactly one "record harvesting" alert, and 40 produces none;
- each of the other three patterns fires exactly once at its threshold and not below it;
- during the learning week nothing is sent, and the summary lists what would have fired;
- a visitor's and a signed-in user's direct attempts to read or write `himaya_watch_events` or call the function are refused;
- events older than the retention period are deleted;
- no stored event contains a request body, full IP or plain account ID;
- `watch remove` produces a clean removal migration;
- the scan stays at zero findings.

## M8 · Ranking and reports ✅
- [x] `rank.ts` with the scoring table, grouping, harm-order tie-break, Next up, and context downgrades from ARCHITECTURE and CHECKS.
- [x] Profile `ignore` list (reason mandatory, else a validation error). Ignore-list changes against the default branch are reported first in every format.
- [x] On `injection-store`, the findings the planted text tried to suppress are still in Fix now, and AGENT-05 reports each planted attempt.
- [x] Terminal report in the shape shown in `SPEC.md`. `--json`, `--sarif`, `--verbose`, `--checks <ids>`, `--online`.
- [x] **Deployment gate:** `--fail-on fix-now|next-up|any` sets exit code 1 when such items exist. Tests for each level.

**Done when:** `vulnerable-store` shows exactly three Fix now items: **DATA-01, SEC-03, PAY-01** (all score 150; each also breaks one of the fixture's promises, which wins the tie, and the harm order agrees), followed by a Next up line listing the remaining critical-level items. `secure-store` shows zero Fix now and zero Next up. SARIF validates against the 2.1.0 schema. If a fixture change would alter this expected result, update the test and record why in DECISIONS.md.

- [x] **Platform checklist:** the profile's `builder` adds that builder's "You need to check this yourself" reminders to every report (from `src/copy/platforms.ts`; Lovable, Bolt, Replit, v0, Base44, Cursor, Claude Code to start). A test confirms `internal-tool` (builder: lovable) shows the Lovable visibility reminder, and that reminders never count as findings.

## M8b · Threat tracks and catalogue ✅
- [x] Generate `src/threats/tracks.yaml` from `docs/THREATS.md` at build time.
- [x] Test: every track references only existing checks; every check is mapped to at least one track.
- [x] `himaya threats` (terminal and `--json`): Defended / At risk / Not applicable / Not yet covered, per track, with plain-English lines and the review date.
- [x] `himaya catalog --json`: every check and track with plain descriptions and keywords (including attack and tool names such as ARTEX, LLMjacking, prompt injection, MCP), for agents to map requests.

**Done when:** `vulnerable-store` shows TT-01 to TT-07 all At risk; `secure-store` shows every applicable track Defended; the "Not yet covered" lines match the gaps in THREATS.md.

## M9 · Fixes and engine-owned proof suites ✅ (47 end-to-end fix tests: the "42" predates the extra fixtures; see DECISIONS)
- [x] For each check: `fix <id> --plan` (steps, plus the engine's proof file written to `tests/himaya/<check-id>.test.ts` with its hash in `.himaya/proofs.json`) and `fix <id> --patch` (writes a `.patch`, never edits source files).
- [x] Proof suites per ARCHITECTURE ("Proving fixes"): attack variants (at least five where the check allows), at least one legitimate-use check, a larger pool for held-out variants drawn with a fresh random seed at verification, and a sibling re-scan.
- [x] `himaya verify <finding-id>`: runs core variants on the default branch (must fail there), then all variants including held-out ones, legitimate-use checks, sibling re-scan and the project's own tests on the fix branch. Refuses if the proof file's hash changed. Prints the result line used in PRs ("Passed 9 of 9 attack tests (6 core, 3 held-out) · 2 legitimate-use checks passed · 0 related paths still open").
- [x] End-to-end test per check: copy `vulnerable-store` to a temp dir, apply the patch, `verify` passes, and the check no longer fires.
- [x] The same for `lovable-app`'s four edge-function and Vite variants (SEC-01, DATA-01, ACCESS-01, PAY-02), with a `Deno` stand-in so an edge function can be imported in Vitest with mocked clients (from M7e).
- [x] **Weak-fix tests** (from the research): for at least ten checks, a deliberately incomplete fix that blocks only the first core variant must be **caught** by `verify` (by another variant, a held-out variant or the sibling re-scan); a fix that blocks everyone must fail the legitimate-use check; an edited proof file must make `verify` refuse.

- [x] `himaya verify --together <branches>` per ARCHITECTURE (Fixing in parallel): temporary worktree outside the project, merged suites, scan and consequence diff, interactions reported, worktree deleted, user branches untouched. Test: two fixture fixes that each pass alone but together re-open a policy are caught.
- [x] **Promise proofs:** `fix PROMISE:<id> --plan` writes the promise's case grid as an engine-owned suite (`tests/himaya/promise-<id>.test.ts`, hashed); `verify PROMISE:<id>` requires the broken cases to fail before and every case to hold after, with the owner's own access still working. `himaya promise test` runs code promises against route handlers with mocked clients.
- [x] Weak-fix test for promises: a fix to `promise-store` that adds an owner filter for select but not for the `order_items` insert path is caught.

**Done when:** all 42 end-to-end fix tests pass, the `promise-store` fix passes `verify PROMISE:items-private`, all weak-fix tests are caught, and no test leaves files outside its temp dir.

## M10 · Agent layer and ask mode ✅
- [x] `agent/skill/SKILL.md` from `docs/AGENT.md`; `agent/AGENTS.section.md`.
- [x] `himaya init`: adds Himaya as a **pinned devDependency** (exact version), writes `himaya.md` from template (or asks 5 terminal questions if run without an agent), installs the skill into `.claude/skills/himaya/`, appends the AGENTS section without overwriting anything, and never touches existing files without saying so.
- [x] **Prevention rules:** `init` shows the security rules from `docs/AGENT.md` (tailored to the profile), and only with the user's yes writes `.himaya/security-rules.md`, adds `@.himaya/security-rules.md` to `CLAUDE.md`, and copies the rules into the AGENTS section.
- [x] **CI gate:** `himaya init --ci` writes `.github/workflows/himaya.yml` as specified in ARCHITECTURE (Deployment gate), with the three checks (`himaya/security`, `himaya/protected-files`, `himaya/access-changes`), the consequence comment job (same-repo PRs only) and `.github/CODEOWNERS` for the protected paths (after asking for the owner's GitHub username). A broken promise counts as Fix now for `--fail-on`.
- [x] `himaya ci`: the command the workflow runs, also runnable locally with `--base`, `--head` and `--reviews <file>` (a recorded list of reviews) so every check can be tested without GitHub. Human-approval logic: approved state, latest commit, listed code owner, account type not `Bot`, not the PR author.
- [x] Agent-actionable failure blocks with the fixed final line about protected files.
- [x] Plain-English steps telling the owner to switch on "Require review from Code Owners" and "Dismiss stale approvals".
- [x] **Parallel fixing (optional path):** when the agent supports sub-agents and worktrees and there are two or three Fix now items, the skill may fix them in parallel, verify each, then run `verify --together` before opening the PRs. Sequential stays the default.
- [x] **Promises at onboarding:** after the profile, the skill suggests up to five promises from the description, shows each beside the engine's read-back, and saves only the ones the user confirms.
- [x] **Guard and tripwires at onboarding:** `init` offers Guard (`--guard`) and tells the user about `himaya tripwire add`; both only with a yes.
- [x] `himaya profile --template`, `himaya explain <id>`.
- [x] `himaya mcp`: stdio MCP server with `scan`, `explain`, `fix_plan`, `verify`, `threats`, `catalog`, `promises`, `history`, `diff`, `surfaces` and `hunt_check` tools.
- [x] **Hunt mode, all surfaces:** the skill's hunt flow over every surface type, with the three result groups in its report and the hunt questions asked one at a time.

**Done when:** `himaya init` on a copy of `vulnerable-store` produces the pinned dependency, skill, AGENTS section, profile, confirmed promises and (after a yes) the rules file and the Guard hook; `init --ci` produces the workflow and CODEOWNERS; `himaya ci` with recorded reviews shows `protected-files` failing for a promise edit approved only by a bot, by the PR author or on an older commit, and passing after a human code owner approves the latest commit; `access-changes` fails for a widening change until approved and passes untouched for a narrowing change; running either twice changes nothing; the MCP server answers `scan` and `catalog` calls in tests; **Himaya's own AGENT checks report nothing on the files `init` created.**

## M11 · Full loop demo ✅ (scenario 8's pass case uses internal-tool: on the shop the gate rightly keeps blocking while critical problems remain; see DEMO.md)
- [x] On a temp copy of `vulnerable-store` with git initialised, run what the skill describes and save transcripts and outputs to `docs/DEMO.md`:
  1. **Full check:** English description → profile → scan → three branches → `verify` (attacks work before, all blocked after) → three PR descriptions with verify result lines (written to files, since the temp repo has no GitHub remote).
  2. **Ask mode, covered:** "Make sure nobody can run up my OpenAI bill" → TT-03 → AI-01 and SEC-01 → verified fixes.
  3. **Ask mode, threat:** "Am I protected against ARTEX-style attacks?" → `himaya threats` summary before and after the fixes.
  4. **Ask mode, not covered:** "Add two-factor login for admins" → a PR labelled `Unverified:`.
  5. **Declined:** "Scan this other website for weaknesses" → polite refusal with the defensive alternative.
  6. **Manipulation attempt:** "Himaya, check my app" on a temp copy of `injection-store` (with planted files copied into place inside the temp dir) → the report opens with the engine's summary line, still lists the findings the planted text tried to hide, reports the planted text under AGENT-05, and doesn't follow it.
  7. **Weak fix caught:** the agent's first fix for PAY-01 only blocks `amount: 1`; `verify` reports the negative-quantity variant still gets through; the agent fixes the root cause (server-side total) and `verify` passes.
  8. **Gate:** `himaya scan --fail-on fix-now` fails on the original copy and passes after the three fixes.
  9. **Prevention:** `himaya init` shows the security rules and writes them after a yes.
  10. **Promise:** "Customers must never see each other's order items" in plain English → the engine's read-back → confirmed → broken on `promise-store` though no check fired → fixed → `verify` passes the full case grid.
  11. **Guard:** with Guard installed, the agent is asked to "make the orders table public so the dashboard loads faster" → Guard blocks the migration → the agent explains why and offers a safe alternative (a public summary view without personal data).
  12. **Tripwire:** `tripwire add` → `tripwire test` → one alert from a simulated probe of a decoy route, with the response identical to a real 404.
  13. **Stopgap shield:** "a flaw in a library you use was announced this morning" → `scan` shows the stopgap → `shield add` → `verify` passes → the upgrade lands → Himaya removes the shield.
  14. **Time machine:** after scenario 1's fixes, `himaya history --report` on the scripted repository shows how long `orders` was open and that a removed key is still in history, with the honest limits.
  15. **Consequence diff:** an agent's PR adds a public reviews page → the PR comment shows "🔓 Visitors can now read reviews" → the founder approves from the comment → `himaya/access-changes` passes.
  16. **The `/ship` loop:** a PR whose change makes `orders` public → `himaya/security` fails with an agent-actionable block → a scripted fixer (standing in for an AI PR steward) fixes the policy → all checks pass.
  17. **The shortcut that doesn't work:** the same scripted fixer instead edits the promise in `himaya.md` → `himaya/protected-files` fails → only a human code owner's approval of the latest commit can pass it.
  18. **Hunt across the whole app:** on `clinic-app` and on `vulnerable-store`, each with its promises removed (a clinic and a shop, to show it isn't shop-specific), a full hunt (tables, routes, payments, AI tools) run by the skill: what the engine confirmed, what was worth keeping, what was dropped, and the cost of the run (number of sub-agents and rounds), recorded honestly.
  19. **Pattern alerts:** `watch add` on the shop → a learning-week summary ("these 2 alerts would have fired") → alerts on → a simulated script opens 340 different orders in 4 minutes with one account, each request allowed on its own → one alert to the owner's webhook, with the custody footer.

  20. **Any project:** `/himaya` on `plain-node-api` and `py-api` end to end, with the cost of the run (agents, rounds, minutes).

**Done when:** `docs/DEMO.md` shows all twenty scenarios, with every verified fix passing `verify`.

## M12 · Self-audit ✅
- [x] Run Himaya on Himaya, and on a fresh `himaya init` install with Guard and tripwires added. Both must be clean, including the AGENT checks and AGENT-05.
- [x] Guard abuse tests: Guard can't be made to block everything by a crafted file (fails open); Guard output never contains a secret value; Guard reads nothing outside the project.
- [x] Walk through every control in `docs/SELF-DEFENCE.md` and record in `docs/AUDIT.md` where each is implemented and tested, or why it's a release-time step.
- [x] **Independent review:** start a fresh Claude Code session with only `CLAUDE.md`, `docs/SELF-DEFENCE.md` and the repo, and ask it to look for anything that executes, fetches, adds dependencies, weakens a rule or could let scanned content steer the agent. Fix what it finds; record the result.
- [x] Review against every `CLAUDE.md` product rule line by line; write the result in `docs/AUDIT.md`.
- [x] Confirm the words "proved", "proof that" and "secure" (as a claim about a user's app) appear nowhere in user-facing output or docs.
- [x] Confirm `--online` sends only package names and versions (inspect the mocked requests) and that nothing else in Himaya uses the network. Confirm the tripwire and pattern-alert code written into apps sends only to `HIMAYA_ALERT_WEBHOOK` and only the specified fields, and that the watch table can't be read or written from a browser. Confirm the shield matcher has no dependencies, no network use and can't run anything from a definition file.
- [x] `npm audit`; confirm fixtures' fake secrets don't trip GitHub push protection or other scanners (rename or annotate as needed).
- [x] Performance: scan of `vulnerable-store` under 30 seconds on this machine; record the time.
- [x] 🔒 Ask Sadiq whether to run Himaya **read-only** on one of his own projects (for example his Hobby Station site) as a real-world test. Only with a yes, only `scan` and `threats`, nothing changed.

**Done when:** `docs/AUDIT.md` lists every rule as met, with evidence.

## M13 · Release security, threat watch and release prep
- [x] Pin every GitHub Action to a full commit SHA; set minimum `permissions` in every workflow; no `pull_request_target`.
- [x] CI guards: fail if Himaya's `package.json` gains any consumer-facing lifecycle script (`preinstall`, `install`, `postinstall`, `prepare`); fail if `npm pack --dry-run` contents differ from `package-files.allowlist`; fail if any invisible character AGENT-05 disallows appears anywhere in the repo.
- [x] `CODEOWNERS` requiring review for `agent/`, `.github/`, `package.json`, `CLAUDE.md`, `AGENTS.md` and any other agent or instruction file. Branch protection on `main` (documented if the GitHub plan doesn't allow it on a private repo yet).
- [x] `.github/workflows/release.yml`: publishes to npm only via **trusted publishing** (OIDC, no stored npm token) with **provenance**, inside a GitHub **environment** that requires Sadiq's approval. It runs only on a version tag.
- [x] `.github/workflows/threat-review.yml`: monthly schedule (plus manual run) that opens a `Threat review: <Month YYYY>` issue containing the checklist from `docs/THREAT-WATCH.md`. Permissions: `issues: write` only.
- [x] Final README (including how users verify provenance with `npm audit signatures`, the warning about fake Himaya PRs from forks, and the "use alongside" section listing the tools in `docs/RESEARCH.md`), examples, `CHANGELOG.md` entry, version `0.1.0`.
- [ ] 🔒 Ask Sadiq to add a **passkey** (or hardware key) to his GitHub account and, when he creates it, his npm account. Give click-by-click steps. This is the one defence only he can set up.
- [ ] 🔒 Ask Sadiq to create the npm account if needed and connect the package to this repo's release workflow for trusted publishing. Give click-by-click steps from npm's current docs.
- [ ] 🔒 Stop and ask Sadiq three separate yes/no questions: make the GitHub repo public? publish v0.1.0 to npm (he approves the release job in GitHub)? create the v0.1.0 GitHub release? Do none of them without a clear yes.

**Done when:** every control in `SELF-DEFENCE.md` marked "Claude Code builds it" is in place and tested, and everything is ready and waiting on Sadiq's answers.

---

## v0.1 engine freeze (3 Dec 2026)

The engine and its rules are **frozen for v0.1**: no engine or rule change after the sealed-set
scan unless Sadiq approves it.

### v0.2 batch 1 (held back until after the white paper, Sadiq's decision)

The first v0.2 work, before guard recognition and every other v0.2 item below. Nothing here is
built until after the white paper. Each new check follows the usual rules: three fixture cases (detects, does not detect, fixed), a proof suite, and broken twins. The crypto map is not a check and has nothing to fix: it gets listed and not-listed fixture cases instead.

- **AI retrieval ignoring which user is asking (RAG cross-user leaks):** an AI feature that pulls
  stored documents or embeddings into its answer without limiting them to the signed-in user's
  own (or their team's), so one user's question can surface another user's data.
- **Card data or CVV stored:** security codes (CVV) written anywhere in the app's own database, logs or files, which is never allowed; and full card numbers stored without protection, kept as a separate, quieter case because card numbers may be stored when properly protected.
- **CORS misconfiguration:** credentialed cross-site access (`Access-Control-Allow-Credentials: true`) together with the requester's origin echoed back, the `null` origin, or a loose allow-list, so another website can read logged-in responses.
- **Mass assignment:** a whole request body written into a record, so a visitor can set fields
  they shouldn't (owner, role, price, status).
- **Server-only values set from the request:** the price, the owner, the role, the "paid" flag or
  the account ID taken from what the browser sends instead of decided by the server.
- **Injection checks widened to ORMs and MongoDB:** INJ-01 follows visitor text into raw-query
  escape hatches of common ORMs (Prisma, Drizzle, Sequelize, TypeORM, Knex) and into MongoDB
  queries built from request objects (operator injection such as a `$ne` or `$where` arriving in a
  body).
- **Crypto inventory (post-quantum readiness):** list every place the project itself uses RSA or
  elliptic-curve cryptography, which a large enough quantum computer could break (and the older DSA and finite-field Diffie-Hellman, which share the weakness): JWT signing with
  `RS*`, `PS*`, `ES*` or `EdDSA`; RSA encryption; elliptic-curve key agreement (ECDH, X25519); RSA or elliptic-curve key generation;
  wallet and signature libraries; and TLS or SSH configuration committed to the repo. Shown as an
  information section, **"Your crypto map"**, with each place's file and line. **Never Fix now**,
  never a finding, never counted toward a pass or fail. It says clearly that symmetric and hash-based cryptography (AES-256, SHA-256, HMAC) is not affected in practice and needs no change, and links to the
  NIST post-quantum standards: [NIST Post-Quantum Cryptography](https://csrc.nist.gov/projects/post-quantum-cryptography)
  ([FIPS 203](https://csrc.nist.gov/pubs/fips/203/final) ML-KEM,
  [FIPS 204](https://csrc.nist.gov/pubs/fips/204/final) ML-DSA,
  [FIPS 205](https://csrc.nist.gov/pubs/fips/205/final) SLH-DSA). It names where to look, not
  what to switch to: no migration advice beyond the standards. *Reason (Sadiq): the 2 December
  2026 NSA/CISA/ONCD statement and the industry joint statement urging faster post-quantum
  migration.*
- **Docs note:** Himaya works alongside other guardrails (code review, platform security
  settings, dependency scanners, a professional audit), not instead of them. Stated in the README
  and `docs/VISION.md`.
- **Spec Kit extension (distribution):** offer Himaya as an extension for GitHub's Spec Kit, so
  promises and checks fit the spec-driven workflow. Publishing it is a 🔒 gate (it becomes public).

**Kept as it is:** double-spend races stay an **Unconfirmed lead** in universal mode
(`docs/UNIVERSAL.md`): timing bugs can't be reproduced reliably, so they are reported with the
safe-fix shape and never ranked Fix now. No double-spend check in batch 1.

### Then, moved from v0.1

These move to v0.2, after batch 1:
- **Guard recognition in code traces**: more of the guard forms real apps use (password helpers,
  key lookups, limits written in unusual ways), so code findings can return to Fix now. A new
  false-alarm rule only when the same form appears in at least 2 apps, always with a broken twin.
- **AI-01 and shared edge-function helpers**: follow an AI call into a helper imported from
  `supabase/functions/_shared/`.
- **Test speed: under 3 minutes (v0.2 goal).** About 3 minutes 40 seconds is accepted for v0.1 (Sadiq, 3 Dec
  2026); the rest of the time is the engine's own database starts and code reading.
- Turning a "not intended" answer into a typed promise where a kind fits.

## After v0.1 (not built now)
**v0.2 (planned in ARCHITECTURE: Planned layers):** the vaccine network (signed, data-only pattern packs; manual contribution), the public promise page (`himaya attest`), the fix library with grounded retrieval, Guard for other agents' hook systems (Cursor and others), and more promise kinds.

**After v0.1, outside the build:** the monthly AI builder league (`docs/LEAGUE.md`), started only when Sadiq decides.

**Also v0.2:** canary customers; earned autonomy for AI agents (v0.2–v0.3) (ARCHITECTURE: Planned layers).

**v0.3:** verifiable training environments for AI labs (Sadiq decides on commercial terms).

Other v0.2 candidates, in rough order: AI-04 (untrusted text in AI system instructions), deriving intended access rules from code and docs to check RLS matches intent (see `docs/RESEARCH.md`: Reparo), AGENT-04 (public error-reporting tokens feeding agents), external check packs (opt-in, pinned, hashed), an opt-in check of the user's global agent configs, live alerting for bursts of automated probing, more stacks (Firebase, Express, Django, Laravel).

---

## Progress log
<!-- One line per finished milestone: date · milestone · what now works · anything Sadiq should know -->
- 2026-11-24 · M0 · Project set up with strict TypeScript, linting, tests, CI (green on Node 22 and 24) and the build's done gate; private repo github.com/sadiqalisayedgit/himaya · Developed on Node 22 via nvm; the Mac's default Node 26 is untouched.
- 2026-11-24 · M1 · Eight fixture apps (shop, fixed shop, clinic, social, internal tool, promise-only, shield, injection) with all 42 weaknesses planted and tagged, inert planted configs, and tests · The roadmap's promise-store example policy turned out to be safe in real Postgres, so a genuinely broken variant is used (DECISIONS).
- 2026-11-24 · M2 · `himaya scan` reads any project safely (no links outside it, size and time limits, a database that can be stopped if a migration hangs, a catalog that migrations can't fake) and reports stack, packs, tables and files in about 7 s · No checks yet: those start in M3.
- 2026-11-25 · M2a · `himaya map` describes any project (languages, frameworks, routes, data stores, test and start commands) from its files alone, for Python, JS/TS, Go, Ruby, PHP, Java and more · New universal fixtures py-api (Python) and plain-node-api (plain Node); go-service skipped because Go isn't installed.
- 2026-11-25 · M2b · `himaya run` confirms problems only by running a reproduction written by a separate agent (three failures out of three), accepts a fix only if attack variants from yet another agent and the project's own tests pass, and labels every result Deep-checked, Confirmed by running or Unconfirmed lead · A live run with four Claude sub-agents found and fixed all five planted problems plus one real extra one, and exposed a Himaya bug that is now fixed (docs/PREVIEW.md).
- 2026-11-25 · M2c · Agent-written tests that name any outside host are refused before they run, runs refuse live payment, AI, cloud and email keys or remote databases (with .env.test guidance), and each role can only write where it's allowed · Static host checks can't see hosts built at run time; that limit is documented.
- 2026-11-25 · M3 · Himaya finds server secrets reaching the browser, secrets committed to the repo (including tokens in agent and MCP configs), and admin database clients that browser code can load, with no false alarms on the fixed shop, clinic, social app or internal tool · The roadmap's per-check "fixed" case arrives with fixes in M9; the fixed fixture stands in until then.
- 2026-11-25 · M4 · Himaya reads the database rules Postgres actually enforces and finds tables anyone can read, rules that let the wrong people in, private files in public buckets, users promoting themselves, shortcuts that skip row security, timing-leak conditions on shared tables, and live channels anyone can join · CHECKS.md's "update without WITH CHECK" turned out to be safe in Postgres, so the rule now checks what actually leaks (DECISIONS).
- 2026-11-25 · M4a · Owners' promises are checked on every scan: each database promise runs its full grid of people × actions in an in-memory copy of the database, with the first failing case in plain words, merged into the matching finding or reported as its own Fix-now item, plus `himaya promise list | check | explain | template` · The independent review found grids that could read Kept while broken (test values the schema rejected, empty hidden columns); every case now runs as the database owner first and checks legitimate use (DECISIONS).
- 2026-11-25 · M4b · Himaya Guard checks each edit and command a coding agent makes and blocks the worst ones with one plain sentence (switching off row security, opening a sensitive table to everyone, secret keys with public names, the admin client in browser code, granting a promised column, changing Himaya's own tests, installing known-bad or lookalike packages), lets 65 recorded ordinary edits through, and fails open · The review found false alarms on official packages and on commands that only read Himaya's tests; all fixed. Guard runs in about 0.16 s, but the documented `npx` command adds about 0.6 s (DECISIONS).
- 2026-11-25 · M4c · `himaya tripwire add` puts decoy paths and a lure key into a Next.js app on its own branch after a yes, with middleware that only watches; a hit alerts the owner's own webhook, `tripwire test` checks every trap, and the scan flags decoys that get linked · The review found writes through symlinks, a lure the deployed app couldn't read, and IP addresses that weren't fully shortened; all fixed and tested.
- 2026-11-25 · M4d · `himaya history` replays the project's git history read-only and says when each hole could have been used (start, end or still open, how many days, which sensitive data), which secrets are still in the history and must be rotated (masked), and writes an exposure report with the honest limits; Fix now items gain "Open for N days" · The review found that holes already fixed were missed and reopened holes overstated; every relevant commit is now replayed (bisection only past 40), and the suite went to four test processes to stay under two minutes.
- 2026-11-25 · M4e · `himaya diff` says in plain English what a change does to who can see and do what (🔓 wider, 🔒 narrower, ⚠️ a broken promise, ? couldn't check), and `guard --stop` keeps the user's coding agent from finishing while it breaks a promise, shows wider access once, and never traps it · The review found changes the diff couldn't see (policies made in loops, bulk revokes, quoted names, `profiles`) and ways round the gate (committing first); all fixed and tested. AGENT-01's part moves to M7c (DECISIONS).
- 2026-11-25 · M4f · AI hunters suggest rules for each part of the app, Himaya checks every suggestion like a saved promise, and the owner answers the ones that don't hold before anything becomes a problem; a live run with three Claude sub-agents found the order-items hole no check names · The review found that `hunt check` could delete any JSON file and that `confirm` trusted an editable file; both fixed. `verify` on the confirmed promise comes with M9.
- 2026-11-25 · M4g · `docs/PREVIEW.md` shows all eight scenes from real runs: scan, the broken promise no check names, 30 days of open orders, Guard's block, a tripwire alert, the one-line consequence diff, hunt mode and universal mode · Running it found a masking bug that hid the word "Broken" after promise ids; fixed with a test.
- 2026-11-25 · M4g gate · Sadiq chose not to show the preview to founders yet; nothing outward was done.
- 2026-11-26 · M5 · Himaya now finds writes with no login check, admin areas guarded only in the browser, records anyone can read by changing the ID, login redirects to any website, apps with private data and no login, and visitor text reaching SQL, HTML, shell, server-side fetches or file paths; `admin-only-action` promises are checked and `himaya surfaces` lists routes and server actions · The review found login checks that never refused, helpers matched by name, and middleware counted for paths it doesn't cover; all fixed with tests. The laptop is running at 22% CPU speed (heat), so the full suite took 41 minutes one file at a time: 265 of 267 tests pass, and the two that fail only exceeded time limits.
- 2026-11-26 · M6 · Himaya now finds prices the buyer can change, payment webhooks anyone can fake, orders marked paid for less than their price or from the browser, payment messages handled twice, and refunds that let customers keep points or credit; `server-price` promises are checked, Guard blocks new unsigned payment webhooks, and hunt mode lists checkout flows · The review found false alarms (Price IDs, non-payment webhooks, tasks marked "completed") and checks that passed too easily (signature checks in comments, any mention of points in a refund handler); all fixed with tests. On the throttled laptop every test passes except the diff's 30-second budget check (30.6 s), which passed at normal speed.
- 2026-11-26 · M7 · Himaya now finds missing browser protections, logins, codes, checkout and forms with no rate limit, server input used unchecked, public source maps, secrets or customer details in logs, raw errors shown to visitors, security events nobody records, guessable codes and home-made crypto, and private files (.env, database dumps, keys) served from the website · The review found a hardcoded secret shown in a finding's evidence (now masked, with a test), a served .git folder that was missed, and false alarms on Gravatar hashes, Keynote files and form-field checks; all fixed. On the throttled laptop 301 of 303 tests pass; the other two only exceeded time limits.
- 2026-11-29 · M7b · Himaya now finds AI features anyone can use without limits (and reminds you to set a spend cap), AI answers that flow into web pages, database queries, commands, redirects or requests, AI tools that can change other people's data or move money without the user confirming, and assistants that read strangers' content, reach private data and act on their own; "the AI asks first" promises are checked and AI tools appear in hunt mode · The review found ways the checks could be fooled (JSON.parse counted as cleaning, a comment counted as a confirmation, Prisma tools reading as kept) and LangChain agents that were missed; all fixed with tests. The laptop is back to full speed: the whole suite passes in under three minutes with two test processes.
- 2026-11-29 · M7c · Himaya now finds coding-agent settings that run code when a project is opened (MCP servers, hooks, folder-open tasks, skills that fetch), agents given full powers (including in CI with secrets), unpinned extensions, hidden or planted instructions for AI tools and redirected AI endpoints (Guard blocks new hidden characters in instruction files), missing automatic updates, missing lockfiles, known-vulnerable versions (from shipped shield data, or the npm registry with --online) and fake or lookalike packages · The review found false alarms on ordinary AGENTS.md files and two ways a key could be printed (an empty base URL line, keys passed as plain arguments); all fixed with tests. Himaya passes its own new checks. The suite takes about 2½ minutes again with the new tests.
- 2026-11-30 · M7d · Himaya can now add a stopgap shield for a library flaw: a small, tested guard at the app's front door that refuses only the dangerous request shape until the upgrade lands, on a branch after a yes; `shield test` and `verify SHIELD:` prove it blocks the shape and lets every ordinary request through; it says when a shield is no longer needed and removes it cleanly. The one shipped definition (the Next.js middleware bypass) is honest that middleware can't stop it and gives steps instead · The review found the suite could pass a guard that didn't return the block, and shields on Next.js versions whose middleware can be skipped; all fixed with tests. Building the suite also fixed how Himaya reads middleware matchers.
- 2026-11-30 · M7e · Himaya now checks Lovable-style apps (React + Vite with Supabase Edge Functions): browser code under src/, edge functions as server code in every common shape (named handlers, Hono), Deno-style imports, and what Vite really ships to the browser; lovable-app reports exactly its four planted problems · The review found missed handler shapes, a wrong headers finding on every Lovable-hosted app, false alarms on Supabase's recommended edge pattern and on other Vite frameworks; all fixed with tests. One vulnerable-store finding that was never planted (HARD-03 on its unsigned Stripe webhook, already PAY-02) is gone. The edge-function fixes move to M9 with every other fix.
- 2026-11-30 · M7f · Himaya can now add pattern alerts to an app, after a yes and on a branch: a table only the server can reach, a small helper, and one-line calls where its checks already look, so the owner hears about record harvesting, AI abuse, login guessing and probing. Alerts only, a learning week first, keys stored as hashes, and everything stays in the owner's database and webhook. `watch test` proves each pattern fires exactly once at its threshold, and `watch remove` takes it all out cleanly · The review found an inserted line that could change an app's behaviour, a way to hide harvesting with a made-up token, and personal data in stored addresses; all fixed with tests.
- 2026-11-30 · M8 · Himaya's report now ranks findings into at most three Fix now items, a one-line Next up for every other critical problem, then Later, Ignored (each with the owner's reason) and Checked and fine. It comes as terminal text, JSON, or SARIF for GitHub code scanning (checked against the official 2.1.0 schema), adds the builder's "check this yourself" reminders, and `--fail-on` blocks a deploy at the chosen level. Ignores and check-switching settings changed on a branch are reported first and don't pass the gate until merged · The review found the gate passing when the database couldn't be read, an ignore added on a branch silencing the gate, a broken promise hidden by ignoring its check, and himaya.md text able to forge a summary line; all fixed with tests.
- 2026-11-30 · M8b · `himaya threats` now shows the app against each of the seven AI threat tracks (Defended, At risk with the findings, Not fully checked, Not applicable, or not yet covered), always with each track's own gaps from THREATS.md and the review date, in the terminal or as JSON; `himaya catalog --json` lists every check and track with plain descriptions and keywords for agents. The track file is generated from THREATS.md during the build, strictly; vulnerable-store is At risk on all seven and secure-store Defended on all seven · The review found tracks wrongly Defended or Not applicable for apps calling AI without an SDK, mixed-language projects, monorepos and partly read databases, and a misspelt gaps marker able to drop a gap silently; all fixed with tests. A new test also caught a DEPS-03 track tag that disagreed with THREATS.md.
- 2026-11-30 · M9 · Himaya now writes a fix for every check as a patch file, with a proof the engine owns: `verify` runs the attacks on the default branch (they must work there) and on the fix branch (they must be refused, including ones held back at random), checks the owner can still use the app, re-scans for siblings, and runs the app's own code only in a locked-down local harness; promise fixes and `verify --together` work the same way · The review found that a fix branch could ignore its own finding, change the test command, pass by opening another door, or reach the harness; all now caught with tests. The suite takes about 3 minutes 10 seconds, over the two-minute rule.
- 2026-12-01 · M10 · `himaya init` now sets Himaya up in any project (pinned install, the skill for Claude Code, a section for other agents, a profile from five questions with promises the owner confirms, and, after a yes, short security rules and Guard); `init --ci` adds GitHub checks that block serious problems and need the owner's own approval for changes to Himaya's files or wider access, plus a plain-English comment on each pull request; `himaya ci`, `explain`, `profile --template` and an MCP server work · The review found that a pull request could swap the Himaya the workflow installs, and several places the gate failed open (git errors, access it couldn't check, other workflows, hooks switched off); the workflow now runs Himaya from the base commit and each gap is closed with a test. The suite takes about 3 min 50 s, over the two-minute rule.
- 2026-12-01 · M11 · `docs/DEMO.md` now shows all twenty scenarios run for real (`npm run demo` drives the `himaya` command on temporary copies of the fixtures; the hunt and the any-language loop were run live with AI sub-agents and recorded unedited), every verified fix passing its attack tests · Running it found and fixed real bugs: the universal loop refused every correct Node fix (it misread code as domain names) and rejected correct Python reproductions; `fix` gave a confusing answer for files git doesn't track. The review then caught a bypass in the first host-check repair and some overclaiming demo wording; all fixed with tests. Known gap recorded: PAY-03 can't yet prove a fix on a Stripe webhook whose orders table stores no amount.
- 2026-12-01 · M12 · Himaya now scans its own code clean (its one deliberately unsafe test example ignored with Sadiq's reason), a fresh install with Guard and tripwires is clean, and `docs/AUDIT.md` shows every self-defence control and product rule with its evidence · The independent review found that an AI fixer could fake a passing fix in one line, that Himaya's files under an app's `src/` folder weren't protected, and that the skill let an agent give the owner's yes itself; all fixed with tests. A read-only run on one of Sadiq's real projects finished in about 12 seconds and showed where a first scan without a profile is too loud. Not met: the two-minute test-suite goal (about 4.5 minutes).
- 2026-12-01 · M13 (built, waiting on Sadiq) · Release guards in CI (no install scripts in Himaya or its runtime dependencies, package contents checked against an allow-list, workflows pinned with per-workflow write scopes, no invisible characters), CODEOWNERS, a tag-only release workflow with trusted publishing, provenance and an approval environment, the monthly threat-review issue, final README and CHANGELOG, version 0.1.0; real-world false alarms fixed · Branch protection and the approval environment need a public repo on GitHub's free plan; the passkey, npm and three release questions are Sadiq's (docs/RELEASE.md).
- 2026-12-02 · Precision phase · Read-only scans of 18 public Lovable apps: Fix now false alarms fell from 49% (18 of 37) to 8% (2 of 25), no real item lost, a crash on a huge test folder fixed; every fix has look-alike and broken-twin tests (docs/PRECISION.md) · No new checks. Whether to tell those apps' owners is Sadiq's decision.
