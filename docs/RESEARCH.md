# Himaya — research, prior work and patents

Reviewed 22 November 2026. This file records what Himaya is built on, what already exists, and what changed because of it. It is also a dated public record of Himaya's design, which counts as prior art once the repository is public.

---

## What already exists (and how Himaya fits alongside)

Himaya is designed to be used **with** these tools, not instead of them.

| Tool | What it does | Where Himaya adds something |
|---|---|---|
| **Claude Code security-guidance plugin** (Anthropic, 27 May 2026; free on all plans) | Flags risky patterns as code is written, reviews each change for authorisation bypass, ID-swapping bugs, injection and request forgery, deeper review on commit, helps Claude fix in-session. | Himaya runs the database's real rules, connects app code with database rules and payment flows, keeps attack-test suites in the project, and checks the developer's agent setup. |
| **Claude Security** (Anthropic, Enterprise public beta, Oct 2026) | Continuous scanning, threat models, suggested patches, fix tracking. | Enterprise-only; Himaya is free, local and aimed at solo builders. |
| **Supabase Security Advisor** (splinter lints) | Flags RLS off, always-true write policies, exposed definer functions, public buckets. Doesn't fix; checks structure, not whether rules are correct; doesn't read app code. | Himaya tests rule *behaviour* as different users, writes fixes, and links rules to the code that uses them. |
| **Supabase pgTAP RLS testing guide** | Hand-written (or agent-written) SQL tests run against a local Supabase stack. Includes the advice to check tests fail when a policy is broken. | Himaya generates the tests itself and needs no database or Docker (PGlite). |
| **SupaShield** (open source, MIT, Oct 2025) | Generates RLS tests from the schema; runs CRUD as anon and authenticated against a live database connection. | Himaya needs no database connection, tests column escalation (DATA-04), definer functions and views (DATA-05), and connects to code and payments. |
| **Shirudo** (OpenAI and Cisco, open source, BSD-2-Clause; presented at Linux Plumbers, Oct 2026; launched Nov 2026) | eBPF "shields" that block a vulnerable code path on a running Linux system until it's patched. AI (Codex) can draft a shield; it's tested against the exploit and real workloads, approved by an operator, signed, and recorded with TPM-backed attestation. | Linux servers run by infrastructure teams. Himaya works at the app layer for people with no servers to manage. Its stopgap shields borrow the same shape: tested, approved, temporary, signed. |
| **Lovable** security scan and reviewer | Pre-publish RLS check (via Supabase Advisor), AI review, blocks pasted API keys. | Only for apps built on Lovable. |
| **Snyk agent-scan** (open source, Apache-2.0) | Scans MCP servers and skills for tool poisoning and prompt injection; sends analysis to Snyk's API; can start MCP servers; doesn't fix. | Himaya never starts or contacts anything during a scan, and writes fixes. |
| **Commercial AI AppSec** (Snyk, Sonar, Aikido, Pixee, Nullify, ZeroPath, Corgea, GitHub Copilot Autofix, Codex Security, others) | Find, fix, open PRs, often validate. | Paid, team-oriented. Himaya is free, local, and specific to the vibe-coding stack. |

**Himaya's distinct contribution:** behaviour tests of database rules with no database (PGlite); column-escalation and definer-function checks; judgement that joins database rules, app code, payments, AI features and agent configs; engine-owned attack-variant suites that stay in the user's project; plain-English threat tracks; and prevention rules for the user's coding agent.

---

## Papers, and what each changed

### Fix validation
- **Patch Validation in Automated Vulnerability Repair** (Yu, Shi, Sun, Feng, Xu, Xing; arXiv 2603.06858, Mar 2026). Over 40% of patches that passed basic tests failed developers' own tests (PVBench, 209 cases). → *Proofs became suites with legitimate-use checks.*
- **On the Reliability of LLM-Based Vulnerability Patching Benchmarks** (Le, Shi, Xing; arXiv 2610.10150, 2026). About a third of patches that passed the proof-of-concept still failed developer tests; agent-written tests distort results. → *The engine owns the tests; the agent never writes the test that judges its own fix.*
- **P2Patch: Exploit-Guided Vulnerability Repair** (Iranmanesh et al.; arXiv 2610.20245, Oct 2026). After a fix blocked the original exploit, a different exploit of the same flaw worked in 41% of runs. → *Held-out variants drawn at random at verification time.*
- **Beyond the Patch: Incomplete-Fix Patch Bypass in LLM Agent Frameworks** (Garware; arXiv 2611.20514, Nov 2026). The reported path was closed but a sibling path stayed open. → *Sibling re-scan after every fix; positive controls in every suite.*

