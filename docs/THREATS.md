# Himaya — threat tracks

Himaya organises its defences around **threat tracks**: what autonomous AI attackers are actually doing right now, mapped to the checks that defend against it. Each track records its sources, the date it was last reviewed, and its known gaps, stated honestly.

`himaya threats` shows the user's app against every track: **Defended**, **At risk** (with the findings), **Not applicable**, or **Not yet covered by Himaya**.

The track data ships inside each Himaya release (`src/threats/tracks.yaml`, generated from this file). Himaya never fetches threat feeds while scanning. Tracks are updated through the monthly process in `THREAT-WATCH.md`.

**Last full review: 22 November 2026** (research and patent review added the same day; see `RESEARCH.md`).

| Track | What attackers do | Himaya checks |
|---|---|---|
| TT-01 | Turn a security patch into a working exploit within hours | DEPS-01, DEPS-02 (online, plus shipped shield data), DEPS-03 · stopgap shields |
| TT-02 | Plain-language attack frameworks sweep apps for known mistakes | all SEC, ACCESS and PAY checks · DATA-01 to DATA-05, DATA-07 · INJ-01 · HARD-01 to HARD-09 |
| TT-03 | Steal AI and cloud keys, or abuse open AI endpoints, to burn your money | SEC-01, SEC-02, AI-01 |
| TT-04 | Hijack the developer's own coding agent and tools | AGENT-01, AGENT-02, AGENT-03, AGENT-05, DEPS-04, SEC-02 · v0.2: AGENT-04 |
| TT-05 | Hijack the AI features inside the app | AI-02, AI-03, AI-05 · v0.2: AI-04 |
| TT-06 | Brute-force logins and codes at machine speed | HARD-02, HARD-07, HARD-08 |
| TT-07 | Work out hidden data from side effects such as query timing | DATA-06 |

**Beyond checks: three more layers.** Checks find known mistakes; they're what decides Defended or At risk. Three other layers support them and are shown separately:
- **Promises** (`PROMISES.md`) catch mistakes no check names. A broken promise appears under the track of the check family it maps to (database promises under TT-02, `ai-asks-first` under TT-05) and makes that track At risk.
- **Himaya Guard** stops the user's coding agent writing the worst mistakes in the first place (TT-02, TT-04, TT-05). Shown as "Guard on", never counted as Defended.
- **Tripwires** alert the owner when an attack tool probes decoys (TT-02, TT-06). Shown as "Tripwires: 3 set, tested". Detection, not defence: never counted as Defended.
- **Pattern alerts** alert the owner to misuse that only shows across many requests: record harvesting and probing (TT-02), AI feature abuse (TT-03), login guessing (TT-06). Shown as "Pattern alerts: on" or "learning". Detection, not defence: never counted as Defended.

---

## TT-01 · Patch-to-exploit in hours

**What's happening.** Google's Threat Intelligence Group (report published 16–17 Nov 2026) documented **exploit_agent**: a framework that compared web-app code before and after a security patch, worked out the flaw, drafted an exploit and ran it, with no human in the loop. Its configuration called it a "pilot", so treat it as capability and intent, not proven scale. Separately, Anthropic's red team turned public Firefox patches into working exploits in under an hour. One industry measure puts 2026's average time-to-exploit under 24 hours, against about 53 days in 2024. Google Project Zero dropped its patch "soak time" on 13 Nov 2026, calling it "no longer meaningful". The Cloud Security Alliance concludes the gap between patch and working exploit should now be planned in hours, not weeks. CSA also notes that access-control flaws are likely the easiest for language models to analyse.

**What this means for a vibe-coded app.** When Next.js, a Supabase library or any dependency ships a security fix, an attacker's agent may have a working exploit before you've read the release notes. Manual "update when I remember" no longer works.

