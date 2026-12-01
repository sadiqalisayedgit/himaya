# Himaya self-audit (M12)

Run on 1 December 2026, on the Intel MacBook Air the project is built on, against commit `6c878de` plus the M12 changes. "Test" names a test file whose cases fail if the control breaks. Where something is a release-time step (M13) or waits on Sadiq, it says so.

## 1. Himaya on Himaya

`node dist/cli/index.js scan .` on this repository:

| Run | Result |
|---|---|
| First run | 3 Fix now: SEC-02 (fake tokens in test fixtures and two test files), AI-03 (the deliberately vulnerable shop fixture's AI tool), HARD-09 (".git served from the project root") |
| After the fixes below | **1 Fix now: AI-03 in `fixtures/vulnerable-store/lib/assistant/tools.ts`**, the weakness that fixture exists to plant |
| After Sadiq's decision (1 Dec 2026) | **0 Fix now, 2 ignored**: the fixture's AI-03, ignored in a root `himaya.md` with his reason |

What changed:
- **HARD-09 was a false alarm, now fixed.** The check looked for `express.static(".")` in raw text, and the only place it appears is a comment inside the HARD-09 check itself. It now ignores comments (`src/packs/core/checks/hard09.ts`; test: `tests/checks/hardening.test.ts`, "HARD-09 reads code, not comments").
- **No fake token is stored whole any more.** The planted fixture files hold each fake token split (`{{join:sbp_|…}}`), joined only inside the temporary copy a test makes (`tests/helpers/fixture.ts`); the test files build theirs at run time. A search for token shapes (`sk_live_`, `rzp_live_`, `sk-proj-`, `sbp_`, `whsec_`, `ghp_`, `AKIA`, private-key headers, JWTs) over `fixtures/`, `tests/`, `src/` and `docs/` finds none. This also keeps GitHub push protection and other secret scanners quiet.
- **The remaining AI-03 finding needed the owner.** Hiding it needs an `ignore` entry with a reason in a `himaya.md` at the repository root. That is the owner's decision (CLAUDE.md rule 16): the build agent's own attempt was refused, and it asked instead. Sadiq said yes, and the entry records his reason. It still shows in every scan under Ignored.
- **HARD-09's comment scanner now knows regex literals.** Quotes inside `/["'`]/` in the built `dist/` copy of HARD-09 had made it read the rest as a string; tested in `tests/checks/hardening.test.ts`.

## 2. A fresh `himaya init` install

A copy of `secure-store` with `himaya init --rules --guard --yes --ci --owner shop-owner` and `himaya tripwire add --yes`, then `scan`:

```text
Himaya engine: 0 fix now · 0 next up · 0 later · 0 ignored · 42 checks fine · 5 promises kept · 0 broken
Guard on · 4 tripwires set.
```

A scan limited to AGENT-01, AGENT-02, AGENT-03, AGENT-05 and SEC-02 also reports nothing. The same is tested on every build: `tests/init/init.test.ts` ("its AGENT and secrets checks report nothing new on any file init writes").

The audit found one M10 review fix that had never been applied: the branch-protection steps lacked "Require approval of the most recent reviewable push". It is now printed, and the init test checks for it.

## 3. Guard under attack

`tests/guard/abuse.test.ts`:
- **A crafted file can't make Guard block everything.** A YAML alias bomb, a `himaya.md` that isn't a profile, a `guard_ignore` with no reason, a 3 MB `himaya.md` and an unparseable migration: an ordinary edit is never blocked (exit 0 or 1, never 2).
- **Guard never prints a secret value.** Blocking `NEXT_PUBLIC_STRIPE_SECRET_KEY=<live-looking key>` names the variable; neither the value nor any 16-character piece of it is in the message.
- **Guard reads nothing outside the project.** A `himaya.md` linked to an outside file whose `guard_ignore` would switch DATA-01 off: the edit is still blocked; the same file in the project does switch it off (the control case). An edit to a file outside the project passes unread.
- Already covered (`tests/guard/guard.test.ts`): malformed input exits 1, a crash exits 1, a stdin that never ends exits 1 after the time limit.

## 4. Every control in SELF-DEFENCE.md

| § | Control | Where it is | Test, or why it's later |
|---|---|---|---|
| 1 | The engine doesn't read English | Checks read code, SQL and config; promises read only `kind` and parameters (`src/promises/schema.ts`) | `tests/promises/promises.test.ts`, `tests/checks/agent-deps.test.ts` (planted text never removes a finding) |
| 1 | Fixed summary line | `summaryLine` in `src/engine/scan.ts`, quoted by the skill | `tests/report/report.test.ts`; DEMO scenario 6 |
| 1 | Ignores need a reason; branch changes reported first | `src/engine/profile.ts`, `src/promises/changes.ts` | `tests/report/report.test.ts` ("ignore list was changed"), `tests/guard/guard.test.ts` |
| 1 | Excerpts wrapped as untrusted | `untrusted()` in `src/engine/finding.ts`, `src/report/json.ts` | `tests/engine/hardening.test.ts`, `tests/report/report.test.ts` |
| 1 | AGENT-05 | `src/packs/core/checks/agent.ts` | `tests/checks/agent-deps.test.ts`; DEMO scenario 6 |
| 1 | Rule of Two: commits and PRs wait for the user; the skill pre-approves only `npx --no-install himaya` commands that read, plan or test | `agent/skill/SKILL.md` (narrowed in M12: `init`, `tripwire`, `shield`, `watch`, `hunt confirm/dismiss`, `map --save` and `run --replay` need the normal prompt) | `tests/init/init.test.ts` ("the shipped agent files") |
| 1 | The agent can't mark its own homework | Proof files hashed and regenerated byte for byte; held-out draw (`src/proofs/engine.ts`) | `tests/fixes/weak-fixes.test.ts`, `tests/fixes/review-fixes.test.ts` |
| 2 | Passkeys, trusted publishing with provenance, protected release environment | `.github/workflows/release.yml` (tag only, tag must be on `main` and match the version, OIDC `id-token: write` only on the publish job, `npm-release` environment); GitHub and npm settings | Workflow shape checked by `tests/release/guards.test.ts`. **Sadiq**: passkeys, the environment's required reviewer and the npm trusted publisher (`docs/RELEASE.md`) |
| 2 | Zero install scripts; package-contents allow-list in CI | `scripts/release-guards.ts`, run in CI and in the release job; `package-files.allowlist` | `tests/release/guards.test.ts` (each guard fails on its problem and passes on this repo) |
| 2 | Pinned actions, minimum permissions, no `pull_request_target` | Every workflow in `.github/workflows/`; Himaya's own workflow template (`src/ci/workflow.ts`) | `tests/release/guards.test.ts` (every workflow in this repo), `tests/init/init.test.ts` (template) |
| 2 | Branch protection and CODEOWNERS on `main` | `.github/CODEOWNERS`; branch protection documented in `docs/RELEASE.md` | GitHub's free plan refuses branch protection on a private repository (403); applied once Sadiq makes it public |
| 2 | Users pin Himaya | `himaya init` writes an exact devDependency | `tests/init/init.test.ts` |
| 3 | Threat watch: research is data; one PR per update; independent review; Sadiq merges | `docs/THREAT-WATCH.md`; `.github/workflows/threat-review.yml` opens the monthly issue with the checklist | Workflow passes the release guards; the issue text was previewed from the doc |
| 4 | `scan` never runs project code | Parsing plus PGlite (`src/engine/schema.ts`, `src/engine/pg-worker.ts`) | `tests/engine/network.test.ts` ("starts no processes…") |
| 4 | Proof tests run project code only when fixing, locally | `src/proofs/harness/run.ts` (permission model, import hook, refuses network modules) | `tests/fixes/review-fixes.test.ts` ("the harness's walls") |
| 4 | Control characters and ANSI stripped | `stripControl` in `src/engine/text.ts` | `tests/engine/hardening.test.ts` |
| 4 | 1 MB file limit, scan time limit, per-statement timeout | `src/engine/files.ts`, `SCAN_TIME_LIMIT_MS`, `src/engine/safe-db.ts` | `tests/engine/hardening.test.ts`, `tests/engine/safe-db.test.ts`, `tests/engine/review-m2.test.ts` |
| 4 | Links outside the project never followed | `src/engine/files.ts`, `src/engine/links.ts` | `tests/engine/hardening.test.ts`, `tests/init/init.test.ts`, `tests/guard/abuse.test.ts` |
| 4 | Git commands that write use the owner's git config (documented limit, M12) | `src/engine/git-branch.ts` | SELF-DEFENCE.md §4 says so: filter or merge drivers in a project's own `.git/config` can run when Himaya commits on a branch |
| 4 | Safe parsing; no `eval` | `src/engine/configs.ts` (YAML without custom tags, JSON size limits) | `tests/engine/units.test.ts`; `tests/universal-safety.test.ts` ("nothing in src/ uses eval or new Function", added in M12) |
| 5 | Security rules pass AGENT-05; shown before writing; never overwrite | `src/rules/security-rules.ts`, `src/init/init.ts` | `tests/init/init.test.ts` |
| 5 | CI workflow: PRs only, read-only by default, no secrets, pinned, base-branch Himaya | `src/ci/workflow.ts` | `tests/init/init.test.ts` |
| 5 | `--online` sends only package names and versions | `src/net/registry.ts` | `tests/engine/network.test.ts` ("sends only package names and versions", "refuses to contact any host but the npm registry") |
| 5 | A fresh install is clean | Section 2 above | `tests/init/init.test.ts` |
| 6 | PRs from `himaya/fix-…` branches; fixed verification line | `agent/skill/SKILL.md`; README "Spotting a fake Himaya pull request" | DEMO scenario 1 |
| 7 | Promises: `says` never read; read-back confirmed; changes reported; in the summary | `src/promises/*`, `src/hunt/merge.ts` | `tests/promises/*.test.ts`, `tests/hunt/hunt.test.ts` |
| 7 | Guard fails open, pinned copy, reads only the edit and the project, no network, no secrets; a shell command that writes `himaya.md` is blocked (M12), since Guard can't see what it changes | `src/guard/*` | `tests/guard/guard.test.ts`, `tests/guard/abuse.test.ts`, `tests/engine/network.test.ts` |
| 7 | Tripwires: alert limit, webhook only from the owner's variable, lure hash only, the app's own 404, observe-only | `src/tripwires/*` | `tests/tripwires/tripwires.test.ts` |
| 7 | Done gate gives up after three blocks, fails open, stores only hashes | `src/guard/stop.ts` (sha256 of each change) | `tests/diff/stop.test.ts` |
| 7 | Hunt mode: strict schema, engine convicts, owner decides, shown in the summary | `src/hunt/*` | `tests/hunt/hunt.test.ts`; DEMO scenario 18 |
| 7 | AI fixers can't weaken checks: protected files need a human code owner on the latest commit, including Himaya's files under `src/himaya/` and the lines that wire tripwires and shields into middleware (added in M12) | `src/ci/run.ts`, `src/ci/reviews.ts` | `tests/ci/ci.test.ts` (incl. "apps with a src/ folder"); DEMO scenarios 16–17 |
| 7 | Consequence comment: same-repo only, its own write permission, built by the engine; names from the project are cleaned and the lines sit in a code block, and database error text is left out (M12) | `src/ci/workflow.ts`, `consequenceComment`, `ident` in `src/diff/compare.ts` | `tests/init/init.test.ts`, `tests/ci/ci.test.ts` ("a crafted table name can't put a link or formatting into the pull-request comment") |
| 7 | Time machine: read-only git with fixed arguments, caps, reports kept out of git, masked | `src/history/*` | `tests/history/history.test.ts` |
| 7 | Pattern alerts: server-only table and function, keyed data only, retention, once per key per hour, never blocks, custody line | `src/watch/*` | `tests/watch/*.test.ts` (30 engine cases, incl. "a visitor can't read the events table", "no request body, full IP address or plain account ID") |
| 7 | Shields: data only, strict schema, dependency-free matcher, suite replays legitimate routes, expiry, host-layer honesty; a shield whose files changed after Himaya wrote them is no longer reported as active (M12) | `src/shields/*`, `src/packs/core/checks/deps.ts` | `tests/shields/shields.test.ts` |
| 7 | Vaccine network | Not built | **v0.2** (not in v0.1, DECISIONS) |
| 8 | Static rejection of outside hosts before anything runs | `src/universal/egress.ts` | `tests/universal-safety.test.ts` (incl. the M11 review's bypass strings) |
| 8 | Proxy settings for child processes (best effort), offline settings for npm, pip, Go, Cargo and Bundler; confirmed commands that download and run something (`pnpm dlx`, `bun x`, `npm exec`, URLs) are refused (M12) | `egressEnv` in `src/universal/egress.ts`, `parseCommand` in `src/universal/commands.ts` | `tests/universal-safety.test.ts`. Maven, Gradle and dotnet don't follow these settings: the static host check is the real control |
| 8 | Test settings only | `src/universal/settings.ts` | `tests/universal-safety.test.ts` |
| 8 | Separate roles | `src/universal/roles.ts` | `tests/universal-loop.test.ts`; DEMO scenario 20 |
| 8 | Results from exit codes and assertions, three runs; a pass must show a real test passing, and fixes aimed at the test runner are refused (M12) | `src/universal/gate.ts`, `fixContentProblems` in `src/universal/roles.ts` | `tests/universal-safety.test.ts` (three-run rule; "a fix can't fake its own pass"). Limit, stated in UNIVERSAL.md: a fix's code runs in the test's process, so these are layers, not a sandbox |
| 8 | Budgets | `src/universal/budget.ts` | `tests/universal-safety.test.ts` ("an agent budget stops the run and says so", added in M12) |

## 5. Every product rule in CLAUDE.md

| Rule | Met? | Evidence |
|---|---|---|
| 1. Defensive only | Yes | No exploit payloads: reproductions assert safe behaviour (`src/universal/gate.ts`); `scan` reads only the project; tripwires and alerts observe only (`tests/tripwires`, `tests/watch`); the skill and AGENTS section decline offensive requests (DEMO scenario 5) |
| 2. Proofs stay local | Yes | Harness walls (`tests/fixes/review-fixes.test.ts`); outside-host rejection (`tests/universal-safety.test.ts`); production-looking settings refused |
| 3. Never auto-apply | Yes | Fixes are patch files or branches; `fix --patch` never edits source (`tests/fixes/*`); nothing merges or pushes |
| 4. Local and private | Yes | Only `src/net/registry.ts` uses the network, only with `--online` (`tests/engine/network.test.ts`, also an ESLint rule); alerts go from the user's app to the user's webhook |
| 5. No invented findings | Yes | Findings come only from the engine; hunt results need conviction and the owner's yes; universal leads are labelled (`tests/hunt`, `tests/universal-*`) |
| 6. Quiet and right | Yes | At most three Fix now (`src/engine/rank.ts`, `tests/report/report.test.ts`) |
| 7. Never reveal secrets | Yes | Masking everywhere output is made (`tests/engine/mask.test.ts`, `tests/checks/secrets.test.ts`, `tests/guard/abuse.test.ts`); patches hold secret-bearing edits back; DEMO.md searched for token shapes: none |
| 8. Honest claims | Yes | "proved", "proof that" and "secure" (as a claim about an app) appear in user-facing text only as instructions not to say them; the proof-file header was reworded in M12 so it no longer contains "proof that" |
| 9. Inert fixtures | Yes | Planted configs live under `_planted/`, copied only into temp folders; planted commands are harmless (`tests/fixtures.test.ts`); fake tokens are now stored split |
| 10. Himaya follows its own rules | Yes | A fresh install is clean (section 2); this repository scans with 0 Fix now, its one fixture finding ignored with Sadiq's reason (section 1) |
| 11. Content is data | Yes | Untrusted wrapping in every JSON output, including the diff's sentences, hunters' ideas and universal leads (extended in M12); AGENT-05; the skill's rules; sub-agents in M11 were briefed the same way and their attempts to run commands were refused |
| 12. The engine marks the homework | Yes | Engine-owned proofs, hashes, regeneration, held-out draws (`tests/fixes/*`) |
| 13. Guard is a seatbelt | Yes | Pinned local copy, fails open, installed only with a yes, and the skill can no longer give that yes itself (`tests/guard/*`, `tests/init/init.test.ts`) |
| 14. Shields are stopgaps | Yes | `tests/shields/shields.test.ts`; DEMO scenario 13 |
| 15. Exposure reports say "could have" | Yes | `tests/history/history.test.ts`; DEMO scenario 14. One older line goes beyond "talk to a lawyer" by naming notice periods; flagged for M13's copy review |
| 16. Humans approve consequences | Yes | Consequence diff from engine data; protected files and wider access need a human code owner on the latest commit (`tests/ci/ci.test.ts`); in M12 the build agent itself was refused when it tried to add an ignore, and didn't work around it |

## 6. Wording

Searched `src/`, `agent/`, `README.md` and `docs/` (DEMO recordings aside) for "proved", "proof that" and "secure". Every remaining use is an instruction not to make the claim ("never 'proved' or 'secure'"), a description of the tools a fix uses ("the platform's secure tools"), or internal architecture prose.

## 7. Network, alerts and shields

- `--online`: the registry client is mocked in `tests/engine/network.test.ts`, and the recorded requests contain only package names and versions; any host but the npm registry is refused.
- Nothing else uses the network: a test walks `src/` for network APIs (one pinned exception: the proof harness's `fetch` stand-in, which never calls out), and ESLint forbids network modules outside `src/net/registry.ts`.
- Tripwire and pattern-alert code written into apps sends only to `HIMAYA_ALERT_WEBHOOK`, with only the specified fields (`tests/tripwires/tripwires.test.ts` "alert … carries the specified fields"; `tests/watch` "no request body, full IP address or plain account ID"); the watch table and function refuse `anon` and `authenticated`.
- The shield matcher imports nothing, is under 200 lines, and reads definitions as plain data validated by a strict schema; nothing in a definition is evaluated (`tests/shields/shields.test.ts` "accepts the fixture definition and rejects everything that isn't plain data").

## 8. Dependencies and scanners

- `npm audit`: 0 vulnerabilities, after `cross-spawn` (reached only through ESLint) moved to 7.1.2; that release was read before it was accepted (DECISIONS).
- Secret scanners and GitHub push protection: no whole fake token is stored (section 1).

## 9. Performance

A full scan of `vulnerable-store` (46 files, 12 tables, every pack) takes **4.7–5.0 seconds** over three runs, against the 30-second target.

**Changed after M13 (DECISIONS):** the limit is now five minutes, with two kept as the goal; the suite takes about 4¼ minutes here. Before that change, this read: **Not met:** the engineering standard "keep the full test suite under two minutes". The suite takes about 4 minutes on a quiet machine and timed out under load during M11 and M12. Every failing file passed when run on its own (87 of 87). A speed pass is recommended before release. M13 looked again: tests already share one scan per fixture per process, and more workers made it slower (the Mac has four cores and the suite is CPU-bound). Most of the time goes on loading in-memory databases from their saved folders and on end-to-end fix and universal-loop runs; reusing database instances between tests would help but is a structural change, deferred until after release. On GitHub's runners the suite takes about 3.5 minutes. The Stop hook's time budget times out rather than failing.

## 10. Independent review

A fresh agent, given only CLAUDE.md, SELF-DEFENCE.md and the repository, looked for anything that executes, fetches, adds dependencies, weakens a rule or lets scanned content steer the agent. It found three must-fix problems and several smaller ones; each is fixed with a test, or recorded as a limit:

| Finding | What was done |
|---|---|
| **Must-fix:** a universal-loop fix could fake a pass with one line (`process.exit(0)` when a test file runs): node:test reports the exiting file itself as one passing test | A pass now needs a real test passing, never the file's own entry; fixes that name the reproductions or load a test runner are refused; the in-process limit is stated in UNIVERSAL.md |
| **Must-fix:** protected files missed apps with a `src/` folder (`src/himaya/…`, `src/middleware.ts`), so a fixer could gut a shield with no approval, and DEPS-02 still said "stopgap active" | `src/himaya/` and Himaya's middleware lines are protected; CODEOWNERS lists `/src/himaya/`; a shield whose files changed isn't reported as active |
| **Must-fix:** the skill pre-approved every `himaya` command, so an agent could pass `--yes` itself (shield remove, tripwire add, `hunt dismiss`, `init --guard`) | Only commands that read, plan or test are pre-approved |
| Names from the project (a crafted table name with a Markdown link) reached the PR comment and agent output unescaped; hunters' ideas and universal leads weren't wrapped | Names are cleaned where diff sentences are built; the comment puts them in a code block and leaves out database error text; the JSON wraps them as untrusted |
| A shell command (`sed -i`, a heredoc) could add a `guard_ignore` to `himaya.md` past Guard | Shell writes to `himaya.md` are blocked; the editor route is checked |
| The proxy layer didn't cover Cargo, Bundler and downloading commands (`pnpm dlx`, `deno run https://…`) | Offline settings added; downloading commands refused; Maven, Gradle and dotnet named as not covered |
| Writing git commands use the project's own git config | Documented in SELF-DEFENCE.md §4 |
| The skill sent extra tests to `tests/himaya/…extra`, which Guard and CI protect | Extra tests go in `tests/himaya-extra/` |
| vitest, jest and go accepted any printed line with the marker | They now need the runner's own failure report |
| HARD-09's new comment stripping could swallow code after a `/*` inside a string | A small scanner that leaves strings alone |

It confirmed the rest held: git's read paths, the harness's permission model and import hooks, the network rule and its test, owners and review rules read from the base commit, every dependency recorded with no install scripts, PGlite in memory, and the code Himaya writes into apps built only from validated data.

## 11. Real-world test

With Sadiq's yes, Himaya ran read-only (`scan` and `threats` only, nothing changed, nothing sent) on one of his own projects: a Next.js and Supabase app with 521 files, 27 tables and 9 migrations, and no `himaya.md`. The scan took about 12 seconds; Himaya reported 3 Fix now and 6 Later, and four threat tracks At risk or covered. Details of his project stay out of this repository.

What it taught about Himaya. With Sadiq's further yes, the flagged code was read (read-only). **All three Fix now items were false alarms** on a carefully built app, which breaks "quiet and right beats loud" (rule 6) and is the most important thing this audit found:
- **ACCESS-02 (admin area protected only in the interface) reported 61 places; none was real.** The app checks admins on the server through a helper that redirects or shows "not found" (`const { userId } = await requireAdmin()`), through a shared helper the actions call, and through page loaders that check before loading. Himaya recognised only an `if (!await requireAdmin())` shape, didn't follow one call into a helper, and also counted public sign-in and two-step actions as admin functions.
- **ACCESS-03 (record fetched by ID) reported 2 places; neither was real.** One is an admin action behind the same check (admins may read any order); the other reads through the signed-in user's own client on a table whose row security limits rows to the owner.
- **DATA-02 (policy lets the wrong people in) reported 2 tables meant to be public** (shop settings and blocked delivery dates). With no `himaya.md`, Himaya can't know that; a first run should ask rather than rank them Fix now.

These are recorded as M13 work before release (DECISIONS). The Later items weren't reviewed.

## 12. Release protection (M13)

The release guards (`scripts/release-guards.ts`) run in CI and again in the release job. They fail on any script that would run when someone installs Himaya, including scripts in runtime dependencies; on any difference between what `npm pack` would ship and `package-files.allowlist`; on any workflow action not pinned to a commit, any write permission a workflow isn't allowed, or a `pull_request_target` or `workflow_run` trigger; and on any invisible character in a tracked or shipped file. `tests/release/guards.test.ts` shows each guard failing on its problem and passing on this repo.

An independent review of M13 found 13 points; all were fixed or recorded (DECISIONS, M13). The main ones:

| Found | Now |
|---|---|
| The README promised provenance on every release, but the first version could have been published from a laptop | The first version also goes through the workflow; a laptop publish isn't offered |
| Code-owner review can't apply to Claude Code's pull requests, since it works through Sadiq's own account | Said plainly in `docs/RELEASE.md`; a separate account is Sadiq's decision |
| A runtime dependency's install script would still run on users' machines | Guarded from `package-lock.json` |
| The workflow guard checked that permissions existed, not that they were minimal | It reads the YAML and allows write scopes only per workflow |
| Anyone could pre-empt the monthly threat-review issue, or a renamed heading could empty it | Only the workflow's own issues count, and an empty checklist fails |
| A stale built file from a deleted source file would have been packed locally | `npm run build` empties `dist/` first; a test checks the allow-list against `src/` |

Still waiting on Sadiq: passkeys, the npm account and trusted publishing, the release environment's reviewer, and branch protection (free GitHub allows it only on a public repository). Then the three release questions.