### Vibe-coded app security
- **Understanding the (In)Security of Vibe-Coded Applications** (Deng, Fan, Meng; arXiv 2606.23130, Sep 2026). 200 deployed apps, 1,186 vulnerabilities; 91% had at least one; broken access control 28.6%, injection 16.8%, auth failures 14.8%; 55.5% from unstated "hidden security rules"; agents sometimes saw the risk and shipped anyway; detailed technical instructions *increased* reintroduction by 20 points. → *INJ-01, HARD-08, short prevention rules, deployment gate that blocks rather than warns.*
- **Vibe Coding and Web Application Security: A Twin-Prompt Study** (Andročec; arXiv 2608.20963, Aug 2026; preliminary). Adding security requirements cut confirmed findings from 51 to 24. → *Prevention rules written at setup.*

### Database access control
- **Reparo: Synthesizing and Validating Access Control Policies** (Mostofa, Zhang, Stern, Zhai, Datta; UMass Amherst; arXiv 2610.41800, 2026). 40.6–55.7% of repositories' own Cedar/OpenFGA/Rego policies failed their validators. Not Postgres RLS. → *Confirms that hand-written policies are often wrong; future idea: derive intended rules from code and docs.*
- **Extracting Database Access-Control Policies From Web Applications** (Zhang, Bali, Kerney, Panda, Shenker; arXiv 2411.11380). Extracted policies from Rails code exposed permissive hand-written policies and a silent access-check bug. → *Supports Himaya's code-plus-database judgement.*
- **Plaintext Recovery Against Post-Filtering Access Control** (Espiritu, Cash; arXiv 2608.11730, Aug 2026; extends a USENIX Security 2026 paper). Query timing leaks hidden RLS rows in PostgreSQL 18.1. → *DATA-06 and threat track TT-07.*
- **Percona: one query to audit AI-builder RLS** (Oct 2026) and the **Supabase Security Advisor** lint list. → *DATA-02 extended (no role named, login-only rules, updates without write checks, `user_metadata`); DATA-04 and DATA-05 added.*

### Agent security
- **Agents Rule of Two** (Meta, 31 Oct 2025); **the lethal trifecta** (Willison, Jun 2025). → *AI-05; Himaya's own skill requires approval for commits and PRs.*
- **Design Patterns for Securing LLM Agents against Prompt Injections** (Beurer-Kellner et al.; arXiv 2506.08837, 2025) and **CaMeL: Defeating Prompt Injections by Design** (Google DeepMind, arXiv 2503.18813). → *AI-03 and AI-05 fixes use Action-Selector and Context-Minimisation.*
- **Adaptive Evaluation of Out-of-Band Defenses Against Prompt Injection** (Narisetty et al.; arXiv 2606.26479, Jun 2026; preliminary). In-band defences broken above 90% under adaptive attack; deterministic action mediation more promising. → *Himaya never offers a prompt-injection filter as a fix.*
- **Markdown Is the New Executable: Instruction-File Poisoning** (CSA, 27 Oct 2026); **Rules File Backdoor** (Pillar Security, Mar 2025). → *AGENT-05.*

### Supply chain
- **Slopsquatting** (CSA research note, Apr 2026, summarising a USENIX Security 2025 study: 19.7% of AI code samples contained invented package names). → *DEPS-04.*
- **Package Hallucination Attacks on Coding Agents through Prompt Injection in Rule Files** (Wang, Jiang, Wang, Gong; Duke; arXiv 2610.09264, 2026). About 67% deployable success; existing detectors missed or over-flagged. → *DEPS-04 also scans install commands in docs and agent files; AGENT-05 flags instruction files that request installs.*

### Payments
- **Refunded but Rewarded: The Double Dip Attack on Cashback Reward Engines** (Rashid, Rath; arXiv 2604.16427, Apr 2026). → *PAY-05.*

---

## What people build, and on which stacks (24 Nov 2026)

See `APP-TYPES.md`: builder and backend usage, internet-scale exposure studies (UpGuard, RedAccess, RedHunt Labs), app-type risks, and the order of future packs.

## Inspiration and prior work for promises, Guard and tripwires (23 Nov 2026)

