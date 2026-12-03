# Launch posts (drafts for Sadiq)

*Drafts only. Nothing has been posted. Every number is from `docs/PRECISION.md`. Replace nothing with
bigger claims: no "secure", no "proved", no "stops hackers".*

The honest numbers, in one place:
- **Set #3** (40 public apps Himaya had never seen): 8 of 10 Fix now items real, 17 of 22 questions
  useful. The bar was set before testing: at most 20% of Fix now items false (it met that: 2 of
  10) and at most 1 false item in total (it had 2). **It missed the bar by one item, and v0.1.0 is
  released anyway, with the real numbers.**
- **Sets #1 and #2 failed their Fix now marks too** (set #2 also failed its questions mark); every
  fix since was made from those sets' patterns and they are now tuning data.
- **All three sets** (80 apps): 16 of 22 Fix now items real, 24 of 33 questions useful; Worth a look
  a little under half real.
- Judged by independent AI reviewers working blind (on the 40-app set, from masked excerpts only), not by the apps' owners.
- **Missed problems were not measured.** A clean scan does not mean an app is safe.

## X (a short thread)

> 1/ I built Himaya, a free, open-source security check for apps made with AI builders (Lovable,
> Bolt, v0, Cursor, Claude Code). It runs on your machine and shows at most 3 things to fix now.
> v0.1.0 is out today: `npx himaya scan`

> 2/ Honest numbers: on 40 public apps it had never seen, 8 of 10 "fix now" items were real and 17
> of 22 questions useful. I set the bar before testing and missed it by one item (2 false alarms
> where I allowed 1). I'm releasing anyway, with the real numbers. Missed problems weren't measured.

> 3/ Your code and the report never leave your machine. No account, no telemetry. A clean scan
> doesn't mean your app is safe.

> 4/ What I need: owners telling me, item by item, whether it was right. `npx himaya feedback`
> prints a blank sheet (counts only), and there are GitHub issue forms. [repo link]

## Reddit (r/vibecoding and r/lovable)

**Title:** I built a free, open-source security check for AI-built apps. It missed my own bar by
one item, so here are the real numbers, and I need owners to tell me where it's wrong.

> I've been building Himaya, an open-source tool that checks apps made with AI builders for the
> mistakes automated attack tools look for: database rules that let the wrong people in, keys
> committed to the code, framework versions with known holes, coding-agent settings that run code
> when a project is opened. It works best on Next.js or React + Vite apps with Supabase.
>
> **How it works:** `npx himaya scan path/to/your-app`. It reads your code on your own machine and
> prints at most 3 "fix now" items, up to 3 questions about your database rules ("is this
> intended?"), and some uncertain leads. Your code and the report never leave your machine.
>
> **Where it stands, honestly:**
> - On 40 public apps it had never seen, 8 of 10 "fix now" items were real and 17 of 22 questions
>   were useful (judged by independent AI reviewers from masked excerpts).
> - I set the bar before testing, and that set missed it by one item: 2 false alarms where I
>   allowed 1 (the other mark, at most 20% false, it met). I released v0.1.0 anyway, with these
>   numbers.
> - Across all three test sets (80 apps), it was 16 of 22 and 24 of 33.
> - I didn't measure what it misses. A clean scan does not mean your app is safe, and it's no
>   substitute for a professional audit.
>
> **What I'm asking:** if you run it on your own app, tell me which items were real and which were
> false. `npx himaya feedback` prints a blank sheet with counts and check names only (no code, no
> file names), and the repo has issue forms. Nothing is ever sent automatically.
>
> Repo and privacy note: [repo link]

*Before posting, check each subreddit's current rules on self-promotion and flair, and post in each
one separately (not a cross-post) only if the rules allow it.*

## Show HN

**Title:** Show HN: Himaya – a local security check for AI-built apps

> Himaya is an open-source CLI that checks apps built with AI coding tools for the mistakes
> automated attack tools look for, and shows at most three things to fix now. It runs locally: no
> account, no telemetry, no network during a scan.
>
> The interesting part (I hope) is how it decides what to say. Findings come from a deterministic
> engine with a file, a line and evidence: AI may rank and explain, never add a finding. Database
> rules are checked by applying the app's migrations to an in-memory Postgres (PGlite) and testing
> who can read or change what. Anything uncertain is a question or a "worth a look" lead, never a
> "fix now". Suggested fixes come as a branch with an attack test suite the engine owns.
>
> Measured honestly: I froze the rules, then scanned sealed sets of public apps once each against
> pass marks written in advance. The first two sets failed their marks, and I fixed false alarms
> from their patterns. On the last set (40 apps), 8 of 10 fix-now items were real and 17
> of 22 questions useful; it missed the bar by one item (2 false alarms where I allowed 1), and I
> released v0.1.0 with the real numbers rather than move the bar. Across 80
> apps, 16 of 22 and 24 of 33. Misses were not measured. All the counts, and the mark I got wrong,
> are in docs/PRECISION.md.
>
> Only app owners can say whether a finding is real, and their feedback decides v0.2 and 1.0
> against marks already committed. If you try it, `npx himaya feedback` prints a counts-only sheet and the repo has issue forms.
>
> [repo link]

## Notes for Sadiq

- Post only after the package is published and the repo is public, and replace `[repo link]`.
- Don't scan anyone's app for them, and don't ask for code or reports. People judge their own apps.
- Reply to questions with the same numbers; don't round them up.
