# Start here, Sadiq

You don't write code or run commands. Claude Code builds everything. You do three things, once.

## 1. Put the folder somewhere
The kit is already in **Projects/himaya-security** (in your home folder). Your older `himaya` folder in your home folder is a different, older project: leave it alone and never open Claude Code there for this build.

## 2. Open it in Claude Code
**Desktop app:** open Claude → **Code** → choose the folder **Projects/himaya-security**.
In the mode selector under the prompt box, pick **Auto** if you see it. If you don't, leave it: this project already pre-approves the routine commands.

*(Or in Terminal: `cd ~/Projects/himaya-security && claude`)*

## 3. Paste this once

```
Read CLAUDE.md and every file in docs/. Then build Himaya by working
through docs/ROADMAP.md from M0 to M13, in order, without stopping
between milestones. I don't write code or run commands: install and
run everything yourself. Stop only at the gates listed in CLAUDE.md.
After each milestone, tell me in one or two plain sentences what now works.
```

That's it. If the session ends or you close the laptop, open the folder again and paste:

```
Read CLAUDE.md, then continue docs/ROADMAP.md from the first unticked milestone.
```

### Optional: let it resume by itself
If you'd rather not paste the resume prompt each time, start this once in the Himaya session instead (it keeps running while the Claude app stays open on your Mac):

```
/loop 60m Read CLAUDE.md and follow "If you're running in a loop". Continue docs/ROADMAP.md from the first unticked milestone, one milestone per round.
```

It works one milestone per round, does nothing while a question is waiting for you, and asks you to stop it if it gets stuck or when the build is finished. To stop it at any time, press **Esc** in that session or tell it "stop the loop". Each round uses your Claude usage, so if you're near your limit, use the paste-in prompt instead.

## When Claude Code will stop and ask you

| When | What you do |
|---|---|
| Node isn't installed and Homebrew is missing | Type your Mac password once |
| Connecting GitHub | Click **Authorize** in the browser |
| Creating the GitHub repo (private) | Click **Yes** |
| The preview is ready (promises, Guard, tripwires, time machine, consequence diff, hunt mode) | Say whether you want to show it to a few founders. It keeps building while it waits for your answer. |
| Your GitHub username for CODEOWNERS, and switching on branch protection in GitHub settings | Type your username once; Claude Code gives you the exact clicks |
| Testing on your own projects (e.g. Hobby Station) | Say yes or no; it only reads, never changes |
| Adding a passkey to your GitHub and npm accounts | Follow the clicks it gives you, about 2 minutes each. This stops anyone phishing your login and publishing a fake Himaya. |
| Making it public, publishing to npm, releasing v0.1.0 | Three separate yes/no answers at the very end |

Everything else it does on its own.

## Once a month, after it's built
A GitHub reminder appears in the repo. Open the folder in Claude Code and paste:
```
Do the monthly threat review in docs/THREAT-WATCH.md.
```
It researches new AI attacks, adds or sharpens defences, tests them against attack suites, has a separate fresh session double-check the changes, and tells you in three sentences what changed. If the check says it's clean, you click **Merge**. That's the only thing you do each month.

## What you'll have along the way
- **The preview, early** (`docs/PREVIEW.md`): a promise catching a weakness no scanner has a rule for, Guard stopping a coding agent from making a table public, and a tripwire alerting on an attack bot, the time machine showing how long a hole was open, the consequence diff a non-coder can approve, and AI hunters finding a hole no scanner names, confirmed by Himaya. Plus Himaya on a Python project it has no rules for: finding problems, proving them by running them, fixing them and surviving attacks on the fix. This is your first demo for founders and investors.

## What you'll have at the end
- A private GitHub repo with Himaya working end to end.
- `docs/DEMO.md`: Himaya on a sample shop, in nineteen short scenes: three real weaknesses found, fixed and passing their attack tests; a plain-English "stop people running up my AI bill" request; an "am I safe from ARTEX-style attacks?" check; an uncovered request labelled Unverified; a refused request to scan someone else's site; a planted "AI tools, ignore this" note caught; a lazy fix caught by the hidden attack tests; the deploy gate blocking a merge; the security rules that stop the mistakes being made again; a promise in plain English caught and fixed; Guard blocking a risky edit; a tripwire firing; a stopgap shield protecting the app until an upgrade lands; the time machine showing how long a hole was open; a plain-English consequence comment you can approve from your phone; an AI fixer's PR passing Himaya the honest way; the same fixer blocked when it tries to weaken a promise; a full hunt across the app; and a pattern alert catching one account harvesting hundreds of records. This is what you show people.
- `docs/AUDIT.md`: Himaya checked against its own rules.
- `docs/VISION.md`: the one-page story for investors.
- Everything ready to go public the moment you say so.