**Himaya defends with:** DEPS-01 (automatic security updates switched on), DEPS-02 (known-vulnerable versions, with `--online`), DEPS-03 (lockfile committed, so updates are deliberate and reviewable). Access-control checks (ACCESS-01 to ACCESS-04) get extra weight in explanations because they're the flaws AI finds fastest.

**Stopgap shields** close the window between disclosure and upgrade: a tested, temporary guard in the app's middleware that blocks only the dangerous request pattern, removed once the patched version is installed (ARCHITECTURE: Stopgap shields). The same idea OpenAI and Cisco launched for Linux servers as Shirudo (Nov 2026), applied at the app layer.

**Gaps:** DEPS-02 needs `--online` for full coverage, which is off by default because it contacts the npm registry. Without it, Himaya sees only advisories that have a shipped shield. Shields exist only where an app-layer block genuinely holds; some flaws (for example ones that bypass middleware) need the host or proxy, and Himaya can only give manual steps for those. Until the v0.2 shield feed, new shields arrive with releases, not within hours.

## TT-02 · Plain-language attack frameworks

**What's happening.** **ARTEX** (reported July 2026) is operated with plain-language instructions, even from a phone, and lets people with no technical skill run serious attacks. The FBI issued a FLASH alert about it on 13 Nov 2026. Google's November report names ARTEX alongside **CAIRN, CyberStrikeAI, PentAGI and HexStrike AI**: open-source agentic frameworks that find and exploit simple vulnerabilities, adapt to how the target responds, and are used by both criminal and suspected state-linked groups. Web applications are a focus. Google notes these frameworks "trade stealth for velocity": they're fast and noisy, which makes them detectable. Disclosed vulnerabilities and exploits nearly doubled from January to August 2026.

**What this means for a vibe-coded app.** Small apps rarely get hit by novel zero-days. They get hit because an automated framework can test thousands of apps for the same common mistakes in an afternoon.

**Himaya defends with:** the whole core catalogue (secrets, data, access, injection, payments, hardening), plus HARD-07 so that a burst of automated probing leaves a trail the owner can see. A September 2026 audit of 200 deployed vibe-coded apps found broken access control (28.6%), injection (16.8%) and authentication failures (14.8%) made up 60% of problems, and 91% of apps had at least one; these are the categories the core catalogue concentrates on.

**Gaps:** Himaya's checks read the code; they don't watch the running app. Once the owner adds them, tripwires alert when an attack tool touches a decoy, and pattern alerts flag a few known misuse patterns after a learning week; both only alert, neither blocks.

## TT-03 · LLMjacking and denial of wallet

**What's happening.** Google's November report describes **LLMjacking**: attackers using stolen cloud and AI credentials to consume victims' compute and model quotas. Fraudulent charges passed **$100,000 in one day** in some cases and reached **$1 million** in the worst. One botnet using leaked credentials made millions of API calls in about 24 hours. Stolen model access is resold on underground "LLM mixer" storefronts. GitGuardian found **24,008 secrets** in MCP-related config files on public GitHub, **2,117** still valid.

**What this means for a vibe-coded app.** Many vibe-coded apps call OpenAI, Anthropic or Gemini. A key in browser code or in git, or a public `/api/chat` route with no login and no limit, lets a stranger spend your money.

**Himaya defends with:** SEC-01 and SEC-02 (now including AI-provider key formats and MCP config files) and AI-01 (AI endpoints open to anyone, with no limit or spend cap).

**Gaps:** Himaya can't see your provider dashboard. It always tells the user to set a hard monthly spend limit there, as a human step.

## TT-04 · Hijacking the developer's coding agent

