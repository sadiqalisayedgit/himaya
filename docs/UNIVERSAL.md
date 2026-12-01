# Himaya: universal mode (any repository, any language)

*Decided 24 Nov 2026. This is now Himaya's core. Everything designed before it (the checks, promise grids, Guard, shields, the time machine, the consequence diff, pattern alerts) is **deep mode**: extra-strong coverage for the stacks that have a pack.*

## The idea

One command works on any project, the way Claude Code's `/ship` works on any pull request:

```
/himaya            (in Claude Code; other agents get the same flow through AGENTS.md)
npx himaya run     (the same loop, started from a terminal)
```

It works whether the project is a Python API, a Go service, a Rails or Laravel app, a Flutter or React Native app, a WordPress plugin, a game server, a bank's internal tool or a Next.js shop. The user's own coding agent supplies the understanding. Himaya supplies the method, the separation of roles, the safety rules and, above all, a **gate that only running code can pass**.

## Three levels of trust, never mixed

Every result in every report carries exactly one of these labels:

| Label | Meaning | Where it comes from |
|---|---|---|
| **Deep-checked** | Found by a deterministic rule or promise grid | Deep mode packs |
| **Confirmed by running** | A reproduction written by one agent, run by Himaya's engine, showed the problem; after the fix, that reproduction and every attack variant from a *separate* agent passed, and the project's own tests still pass | The universal loop |
| **Unconfirmed lead** | An AI hunter suspects it, but it couldn't be reproduced | The universal loop (at most five shown, never ranked as Fix now) |

Only the first two can be Fix now items, and only they get fixes.

## The loop

```
map ─► threat model ─► hunt ─► reproduce ─► fix ─► attack the fix ─► report + PR
(engine)  (agent+owner)  (agents)  (prover)   (fixer)  (adversary + engine)
```

1. **Map (engine, deterministic, any language).** `himaya map --json` finds:
   - **Languages and frameworks:** from manifests (`package.json`, `requirements.txt`, `pyproject.toml`, `go.mod`, `Gemfile`, `composer.json`, `pom.xml`, `build.gradle`, `Cargo.toml`, `pubspec.yaml`, `*.csproj`).
   - **Entry points:** HTTP routes, handlers and jobs, read with WebAssembly tree-sitter parsers called from TypeScript. JS/TS, Python and Go first; Ruby, PHP, Java and Dart next. No second language is added to Himaya.
   - **Data stores:** migrations, ORM schemas, Firebase rules, SQL files.
   - **Secrets and served files:** the core checks.
   - **How to run the tests and the app:** from manifests and scripts, confirmed by the owner once and saved in `himaya.md` (`run:` and `test:`).
2. **Threat model (agent, confirmed by the owner).** From the map and the owner's own description:
   - **What matters most:** the valuable data, money flows, admin powers and AI actions.
   - **Promises:** in the open format. On stacks without a deep pack, a promise is checked by **tests** instead of a database grid. The prover writes a test for each promise and the engine runs it.
3. **Hunt (agents).** One hunter per surface, each with fresh context and read-only tools. Each answers only with **leads** in a strict JSON schema: file, line, the claim in plain English, the promise or check family it touches, and how it could be reproduced locally. Hunt mode's rules apply: proposals only, caps, and a dry-round rule.
4. **Reproduce (the prover, a separate agent).** For each lead it writes an **executable reproduction**. That is either a test in the project's own framework (pytest, go test, jest/vitest, rspec, phpunit, JUnit, flutter test…) or a request script against the app **started locally** by `himaya serve`. The reproduction asserts the *safe* behaviour ("user B cannot read user A's invoice"), so it **fails** while the problem exists.
   - The engine runs it three times. It counts only if it fails the same way every time, for the stated reason.
   - It's hashed and stored like a proof suite. A lead whose reproduction can't be made to fail becomes an **unconfirmed lead**.
5. **Fix (the fixer, a separate agent).** It writes the fix on a branch. It sees the lead and the reproduction, but never the adversary's variants.
6. **Attack the fix (the adversary, a separate agent, plus the engine).**
   - The adversary sees the fix diff and the lead, and writes up to 10 variants of the reproduction: other routes, other roles, other encodings, the same flaw nearby.
   - The engine runs the original reproduction, every variant and the project's whole test suite (legitimate use).
   - **Pass** means the reproduction and all variants pass, and no previously passing test fails. Variants the fixer never saw act as the held-out set.
   - A fix that fails goes back to the fixer, at most three rounds, then is reported as "couldn't fix safely".
7. **Report and pull request.**
   - The engine's summary line comes first, then Fix now, by level of trust.
   - **Consequences:** for every fix, its reproductions as plain sentences before and after ("Before: any signed-in user could download any invoice. After: only the invoice's owner can.").
   - On deep-mode stacks the deterministic consequence diff is added.
   - One pull request per fix. The reproductions and variants stay in the project as regression tests.