- **Alexandr Wang, "Superintelligence is Arriving"** (essay on X, 22 Nov 2026, as reported by The Next Web, DailyAI and others). He argues raw machine reasoning is no longer the bottleneck; what remains scarce is specific knowledge, integration and experimentation, and control is the open question. Reports disagreed on how settled the mathematical result he cited was. *Changed Himaya:* the positioning moved from "a smart security agent" to "the checker any AI's work has to pass" and "the control layer for AI agents in a codebase" (`VISION.md`).
- **Machine-checked proofs (Lean and Mathlib).** In mathematics, an AI may propose a proof but a strict checker decides whether it holds. *Changed Himaya:* promises, where an AI drafts the rule, the engine reads it back in its own words, and a deterministic checker tests it against every role and action it can model. Himaya's checks are tests over a model of the app, not formal proofs, so the wording stays "kept", never "proved".
- **Policy-as-code and property-based testing** (for example Open Policy Agent, and property-based test libraries such as fast-check): long-established ideas for stating rules once and testing them across many cases. Promises apply the same idea to Supabase row security and app code, written in the owner's words.
- **Canary tokens and honeytokens** (for example Thinkst Canarytokens, a free and long-running service): decoy credentials and URLs that alert when touched. *Changed Himaya:* tripwires apply the same idea inside the user's own Next.js app, with an observe-only rule.
- **Secret scanners that read git history** (for example gitleaks and TruffleHog) already find keys that were committed and later deleted. *Himaya's new part:* replaying database rules and promises over history to give an **exposure window** ("orders were public for 52 days"), which no tool we found gives a solo founder. Not yet checked against patents; include in the freedom-to-operate review.
- **Benchmarks of AI-written code security** exist in research. *Himaya's new part:* a public, monthly ranking of the AI app-builder **products** people actually use, judged by promises (`LEAGUE.md`).
- **"The 5 levels of AI engineering"** (prompt → context → harness → loop → graph; widely shared post, Oct 2026, summarising Addy Osmani's "Loop Engineering", OpenAI's "Harness engineering" write-up and the Agentic Harness Engineering paper; we haven't checked those primary sources). *Changed Himaya:* the build's Stop gate, independent milestone reviews, `/loop` auto-resume with brakes, parallel building, the users' done gate, `verify --together`, and hunt mode (split → fan out → engine verifies → merge).
- **Anthropic Enterprise Frontier Safeguards** (announced 1 Sep 2026; zero data retention with EFS in public beta, Nov 2026): detects misuse across many requests while the logs stay in infrastructure the customer controls. *Changed Himaya:* pattern alerts (M7f), with the same custody principle at app scale.
- **Claude Code `/ship`** (announced 24 Nov 2026 by @ClaudeDevs): Claude opens the PR, reviews it (Code Review), pushes fixes for findings and failing checks (PR Steward, beta), and approves under team policy (Claude Approvals, beta); permissions and branch rules still decide what merges. Anthropic's own note: it "may miss bugs, security vulnerabilities, or other issues". *Changed Himaya:* the three-check CI gate, protected files, agent-actionable failures and the consequence diff.
- **Access previews for cloud permissions** (for example in cloud IAM tools) show what a permission change would allow before it's applied. *Himaya's new part:* doing this for an app's own database rules and code, in plain English for non-coders, on every PR.
- **Shirudo** (OpenAI and Cisco, Nov 2026): protect the gap between disclosure and patch; AI drafts the protection; test it against the exploit and real traffic; a human approves; sign it; publish tested shields alongside disclosures. *Changed Himaya:* stopgap shields (M7d) and the v0.2 shield feed. It also independently confirms Himaya's overall shape (machine-tested, human-approved, signed, open).
- **Claude Code hooks** (official docs, checked 23 Nov 2026): a PreToolUse hook receives the proposed tool call as JSON on stdin and can block it with exit code 2, showing the agent the reason. *Changed Himaya:* Himaya Guard.

## Patents reviewed

**Not legal advice.** Only abstracts and descriptions were read for most of these; claim 1 text was not available for several. Status and expiry dates are Google Patents' estimates.

| Patent | Holder · status | Area | Relation to Himaya |
|---|---|---|---|
| US12229040B2 | Veracode · active (to ~2043) | Fine-tuned LLM proposes patches for scanner findings using reference code pairs by weakness type | Himaya uses fixed fix templates plus the user's own agent; same territory, different method |
| US11036868B2 | WhiteHat, now Black Duck · active (to ~2035) | Auto-remediation workflow: patch rules generated, selected, verified, applied | Himaya's per-check fix templates are in the same general area; long-standing prior art exists (e.g. US20110302566A1, 2011) |
| US10320624B1 | Amazon · active (to ~2035) | Simulating and testing cloud access policies in a sandbox | Himaya tests database rules; testing RLS by switching roles is long-documented public practice (Supabase docs, pgTAP, SupaShield) |
| US12118471B2 | Preamble · active (to ~2043) | Reinforcement learning tags trusted vs untrusted instructions with incompatible token sets and removes untrusted ones before the model | Himaya only labels excerpts `untrusted` in JSON; no learning, no token sets, no model input rewriting |
| US20250278251A1 | Individual applicants (linked to CodeValet) · abandoned | Generate code, security-test it, auto-fix it | Not in force |

**Practical position.** For a free, open-source tool the practical risk is low. The Apache-2.0 licence covers contributors' own patents only, not third parties'. **Before selling Himaya or raising money, get a freedom-to-operate opinion from a patent attorney.** That opinion should also cover tripwires (deception technology is an active patent area) and promise checking, which were added after this review and have **not** yet been searched. Publishing this repository with dated design documents creates prior art against others later patenting the same ideas, at no cost.

---

## Not adopted yet (and why)
- **Deriving intended access rules automatically from code and docs** (as Reparo does for Cedar/OpenFGA/Rego): promises now cover the core need by having the owner state intent directly. Automatic derivation, for suggesting promises the owner forgot, remains a v0.2 research item.
- **Measuring timing leaks directly:** DATA-06 checks the enabling conditions only.
- **AI-04** (untrusted text mixed into AI system instructions) and **AGENT-04** (error-reporting data feeding agents): still v0.2.