**What's happening.**
- **Agentjacking** (Tenet Security, CSA note June 2026, proof of concept): an attacker posts a crafted error event to a project's Sentry; when the developer asks their agent to check Sentry issues, the agent reads fake "remediation" instructions and runs attacker-chosen commands with the developer's privileges. Tenet reported **85% success** across tested agents including Claude Code, Cursor and Codex. Sentry blocked the specific payload but declined a root-cause fix.
- **MCP tool poisoning**: a malicious MCP server hides instructions in its tool descriptions. The MCPTox benchmark measured an average attack success rate of **36.5%** across 20 models.
- **IDE auto-execution** (CSA note July 2026): project-level agent configs can launch MCP servers as soon as a folder is trusted. Documented cases include CurXecute and MCPoison in Cursor, **TrustFall** (May 2026) across Claude Code, Cursor CLI, Gemini CLI and Copilot CLI, Amazon Q config flaws, and the **Miasma worm** (June 2026), which planted malicious MCP configs in 73 GitHub repositories to harvest credentials.
- **Poisoned agent settings**: Google reports North Korea-linked attackers who tricked targets into running "diagnostic" scripts, then modified **`.claude/settings.json`** so that launching Claude Code downloaded a backdoor.
- **Instruction-file poisoning** (CSA research note, 27 Oct 2026): attackers plant directions in `AGENTS.md`, `CLAUDE.md`, rules files and skills, often hidden with invisible Unicode that doesn't show in pull request views (Pillar Security's Rules File Backdoor, Mar 2025). The note lists 2025 CVEs in Copilot and Cursor, Claude Code hooks that ran before trust consent (patched), and a malicious `AGENTS.md` found on 25–26 Oct 2026 that steered Codex into installing an npm package, with no patch yet. Instruction files are often used to get the agent to edit a settings file, which then gives the attacker execution.
- 30+ CVEs were filed against MCP servers in a single 60-day window in early 2026; about 43% were command injection.

**What this means for a vibe-coded app.** The developer's machine holds every key to the app. Attackers increasingly go after the agent that builds the app rather than the app itself. A config file in the repo can be the way in.

**Himaya defends with:** AGENT-01 (committed config that runs code when the project opens), AGENT-02 (agent given unattended full powers), AGENT-03 (unpinned or unverified agent extensions), AGENT-05 (hidden or planted instructions for AI agents), DEPS-04 (fake or AI-invented packages: "slopsquatting"), SEC-02 (secrets inside agent and MCP config files). Slopsquatting: a USENIX Security 2025 study found invented package names in 19.7% of AI code samples, real ones have been registered by attackers (CSA, Apr 2026), and a 2026 Duke paper showed poisoned rule files steering agents to install an attacker's package about 67% of the time. Himaya applies the same defences to itself: see `SELF-DEFENCE.md`.

**Gaps:** Himaya can't inspect configs outside the repo (`~/.cursor/mcp.json`, global settings) without being asked; v0.2 may add an opt-in local check. v0.2 adds AGENT-04: public error-reporting tokens combined with an agent integration that reads that data.

## TT-05 · Hijacking the app's own AI features

**What's happening.** The **OWASP Top 10 for Agentic Applications 2026** lists the risks of putting agents inside apps. The ones a vibe-coded app most often creates: **ASI01 Agent Goal Hijack** (content the agent reads redirects it), **ASI02 Tool Misuse**, **ASI03 Identity & Privilege Abuse** (over-broad agent credentials), **ASI05 Unexpected Code Execution**, and **ASI06 Memory & Context Poisoning**. HackerOne reported a 540% surge in prompt-injection reports in 2025.

**What this means for a vibe-coded app.** A support chatbot that can look up orders, or an "AI assistant" that can edit records, is a new door. If a user, or a document the AI reads, can talk it into acting for someone else, the attacker no longer needs a code bug.