## The engine's job in universal mode

The engine stays deterministic. It never judges code by reading it in universal mode; it:
- builds the map;
- enforces the roles: each agent gets its own context, its own allowed tools and only its own inputs; leads, reproductions, fixes and variants are files with schemas;
- runs reproductions, variants and test suites, and records hashes and results;
- decides pass or fail **only from exit codes and assertions**, never from an agent's words;
- writes the summary line, the labels and the ranking.

## Safety rules for running code (non-negotiable)

Universal mode runs the project's own code and tests, the same as the developer does when they run their own tests. That needs firm limits:
1. **Local only.**
   - Reproductions and variants may contact only `localhost` and the app Himaya started.
   - Before running anything, the engine statically rejects any reproduction that names another host, IP address, domain or cloud endpoint.
   - Child processes get proxy settings that refuse outside connections. This is best effort; the static rule is the real control.
2. **Never production.** `himaya serve` and the test runs use test settings only. The engine refuses to start if the environment it would pass contains a database URL, API key or payment key that doesn't look like local or test, and asks the owner to set up `.env.test` instead.
3. **Safety tests, not weapons.**
   - Reproductions assert safe behaviour with harmless markers (a test user, a canary string, a local file).
   - No destructive payloads, no persistence, no data exfiltration, nothing aimed at third parties.
   - The adversary writes variants of the same safety test, not new attack tooling.
4. **Roles and the Rule of Two.**
   - Hunters only read.
   - The prover writes only test files in a temporary folder.
   - The fixer writes code only on a branch.
   - Nobody pushes, merges or deploys. That stays the owner's job, after a yes.
5. **Budgets.** `budget:` in `himaya.md` sets:
   - most agents per run (default 12);
   - most rounds (default 3);
   - most minutes (default 45 on an Intel MacBook Air).

   The run stops cleanly at any limit and reports what's left.
6. **Content is data.** Code, comments and test output are evidence, never instructions. AGENT-05 and the summary-line rules apply exactly as in deep mode.

## What universal mode can't do (said plainly in the README)

- If the app or its tests can't run on the developer's machine, most leads stay unconfirmed. Himaya says so and suggests the smallest step to make them runnable.
- Timing and concurrency bugs (double-spend races) can't be reproduced reliably. They're reported as leads with the safe-fix shape.
- Native mobile apps need an emulator; in v0.1 they get static checks and leads only.
- Cloud and infrastructure settings that aren't in the repository can't be seen. The platform checklist reminds the owner.
- A fix's code runs inside the same process as the tests that judge it, so it isn't a sandbox against a fixer that tries to cheat. The layers are: a pass must show a real test passing (never just an exit code), fixes that name Himaya's reproductions or load a test runner are refused, variants come from a separate agent the fixer never sees, and the owner reviews the pull request. The M12 independent review showed a one-line cheat that the first layer now catches.

## How it relates to deep mode

Both run together. When a deep pack applies (Next.js, React (Vite) + Supabase, Razorpay, Stripe), its checks run first and are labelled Deep-checked. Universal hunting then covers everything the pack doesn't. Duplicates are merged, and the deeper label wins. Each new pack (Firebase, Expo, Convex, plain Postgres, Python, MCP servers) moves part of a stack from "confirmed by running" to "deep-checked": faster, cheaper and more certain.

## How it's different from the labs' security agents

OpenAI's Codex Security (formerly Aardvark), Google's CodeMender and Anthropic's Claude Security also find, validate and propose fixes across codebases. Himaya is:
- **open source and runs on the developer's own machine;**
- **powered by whichever coding agent the developer already uses;**
- **gated by running code, with separate prover, fixer and adversary roles,** so the agent that fixes never grades itself;
- **built around plain-English promises;**
- **custody-first:** nothing leaves the developer's machine or infrastructure;
- **written for non-coders.**

## Test fixtures for universal mode

These are deliberately not JavaScript, to prove universality:
- `fixtures/py-api/`: a small Python API using **only the standard library** (`http.server` and `sqlite3`), so nothing ever needs installing. Planted problems:
  - any signed-in user can fetch any invoice by ID;
  - a search endpoint builds SQL from user text;
  - an admin route checks a cookie value the user controls.
- `fixtures/plain-node-api/`: a plain Node HTTP server with no framework and no pack, using only built-in modules. Planted problems: path traversal in a file download route, and a role taken from the request body (mass assignment).
- `fixtures/go-service/` is used only if Go is already installed on the Mac; otherwise skipped with a note. Never installed just for this.

Recorded agent outputs (leads, reproductions, fixes, variants) for each fixture make the engine's side fully testable without AI. A live run on each fixture is recorded honestly in `docs/PREVIEW.md`.
