# Himaya — vision

*One page for founders, investors and anyone deciding whether Himaya matters. Every claim here is either sourced in `RESEARCH.md` and `THREATS.md` or clearly marked as a plan.*

## The shift

AI now writes much of the world's new software, and soon it will rewrite it continuously. Nobody will read most of that code. At the same time, AI attack tools such as ARTEX let anyone attack in plain English, and AI turns a published security fix into a working attack within hours. In a September 2026 audit of 200 deployed vibe-coded apps, 91% had at least one vulnerability, and more than half came from security requirements nobody stated.

On 22 November 2026, Meta's chief AI officer Alexandr Wang argued that raw machine intelligence is no longer the bottleneck. In his view, what remains scarce is specific knowledge, integration and experimentation, and the open question is control. Whether or not he's right about the timing, the direction is clear: **intelligence is becoming cheap; verification and control are becoming precious.**

## The insight

Code is disposable. **Intent is permanent.**

What survives every AI rewrite is what the owner wants to be true, whatever the app: *"only a patient and their own doctor can read the notes"*, *"one company never sees another company's data"*, *"only the people in a conversation can read it"*, *"customers' orders are private"*, *"the AI never sends anything without asking"*. Himaya turns those sentences into **promises** that a machine checks against every version of the app, whoever or whatever wrote it.

In the same month, Claude Code's `/ship` put AI in charge of opening, reviewing, fixing and approving pull requests, with the warning that it may miss security vulnerabilities. When AI does all of that, the human's only job is yes or no. Himaya's consequence diff makes that yes or no meaningful: **humans approve consequences, not code.**

In November 2026, OpenAI and Cisco launched Shirudo on the same principle for Linux servers: AI drafts the protection, it's tested, a human approves, and it's signed. Himaya applies that shape to the apps AI builds.

The model for this is how mathematics now handles AI: an AI can propose a proof, but a strict checker like Lean decides whether it holds. Himaya plays that role for app security. **Any AI can write the code; Himaya is the checker its work has to pass.**

## What Himaya is

**The control layer for AI agents in a codebase.** Open source, free, local, no API key.

In the language of agent engineering: as AI work moves from single prompts to loops and graphs of many agents, the scarce part is the **verify step**, the gate that decides what's true. Himaya is that gate for security, and it's deterministic, so it can't be talked out of a finding.

| Layer | What it does | Status |
|---|---|---|
| **Universal loop** | Any repository, any language: hunt, reproduce by running, fix, attack the fix, with separate agents and a gate only running code can pass | v0.1 (core) |
| **Promises** | The owner states intent in plain English; the engine checks it for every role and action it can model | v0.1 (preview first) |
| **Guard** | Blocks the user's coding agent from writing the worst mistakes while it's writing them | v0.1 (preview first) |
| **Tripwires** | Traps in the user's own app that alert the owner when an attack tool probes it | v0.1 (preview first) |
| **Consequence diff** | Every change shown as what it does to who can see and do what, so a non-coder can approve it; AI can't approve its way past it | v0.1 (preview first) |
| **Exposure time machine** | Tells the owner how long each hole was open, from git history, with a plain report for them and their lawyer | v0.1 (preview first) |
| **Pattern alerts** | Misuse that only shows across many requests (record harvesting, AI abuse, login guessing), alerted to the owner while the data stays in the owner's own database | v0.1 |
| **Stopgap shields** | Tested, temporary guards that protect an app between a flaw being announced and the upgrade landing | v0.1 |
| **42 checks + attack-tested fixes** | Finds known mistakes, fixes the three that matter, tests each fix against attacks the fixer never saw | v0.1 |
| **Vaccine network** | A weakness found anywhere becomes a signed check, and a new advisory a tested shield, that every install can pull within hours | v0.2 (planned) |
| **Hunt mode** | AI sub-agents propose what must be true for each part of the app; the engine checks each proposal; only reproduced breaks become findings. Catches business-logic holes no scanner names. | v0.1 (database parts in the preview; whole app by v0.1) |
| **Earned autonomy** | AI agents earn the right to merge low-risk changes through a clean record of kept promises | v0.2–v0.3 (planned) |
| **Canary customers** | Fake customer records whose email addresses only receive mail if the customer list has leaked | v0.2 (planned) |
| **Public promise page** | A signed, re-checkable page showing an app's customers what it promises and when that was last checked | v0.2 (planned) |
| **Training environments for AI labs** | Promises + attack suites as automatic graders that teach AI models to build securely | v0.3 (planned) |

## Why this can become big

- **One idea, many markets.** The promise is the single building block for the founder tool, the team product, the public trust page and the lab environments.
- **Network effects.** Attackers learn once and attack everywhere. With the vaccine network, defenders learn once and are protected everywhere.
- **Demand from below.** HTTPS spread once browsers showed a padlock. A public promise page lets customers ask for proof, so founders come to Himaya.
- **The biggest lever is upstream.** Scale AI and Mercor grew by selling to AI labs. Environments that automatically grade secure building improve every model trained on them, and with it every app those models write.
- **Open standard.** The promise format is published openly so other tools and agents can adopt it. Standards outlive products.

## Business path (plan, not promises)

0. **Launch engine:** a monthly public league, *Which AI builds the safest apps?* (`LEAGUE.md`). Same prompt to every major AI app builder, judged by Himaya, with the method published and right of reply. It makes Himaya the referee of vibe-coded security and gives Sadiq a monthly video series.
1. **Now:** a free open-source tool, plus a paid "check and fix" service for a first handful of founders, done by Sadiq with Himaya. Revenue and case studies before raising, the way Mercor did.
2. **Next:** a team product (shared promises, CI gate, signed promise pages, alert routing).
3. **Later:** licensed training environments for AI labs.

Before any commercial use: a patent freedom-to-operate opinion (see `RESEARCH.md`). Not legal advice.

## How the future could go, and why Himaya holds up

| If… | Then… |
|---|---|
| AI progress is slower than the hype | Vibe-coded apps keep multiplying with the same mistakes. Checks, Guard and promises are needed as planned. |
| Very capable AI arrives and humans stay in charge | Nobody reads code. Checking AI work against human intent becomes the core job, and that is exactly what promises do. Risk: labs build security into their own agents. Answer: the open promise format and selling environments to the labs. |
| Superintelligence outruns human control | No startup's tool decides this outcome, including Himaya. That's the job of labs, governments and safety research. We don't plan around it, and we don't pretend otherwise. |

## Signals that would change the plan

Checked every three months in the threat watch (`THREAT-WATCH.md`):
1. Do mainstream coding agents now avoid or catch Himaya's top mistakes on their own?
2. Has a major lab or platform shipped built-in verification of access rules or promises?
3. Have attack tools moved to weaknesses Himaya's checks and promise kinds don't cover?
4. Are AI labs buying security-grading environments, and from whom?

A yes to any of them triggers a written re-plan in `DECISIONS.md`.

## What Himaya will never claim

That an app is "secure", that a fix is "proved", or that it stops any particular attack tool. It says exactly what was checked, how, and when.