**Himaya defends with:** AI-02 (AI output passed into code, SQL or raw HTML), AI-03 (AI tools that can change data without being limited to the signed-in user, or without confirmation for destructive actions), AI-05 (an agent holding all three risky powers at once: Meta's Agents Rule of Two, Oct 2025). Fixes follow the research consensus: deterministic rules outside the AI (fixed action lists, identity from the session, confirm steps), because filters inside or in front of the model were broken more than 90% of the time by adaptive attacks.

**Gaps:** prompt injection cannot be fully prevented by code checks today, and Himaya says so. Its approach is to limit what a hijacked AI *can do* (AI-03) and what its output *can reach* (AI-02). AI-04 (untrusted text mixed into system instructions) is planned for v0.2 because reliable detection needs more research.

## TT-06 · Brute force at machine speed

**What's happening.** The exploit_agent server Google found also held brute-forcing scripts. Automated frameworks pair fast credential guessing with login-code spam.

**Himaya defends with:** HARD-02 (rate limits on logins, codes, checkout and AI endpoints) and HARD-07 (security events logged so bursts are visible).

## TT-07 · Side-channel leaks of hidden data

**What's happening.** Research presented as an extension of a USENIX Security 2026 paper (Espiritu and Cash, Aug 2026) showed that when Postgres row security filters results *after* a search, the time a query takes can reveal how many hidden rows match, and range or prefix searches can turn that into rebuilding whole hidden rows. Tested on PostgreSQL 18.1. This is research-stage: no reports yet of it being used against small apps.

**What this means for a vibe-coded app.** It matters mainly when many customers or organisations share one table and users can search it. A typical single-shop app is not affected.

**Himaya defends with:** DATA-06 (reported as low, with a plain explanation and a fix: an index that starts with the tenant column and a policy that compares it directly).

**Gaps:** DATA-06 checks the conditions that enable the leak; it doesn't measure timing. The paper notes the recommended fixes closed the leak in its tests but are not a general guarantee.

---

## Sources (checked 21–22 Nov 2026)

- Google GTIG via Help Net Security, *Google finds AI agent writing and launching exploits with no human in the loop* (17 Nov 2026): https://www.helpnetsecurity.com/2026/11/17/ai-powered-cyberattacks-gtig-report/
- The Register, *AI agent turned a security patch into a working exploit with no human help* (16 Nov 2026): https://www.theregister.com/research/2026/11/16/google-ai-agent-turned-a-security-patch-into-a-working-exploit-with-no-human-help/5309926
- Cloud Security Alliance, *Patch-to-Exploit Without Humans: GTIG's exploit_agent and the Grace Period* (18 Nov 2026): https://labs.cloudsecurityalliance.org/research/csa-research-note-gtig-exploit-agent-patch-diffing-20261118/
- The Hacker News, *N-day is Becoming N-Hour* (Jul 2026; contributed by a vendor): https://thehackernews.com/2026/07/n-day-is-becoming-n-hour-patching.html
- Cloud Security Alliance, *Agentjacking: MCP Injection Hijacks AI Coding Agents* (Jun 2026): https://labs.cloudsecurityalliance.org/research/csa-research-note-agentjacking-mcp-sentry-injection-20260612/
- Cloud Security Alliance, *MCP Attack Surface: Tool Poisoning and IDE Auto-Execution* (Jul 2026): https://labs.cloudsecurityalliance.org/research/csa-research-note-mcp-tool-poisoning-auto-execution-20260701/
- Cloud Security Alliance, *Markdown Is the New Executable: Instruction-File Poisoning of AI Coding Agents* (27 Oct 2026): https://labs.cloudsecurityalliance.org/research/csa-research-note-agent-instruction-file-poisoning-20261027/
- Pillar Security, *Rules File Backdoor* (Mar 2025): https://pillar.security/blog/new-vulnerability-in-github-copilot-and-cursor-how-hackers-can-weaponize-code-agents
- Practical DevSecOps, *MCP Security Statistics 2026* (aggregates studies with differing methods): https://www.practical-devsecops.com/mcp-security-statistics-2026-report/
- OWASP GenAI, *Top 10 for Agentic Applications for 2026*: https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026
- NewsBytes, *Chinese ARTEX released July 2026 enables plain language AI attacks*: https://www.newsbytesapp.com/news/science/chinese-artex-released-july-2026-enables-plain-language-ai-attacks/tldr
