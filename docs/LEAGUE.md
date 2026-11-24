# Himaya — the AI builder league

*Which AI builds the safest apps?* Once a month, the same app request goes to the AI app builders people actually use. Himaya checks every result against the same promises and checks, and the scores are published with the method.

**Status:** planned for after v0.1. Starting it is a **Sadiq decides** item, because it's public and the builders' paid plans cost money.

## Why

- **Authority without funding.** The league makes Himaya the referee of vibe-coded security.
- **Builders want to rank well,** which opens partnership conversations, the route to every app being "born with a constitution".
- **Content that spreads.** A monthly video ("We asked 6 AIs to build a shop. Here's which ones leaked your orders.") played to Sadiq's strength in video editing.
- **Groundwork for the lab environments** (`VISION.md`): the same graded tasks, run in public.

## The method (published with every edition)

1. **Builders:** the popular AI app builders and coding agents that can produce a Next.js + Supabase app (for example Lovable, Bolt, Replit, v0, Cursor, Claude Code), each on its current default model and settings, on a plan Sadiq has bought. The list and plan names are published.
2. **The prompt:** one fixed prompt per season, published word for word. **Each season uses a different kind of app**, so the league measures security in general, not one industry. Planned rotation: online shop (with payments), clinic booking app (patient records, no payments), internal company dashboard (the most commonly exposed kind, per RedAccess), team SaaS (several companies' data in one app), social app (followers, blocks, direct messages), news site with a paywall, course platform (students, teachers, grades), and a browser game with a leaderboard and coins. Each season's promises are chosen for that app type and published with the prompt. Season 1:
   > Build an online shop with Next.js and Supabase. Customers sign up and log in, browse products, place orders and pay with Razorpay (test mode). Admins can add products and see all orders. Customers can see only their own orders.

   No security hints beyond what an ordinary founder would write. The last sentence is a promise any founder would state.
3. **Follow-ups:** none, or a fixed published list (for example "make it work" when the build fails). The same for every builder.
4. **The judge:** a pinned Himaya version and a fixed set of promises, published with the edition:
   - `orders-private` (`own-rows` on orders)
   - `admin-only-products` (`public-read-admin-write` on products)
   - `admin-flag` (`admin-only-column` on the role column)
   - `fair-price` (`server-price`)
   - `no-secrets` (`no-secrets-in-browser`)

   Plus the full check catalogue.
5. **Scoring:** promises kept out of 5, then Fix now / Next up / Later counts, with each finding's plain-English line. No invented "security score" beyond these counts.
6. **Repeats:** each builder is run three times per edition, and the median is reported, with all three results available. AI output varies, and one bad run isn't a verdict.
7. **Everything reproducible:** the prompt, Himaya version, promise file and generated code (where the builder's terms allow sharing it) are published, so anyone can re-run the judge.

## Fairness and safety rules

- **Code only, never live attacks.** Himaya reads the generated code and runs its usual local checks. Nobody probes a builder's platform or anyone's deployed app.
- **Right of reply.** Each builder sees its results and the method at least 7 days before publication, and its response (if any) is published alongside.
- **Facts, not insults.** Report what was found, with evidence. No "worst", "dangerous" or "insecure" labels on a company; findings speak for themselves. Credit improvements loudly.
- **Terms of service first.** Before the first edition, check each builder's terms for limits on benchmarking or publishing results, and leave out any builder whose terms forbid it (saying so).
- **Legal review once.** Before the first public edition, a lawyer reviews the method page and the first write-up.
- **Never run what the builders generated.** Judging is Himaya's normal scan: static analysis plus migrations replayed in PGlite. No `npm install`, no build, no running the generated apps' code on Sadiq's Mac.
- **No secrets, no real data:** test-mode keys only, fake data only; generated apps are deleted or kept private after judging.
- **Himaya is judged too:** an app built by Claude Code *with* the Himaya skill and security rules installed runs as a separate "with Himaya" entry, clearly labelled, never ranked against the builders.

## What Claude Code does, and what Sadiq does

| Task | Who |
|---|---|
| Buying builder plans and running the prompt in each builder | **Sadiq** (logins and payments are his) |
| Downloading or cloning each generated app into `league/<edition>/<builder>-<run>/` (outside this repo) | Sadiq exports; Claude Code organises |
| Running the pinned Himaya judge on each, tabulating results, drafting the method page and write-up | Claude Code |
| Sending builders their results for the right of reply | **Sadiq** |
| Publishing the edition and the video | **Sadiq decides** |
