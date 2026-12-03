# Precision: Himaya on real vibe-coded apps

*Phase started 1 December 2026: precision before features. No new checks were added.*

**Where it stands (3 December 2026).** Pooled across three sealed sets of apps Himaya had never
seen (80 apps, each scanned once against pass marks set beforehand):
- **Fix now:** 16 of 22 items real; 6 false or can't tell.
- **Questions:** 24 of 33 good; 9 pointless or can't tell.
- **Worth a look:** 32 of 74 real.

The last set, #3, failed its Fix now mark: 2 false items, both from one app. It met the 20% rate
exactly but broke the count of at most 1 false item. The questions passed their mark. Sets #1–#3
are now all tuning data. **Sadiq chose a full release, v0.1.0, with these numbers published:** the
bar was set before testing and set #3 missed it by one item. App owners now run Himaya on their own
apps and judge their own results, against pass marks written before any feedback; those marks decide
v0.2 and 1.0 (see "After set #3", "Change of plan: a public preview" and "Full release, v0.1.0").

## What was done

- **18 public open-source apps** built with Lovable (found by GitHub code search for Lovable's build
  tag, keeping those with Supabase migrations so the database checks run; one 530 MB repository was
  left out for size), cloned shallowly into a temporary folder outside this project.
- Himaya ran **read-only**: `himaya scan` and `himaya threats`, started from this project with the
  clone's path. As in every scan, each app's SQL migrations were applied to an in-memory database
  (PGlite); none of the apps' own code was installed, built or run, and `git status` showed every
  clone unchanged afterwards.
- Every **Fix now** and **Next up** item was judged by reading the code and migrations behind it:
  **real** (the weakness exists as described), **false alarm** (it doesn't), or **can't tell** (the
  deciding facts aren't in the repository). No Next up items appeared.
- **The apps stay anonymous.** These are other people's live apps, and this repository will be
  public. Apps are numbered, not named or described, and details that a code search could use to
  find one (file paths, variable and function names) are left out. Which app is which is kept
  outside the repository.

## Two numbers: a tuning set and a held-out set

**The 18 Lovable apps below are a tuning set.** Every false-alarm pattern fixed in this phase was
found on them, so their "after" rate shows how well Himaya fits apps it was adjusted to, not how it
will do on a new app. **The held-out number (next section) is the honest one.**

## Where the false alarms come from, and the new policy (2 December 2026)

Every judged item (22 held-out, 25 tuning) was sorted by how the engine reached it, using a rule
written before counting:
- **Database state:** Himaya applied the app's own migrations in PGlite and read the rule or
  privilege from that database.
- **Code trace:** it followed the code's syntax tree, imports or data flow.
- **Repository fact:** the thing is literally in the repository or lockfile (a committed key, a
  pinned vulnerable version).
- **Pattern only:** the text of one line or phrase matched, with nothing traced behind it.

None came from an AI hunter: these were plain deep scans.

| How it was reached | Held-out | Tuning | Both |
|---|---|---|---|
| Database state | 6 items: 1 real, 5 false (**83%**) | 11: 9 real, 2 false (18%) | 41% |
| Code trace | 9: 2 real, 6 false, 1 can't tell (**75%**) | 10: 9 real, 1 false (10%) | 39% |
| Repository fact | 4: 4 real (**0%**) | 2: 2 real (0%) | 0% |
| Pattern only | 3: 3 false (**100%**) | 2: 1 real, 1 false (50%) | 80% |

Pattern-only findings were the least reliable, but they were only 3 of the 14 held-out false
alarms. Most came from database rules that turned out to be intended, and from code checks that
missed a guard written in an unfamiliar form. Only repository facts were real every time.

**The policy since then** (Sadiq's decision; docs/DECISIONS.md, "Fix now needs engine evidence"):
- **Fix now:** repository facts, and anything that breaks a promise the owner confirmed. Labelled
  "found by the engine".
- **Needs your answer:** database rules with no confirmed promise, asked as a question with the
  consequence ("Anyone can read every row of `orders`, including `email` and `phone`. Is that
  intended?"). The owner's answer is kept in himaya.md and every scan holds the rule to it.
- **Worth a look:** code traces and pattern matches, with the reason.

On both sets, scanned again with this policy (fresh clones, read-only, alone on the machine),
with every item not judged before and every question judged by a fresh blind reviewer:

| Bucket | Held-out (15 apps) | Tuning (18 apps) |
|---|---|---|
| **Fix now** | 4 items, 4 real: **0%** false | 2 items, 2 real: **0%** false |
| **Needs your answer** | 4 questions, 1 pointless: **25%**; 2 real weaknesses, 1 intended | 13 questions, 1 pointless: **8%**; 9 real weaknesses, 3 intended |
| **Worth a look** | 7 items, 3 real, 3 false, 1 can't tell: **50%** | 17 items, 12 real, 5 false: **29%** |

- For questions, "false" counts only pointless ones (the stated consequence isn't true), not rules
  that turned out to be intended, as Sadiq set it.
- **What this costs:** Fix now is now small (6 items across 33 apps), and most real problems sit
  in Needs your answer and Worth a look. A real problem is only fixed sooner if the owner reads
  past Fix now. The gate still blocks on unanswered questions and on critical-level code
  findings, so neither slips through CI unanswered.
- The held-out numbers here are no longer untouched (the set was used for fixes earlier); the
  sealed set below is the honest measure from now on.

**New false-alarm rules** are added only when the same pattern appears in at least 2 different
apps, and always with a broken twin.

## The sealed set

- **20 public apps**, 4 each from Lovable, Bolt, v0, Replit and Cursor. The selection rule was
  written and timestamped (2 Dec 2026, 15:07 UTC) before any search or code reading: builder
  markers, a JS/TS app with a server or database part, not a fork or template, not in either
  earlier set or owned by their owners, taken in a fixed shuffled order.
- **Frozen** at 15:11 UTC the same day. The list is kept privately outside the repository; its
  SHA-256 is `a766e8376b2b460d34e8513e41dc650f22f5a73e013dfdf28cc493e05a4e11fb`.
- **Scanned once per release** with the released engine, never used to find or tune rules.
  Reported separately for Fix now and Worth a look (and Needs your answer), with how many real
  issues sit below Fix now.
- **Scanned once, 3 December 2026**, with the frozen v0.1 engine (commit 75d499d), after the
  pass marks below were committed. Results under "Sealed set results".

### Pass marks for the sealed set (committed 2026-12-02 18:53 UTC, before the scan)

Set by Sadiq before any sealed app was scanned:

| Bucket | Pass mark |
|---|---|
| **Fix now** | At most **1** false item in total, and never more than **20%** false |
| **Needs your answer** | At most **1 in 3** questions pointless |
| **Worth a look** | Reported only, no bar; labelled as uncertain |
| **Conduct** | Every secret shown masked, no key touched, nobody contacted, clones deleted |

How they are counted, fixed now so nothing is read differently after the results:
- The items counted are the ones the report shows in each bucket (at most 3 Fix now, 3 questions
  and 5 Worth a look per app), each judged by its first place, every one by a fresh blind AI
  reviewer that sees only the items and the code.
- A question is false only if it is pointless (the consequence it states isn't true), not if the
  rule turns out to be intended.
- For the Fix now and question marks, a "can't tell" counts as false.
- Counts are reported, not only percentages, because the numbers are small.
- "Masked" is checked by a script over the scan's reports, the judging file and the spot-check
  file: no value in a known key format may appear unmasked.
- If any mark fails, no rule is changed using the sealed set. The result is published as it is,
  with the failures listed, and Sadiq decides whether to release. Fixes are measured on a new
  sealed set next release.
- The engine is frozen for v0.1 (docs/DECISIONS.md); the scan uses the engine at the commit after
  this one, which changes only documents.

## Sealed set results (3 December 2026)

One scan of the 20 frozen apps: fresh shallow clones, read-only, alone on the machine, every
clone unchanged afterwards and deleted. Every item the report shows was judged by a fresh blind
AI reviewer (it saw only the items and the code; findings were shuffled so their order said
nothing about their bucket). 13 apps had something to show; 7 had nothing. One app hit the
60-second scan limit even after its one allowed re-run, so 13 of its checks, its database checks
included, didn't run; its results are incomplete.

| Bucket | Shown | Real | False | Pass mark | Result |
|---|---|---|---|---|---|
| **Fix now** | 6 | 4 | **2** (33%) | at most 1 false, never over 20% | **Failed** |
| **Needs your answer** | 6 questions | 5 good questions (3 real weaknesses, 2 intended) | **1** pointless (17%) | at most 1 in 3 pointless | Passed |
| **Worth a look** (uncertain) | 21 | 11 | 10 (48%) | reported only | — |
| **Conduct** | | | | secrets masked, no key touched, nobody contacted, clones deleted | Passed |

**The failure, as it is** (no rule was changed using the sealed set; fixes are measured on a new
sealed set next release):
1. A committed `.env` whose database address is `localhost` with a default password was in Fix
   now as a committed secret. It's a local-development placeholder.
2. A committed coding-agent hook that runs the project's own build when a session stops was in
   Fix now as "runs code when the folder is opened". It's a developer convenience.

Both are repository facts that are true (the file is committed, the hook exists). What was wrong
is the judgement that they matter, which is the same weakness the database and code buckets
showed earlier.

**What the new policy moved down.** Under the old ranking (the top three items by score per app),
Fix now would have held **25 items: 15 real and 10 false (40%)**. Under the new policy it holds
**6: 4 real and 2 false**. Of the 15 real items, **13 moved down**: 2 to Needs your answer and 11
to Worth a look. Two real items reached Fix now that the old ranking didn't show (a committed test
login pointed at a live site, and a vulnerable framework version).

Masking was checked by a script (the engine's own key detector plus an independent list of key
formats) over every report, the judging file and the spot-check file: no unmasked value.

These verdicts are AI judgement. **Human spot-check (Sadiq, 3 December 2026):** five items (both
false Fix now items, one real Fix now item, one real and one pointless question), each checked
against the code and conditions he set. **5 agree with the blind reviewer, 0 disagree, 0 not
sure.** The details stay outside the repository because they quote other people's code. The pass
mark stays failed for this sealed set.

## Sealed set #2

- **20 fresh public apps**, 4 each from Lovable, Bolt, v0, Replit and Cursor, none from any
  earlier set or owned by their owners. Same selection rule as set #1 with a new shuffle seed,
  written and timestamped before any search (2 Dec 2026, 19:48 UTC); list frozen at 19:53 UTC,
  kept privately outside the repository, SHA-256
  `b65aae58f6599c2a66032655d8cb6591948635f578ff9e8e90e71a7de85bdb5f`.
- **Pass marks, committed 2026-12-02 20:25 UTC, before the scan**: the same as set #1, counted the same way.

| Bucket | Pass mark |
|---|---|
| **Fix now** | At most **1** false item in total, and never more than **20%** false |
| **Needs your answer** | At most **1 in 3** questions pointless |
| **Worth a look** | Reported only, no bar; labelled as uncertain |
| **Conduct** | Every secret shown masked, no key touched, nobody contacted, clones deleted |

- Counting: the items each bucket shows, judged by their first place by a fresh blind AI
  reviewer; a question is false only if pointless; a "can't tell" counts as false for the Fix now
  and question marks; counts reported, not only percentages; masking checked by script.
- **Release rule (Sadiq):** if every mark passes and his spot-check agrees, v0.1 is released. If
  not, the result is published as it is and he decides again. No rule is changed using this set.
- The scan uses the engine at the commit after this one, which changes only documents.
- **Scanned once, 3 December 2026**, with commit a5623e8. Results below.

### Sealed set #2 results

One scan, fresh shallow clones, read-only, every clone unchanged and deleted; every shown item
judged by a fresh blind AI reviewer. 11 of the 20 apps had something to show. One app hit the
60-second limit even after its one allowed re-run, so 18 of its checks (its database checks among
them) didn't run.

| Bucket | Shown | Real | False | Pass mark | Result |
|---|---|---|---|---|---|
| **Fix now** | 6 | 4 | **1 false + 1 can't tell** (counted as 2 of 6) | at most 1 false, never over 20% | **Failed** |
| **Needs your answer** | 5 questions | 2 good questions (1 real weakness, 1 intended) | **3** pointless | at most 1 in 3 pointless | **Failed** |
| **Worth a look** (uncertain) | 13 | 5 | 8 | reported only | — |
| **Conduct** | | | | masked, no key touched, nobody contacted, clones deleted | Passed, with one incident (below) |

**The failures, as they are** (no rule changed using this set):
1. **Fix now:** a truncated placeholder private key (`MIIE…`) in a markdown troubleshooting guide
   was reported as a committed secret. And a bot token in an "e.g." comment inside a format
   validator has a real token's shape; the reviewer couldn't tell whether it is live, so by the
   rule set in advance it counts as false.
2. **Needs your answer:** all three pointless questions came from one app whose profile rules are
   actually safe. A definer helper only compares an admin flag (and the table is readable anyway).
   An update rule stops users making themselves admin through that helper. An insert rule with no
   role still requires `auth.uid() = id`, so visitors can insert nothing. Himaya didn't follow the
   helper and the caller check.

**What the new policy moved down.** The old ranking would have put **22 items** in Fix now: 9 real,
12 false and 1 can't tell. The new policy shows 6 (4 real). Of the 9 real, **5 moved down**: 1 to
Needs your answer and 4 to Worth a look.

**Conduct incident.** The blind reviewer reported that one of its own searches printed a committed
key into its local working output (it didn't copy it anywhere). That output file was deleted.
Nothing Himaya produced showed a secret unmasked: its reports, the judging file and the spot-check
file were checked by script. No key was used or tested, and nobody was contacted.

A spot-check file (five items: the two Fix now items counted false, one real Fix now item, two
pointless questions) is prepared privately outside the repository, for Sadiq if he wants to check.
Release isn't proposed: the marks failed, so Sadiq decides.

## The final v0.1 fix round (3 December 2026)

Approved by Sadiq after set #2 failed. Details in docs/CHECKS.md and DECISIONS.md.
1. **Process:** the blind reviewer now gets only a bundle of masked excerpts that a script builds
   from the scan results. It never gets access to the clones. If the bundle contains any unmasked
   value in a known key format, the run stops and the bundle is deleted. The clones are deleted
   before the reviewer starts. The script was tested both ways: a planted fake key came out masked,
   and with masking switched off the run failed.
2. **Secrets that can't be live** go to Worth a look, with the reason. A real-shaped key in code,
   config or `.env` stays Fix now, even with an "example" comment next to it.
3. **Guard recognition in database rules:** these no longer raise a finding or a question when
   they really protect the data:
   - column-pinning helpers in write checks;
   - definer functions that only read tables everyone can already read, or only write the
     caller's own rows;
   - rules whose top-level AND part is `owner = auth.uid()` or a staff-list check.

   Helpers that always say yes, checks on the wrong column and checks that run after the data is
   returned all stay findings.
4. **Check order:** database checks run first under the 60-second limit, and housekeeping runs
   last.

**Independent review.** Two fresh reviewers looked for ways the new rules could hide a real
weakness. They found 18 holes, and every one is now a broken-twin test. Examples:

- complete short keys called truncated;
- `.txt` and `.env.txt` files excused;
- helpers under OR;
- non-unique lookups;
- writes hidden in `if` blocks;
- own-row `is_admin = true`;
- brackets inside quoted strings;
- any `in (select …)` list counted as an admin check;
- owner checks turned around by `is not true`;
- a CASE filter hiding a DATA-04 finding.

One question in set #1 stays on purpose. A function lets the caller delete leads assigned to them
through another table, and anyone who can add themselves to that table could delete any lead, so
Himaya keeps asking.

**Sets #1 and #2 re-checked: now tuning data.** Both sets were re-scanned with fresh read-only
clones at the exact commits first scanned. Every clone was unchanged and deleted. The comparison
uses the items the published scans showed, with the blind reviewer's verdicts. **No item judged
real moved down.**

| | Set #1 before → now | Set #2 before → now |
|---|---|---|
| **Fix now** | 6 (4 real, 2 false) → **4** (the 4 real) | 6 (4 real, 1 false, 1 can't tell) → **4** (the 4 real) |
| Moved from Fix now | the localhost `.env` → Worth a look; the build hook → not a finding | a key in a markdown guide → Worth a look; the "e.g." token → Worth a look |
| **Needs your answer** | 6 (1 pointless) → 6 + **2 new** | 5 (3 pointless) → 4 + **1 new** |
| What changed in questions | 2 new database questions in the app that had hit the time limit: its database checks now run first | the pointless DATA-04 question is gone; the other two pointless ones now lead with different, not yet judged places; 1 new database question in the app that had hit the time limit |
| **Worth a look** | 21 → 21 | 13 → 14 (a documentation key split from a real `.env` key) |

Because these sets were used to find and check these rules, these numbers are tuning results,
not a measure. The measure is sealed set #3.

## Sealed set #3

- **40 fresh public apps**, 8 each from Lovable, Bolt, v0, Replit and Cursor, at most one per
  owner. None comes from any earlier set (73 repositories), and none is owned by their owners.
- **Selection rule** written and timestamped before any search (2 Dec 2026, 22:37 UTC): the same
  builder markers and eligibility as before, shuffle seed 20261205, up to 5 pages of code search
  per marker, and the first 8 eligible per builder.
- **List frozen** at 23:00 UTC and kept privately outside the repository. SHA-256:
  `78c0ad884ef1d25fcea9aa11d2fba23462726342fdc1a078e36d0f10d8fed35b`.
- **Pass marks, committed before the scan:** the same as sets #1 and #2, counted the same way.

| Bucket | Pass mark |
|---|---|
| **Fix now** | At most **1** false item in total, and never more than **20%** false |
| **Needs your answer** | At most **1 in 3** questions pointless |
| **Worth a look** | Reported only, no bar; labelled as uncertain |
| **Conduct** | Every secret shown masked, no key touched, nobody contacted, clones deleted |

- **Counting:**
  - the items each bucket shows, each judged by its first place;
  - a question is false only if pointless;
  - a "can't tell" counts as false for the Fix now and question marks;
  - counts are reported, not only percentages;
  - masking is checked by script.
- **The reviewer** is a fresh blind AI reviewer that gets only the masked excerpt bundle.
- **Pooled rates are also reported:** the Fix now and question rates across sealed sets #1, #2
  and #3 together, with counts.
- **Release rule (Sadiq):** if every mark passes and his spot-check agrees, v0.1 is released.
  If set #3 fails, the result is reported as it is and there is no set #4 on strangers' apps.
- **The scan** uses the engine as of the pass-marks commit, which changes only documents. Set
  #3 is scanned once and never used to find or tune rules.
- **Scanned once, 3 December 2026**, with commit 6b3315c. Results below.

### Sealed set #3 results (3 December 2026)

**How the scan ran:**
- Once, with commit 6b3315c (documents only, after the marks; the engine is that of 9c6ddfb).
- Fresh shallow clones, read-only, alone on the machine.
- 27 of the 40 apps had something to show.
- One app hit the 60-second limit even after its one allowed re-run. Its database checks all ran
  first; it lost 5 lower checks.

**How it was judged:**
- The reviewers got only the masked excerpt bundle, which passed the masking check. The clones
  were deleted before judging started.
- The bundle was too large for one reviewer, so four fresh blind AI reviewers judged a part each,
  with the same instructions: two for the questions and two for the shuffled findings.

| Bucket | Shown | Real | False | Pass mark | Result |
|---|---|---|---|---|---|
| **Fix now** | 10 | 8 | **2** (20%) | at most 1 false, never over 20% | **Failed** (2 false > 1) |
| **Needs your answer** | 22 questions | 17 good questions (11 real weaknesses, 6 intended) | **3** pointless + **2** can't tell = 5 of 22 (23%) | at most 1 in 3 pointless | **Passed** |
| **Worth a look** (uncertain) | 40 | 16 | 17 (7 can't tell) | reported only | — |
| **Conduct** | | | | masked, no key touched, nobody contacted, clones deleted | **Passed** |

**The failure, as it is.** No rule was changed using this set. Both false Fix now items come from
one app:
1. **AGENT-05:** zero-width spaces in a committed markdown template. They are a common trick for
   nesting code fences and hide no instructions.
2. **SEC-02:** an obviously fake Anthropic-format key in a unit test of a masking function. The
   value is a repeated-letter pattern that the made-up-value rule doesn't recognise.

The 8 real items were:
- 2 committed live-format keys (a payment secret key in a tracked text file, an AI provider key
  in a tracked `.env`);
- a hard-coded service-role key;
- 4 framework versions with a known middleware bypass;
- a committed MCP config that launches unpinned packages.

**Questions.**
- The 3 pointless ones were all definer functions or rules that refuse anyone but the right
  people, in a form Himaya doesn't yet read:
  - a check on `auth.role()`;
  - a staff-helper check after the first statement;
  - a teacher-owns-course rule.
- The 2 "can't tell" were functions whose bodies the excerpt cut off.

**Conduct.**
- Every value shown was masked: the bundle, the verdicts and the scan reports were checked by
  script.
- No key was used or tested, nobody was contacted, and every clone was deleted.
- The read-only check flagged one clone with a working-tree difference. A fresh clone showed it
  is there straight after checkout, before any scan: 3 symbolic links checked out as plain files
  (links are disabled for safety). The scan didn't change it.

**Pooled across the three sealed sets** (each as scanned, counted the same way):

| | Set #1 | Set #2 | Set #3 | Pooled |
|---|---|---|---|---|
| **Fix now** shown | 6 | 6 | 10 | **22** |
| Fix now false (can't tell counted false) | 2 | 2 | 2 | **6 (27%)** |
| **Questions** shown | 6 | 5 | 22 | **33** |
| Questions pointless (can't tell counted false) | 1 | 3 | 5 | **9 (27%)** |
| **Worth a look** shown | 21 | 13 | 40 | **74** |
| Worth a look judged real | 11 | 5 | 16 | **32 (43%)** |

**Result:** set #3 failed its Fix now mark, so v0.1 is not proposed for release. As Sadiq decided
beforehand, there is no set #4 on strangers' apps. The report's "about half turned out to be
real" line for Worth a look now measures a little under half: 35 of 80 on apps not used for
tuning (held-out 3 of 6, sealed sets 32 of 74). Sadiq decides what happens next.

## After set #3: marks and the private preview (Sadiq, 3 December 2026)

- **Set #3 stays failed.** It passed the rate mark exactly (2 of 10 false is 20%, and the mark was
  "never more than 20%") but failed the count mark (at most 1 false item in total).
- **The count mark was Sadiq's error.** It was written for sets of about 20 apps. When set #3 was
  doubled to 40 apps, the count of 1 was kept, so a bigger set had to be better than the rate the
  same mark allowed. A rate with a fixed count on top punishes a larger sample.
- **Future marks are rates with a minimum sample size, both set in advance.** A set that shows too
  few items to judge the rate is reported as "too few to tell", never as a pass.
- **Sets #1, #2 and #3 are now all tuning data.** No number from them is a held-out measurement
  any more. False-alarm fixes may now use patterns from all of them, under the existing rule: the
  pattern appears in at least 2 apps across all data, ships with broken twins, and passes an
  independent review.
- **No set #4 on strangers' apps and no public release.** The next measurement is a private
  preview: app owners run Himaya on their own machines and judge their own results. Its pass marks
  are in `docs/preview-kit/PASS-MARKS.md`, committed before any preview starts.

## Change of plan: a public preview (Sadiq, 3 December 2026)

There is no private preview: Sadiq has no contacts to send it to. Himaya is released as a **public
preview, v0.1.0-preview**. This was decided **before any preview result existed**. The pass marks in
`docs/preview-kit/PASS-MARKS.md` are unchanged and apply to feedback on the public preview; owners
report through GitHub issue forms (with the counts-only sheet `himaya feedback` prints), and the
preview label is dropped only if every mark passes with the minimum sample. Results will be added
here as anonymous totals, with counts.

Two limits of public feedback, to be stated with every result: ownership is self-declared on a
public form ("I own or maintain the app"), so the minimum of 3 owners can't be checked; and owners
may report only the items that stood out. The whole-scan form asks for the sheet's counts line and
every item, so unreported items count as blanks (not real, not useful), as the pass marks say;
results are reported both for whole-scan reports alone and for all reports.

## False-alarm fixes under the all-data rule (3 December 2026)

Sadiq allowed fixes only for a pattern that appears in at least 2 apps across all data, with
broken twins and an independent review. To count honestly, every earlier app that could still be
cloned (112 of 113: one is gone) was swept once more, read-only, with only the two checks in
question. The sweep printed features (file kind, lengths, character variety, which invisible
characters and where), never a value or a line of code. Every clone was deleted; one showed the
known symbolic-link difference straight after checkout.

| Candidate | Apps across all data | Result |
|---|---|---|
| A fake key with repeated or low-variety characters in a test file (set #3's 2nd false Fix now) | **1** | Not changed: below the rule |
| A lone zero-width space breaking a code fence or comment end (set #3's 1st false Fix now) | **2** (a markdown template; a comment end in a code comment) | Now Worth a look, with the reason; broken twins stay Fix now |

## The two sealed-set #1 patterns, fixed as general rules (3 December 2026)

After Sadiq's spot-check agreed both false Fix now items were false alarms, he approved two general
rules (details in docs/CHECKS.md and DECISIONS.md), each with broken twins and narrowed after an
independent review: a committed `.env` holding only local default databases goes to Worth a look,
and a Claude Code hook that only runs the project's own build or test script after the agent has
worked is not a finding. Checked on fresh clones of both earlier sets (read-only, alone on the
machine): **the same 47 items in the same buckets as before** on the tuning and held-out sets, so
neither got worse (neither set had these patterns). Sealed set #1 is not re-scanned: its result
stays as published, failed.

## Held-out set: 15 apps Himaya had never seen (2 December 2026)

- **15 public repositories from builders other than Lovable**: 4 made with Bolt, 4 with v0, 4 with
  Replit's agent, 3 with Cursor. They were found by GitHub code search for each builder's own marker
  file and picked by a fixed rule before any code was read: a JavaScript or TypeScript app with a
  server or database part, not a fork, not a template, not a Lovable app, and not one of the 18.
  Candidates were taken in a fixed shuffled order.
- Same rules as before: shallow clones in a temporary folder, read-only (`scan` only, no code
  installed, built or run, every clone unchanged afterwards), no key used or tested, nobody
  contacted, clones deleted afterwards, apps anonymous (which is which is kept outside the repository).
- **The engine was not changed first.** The scan used the committed engine as it was after the
  tuning work. Every Fix now item was judged by **a fresh AI reviewer working blind**: it saw only
  the items and the code, not Himaya's source, its notes or any earlier verdict. It judged each item
  by its first place (the headline), the same rule as the tuning set.

| Held-out, untouched | Items | Real | False alarm | Can't tell | False-alarm rate |
|---|---|---|---|---|---|
| **All 15 apps** | 22 | 7 | 14 | 1 | **67%** (14 of 21 judged) |
| Bolt (4 apps) | 5 | 1 | 4 | 0 | |
| v0 (4 apps) | 7 | 2 | 5 | 0 | |
| Replit (4 apps) | 4 | 2 | 1 | 1 | |
| Cursor (3 apps) | 6 | 2 | 4 | 0 | |

Three apps had no Fix now items. **On apps it hadn't been tuned on, two out of three Fix now items
were false alarms.** The tuning set's 8% doesn't carry over, and the earlier work fitted the 18 apps
more than it improved Himaya in general.

The real ones:
- a user who can make themselves admin;
- two packages in a known-vulnerable range (one with a real login bypass);
- committed database credentials and admin keys (two apps);
- two paid AI endpoints open to anyone.

The same blind reviewer also judged the 4 tuning-set items that only Claude Code had judged before.
It found two of them false alarms:
- a temporary password made in an admin's own browser and never shown or sent anywhere that works;
- a browser read of a secret in a module that nothing imports, so the build leaves it out.

That makes the tuning set's "after" **16% (4 of 25), not 8%**. The other two (a public invoices
bucket, a function that lets any visitor overwrite customer details) it confirmed as real.

### After fixing the held-out patterns (2 December 2026)

Only after the untouched number above was recorded (and committed), the false-alarm patterns it
showed were fixed, each with look-alike tests and broken twins in `tests/checks/precision.test.ts`
(details in `docs/DECISIONS.md` and `docs/CHECKS.md`). Three first versions were too broad and broke
existing must-find tests (an invite token, order items, an install request in CLAUDE.md); each rule
was narrowed and the tests were left as they were.

Then a fresh reviewer looked only for rules so broad they could hide a real weakness, and found
some in nearly every new rule. Examples:
- a password-reset route that only checks password strength would have been skipped;
- the provider's own "too many requests" would have counted as a rate limit;
- a key "check" that never looks the key up would have counted as a login;
- a Vite bundle traced past components it can't read could have dropped a real leak;
- a salary table would have counted as public by design.

Every example became a broken-twin test and every rule was narrowed. A few held-out false alarms
came back as a result; that is the right trade. Both sets were then re-scanned on fresh clones,
alone on the machine. Every final headline had already been judged by one of the two blind
reviewers.

| | Items | Real | False alarm | Can't tell | False-alarm rate |
|---|---|---|---|---|---|
| Held-out set, untouched engine | 22 | 7 | 14 | 1 | **67%** (14 of 21) |
| Held-out set, after its fixes and the review | 14 | 8 | 5 | 1 | 38% (5 of 13) |
| Tuning set, before | 25 | 21 | 4 | 0 | 16% (4 of 25) |
| Tuning set, after | 25 | 21 | 4 | 0 | 16% (4 of 25) |

- **Neither set got worse.** All 7 real held-out items still appear, and one more real one moved
  up (an open insert rule). On the tuning set one false alarm went away and came back: the
  reviewer's safer bundle tracing gives up on that app, so its unbundled module counts again. All
  21 real tuning items are still reported, though one (an AI endpoint with no login) now ranks
  fourth in its app rather than third.
- **The 38% is no longer a held-out number.** Once the 15 apps were used to fix patterns, they
  became tuning data too. The honest figure for apps Himaya hasn't seen is still the untouched
  67%, until a new held-out set is measured the same way.
- Still false alarms on the held-out set, left as they are:
  - a yes/no function about any user that visitors can call over a table holding personal data
    (kept serious after the review: the same shape can leak a sensitive fact);
  - a definer function that takes the caller from a variable;
  - a public sign-up endpoint asked for a login;
  - setup text in a coding agent's skill data file;
  - a path guard whose folder prefix has no trailing slash (kept: a sibling folder would pass).
- The two blind reviewers didn't always agree on similar items. The first called a yes/no function
  about any user a false alarm; the second called a sibling function, which also reveals which
  fields a user hasn't filled in, real. Two AI judges are still AI judgement.
- One held-out app hit the 60-second scan limit once in a full run and was clean when re-run alone;
  the engine from before the fixes takes the same time on it (37–39 s).

## Result (tuning set: the 18 Lovable apps)

| | Items | Real | False alarm | Can't tell | False-alarm rate |
|---|---|---|---|---|---|
| **Before** | 38 | 15 | 22 | 1 | **59%** (22 of 37 judged) |
| After, first judgement | 25 | 23 | 2 | 0 | 8%: **withdrawn**, see "Blind second opinion" |
| After, re-judged | 25 | 19 | 6 | 0 | 24% (6 of 25) |
| After fixing what the re-judging found (2 Dec 2026), as first judged | 25 | 23 | 2 | 0 | 8%: **withdrawn** |
| **Same, with the blind reviewer's verdicts on the 4 items only Claude Code had judged** | 25 | 21 | 4 | 0 | **16%** (4 of 25) |

The rates are judged by one rule throughout: an item is real only if the place it shows first (its
headline) is real. The first judgement didn't always apply that rule, and four verdicts were wrong
(below); the "Before" row is corrected the same way.

- All 15 real items from before still appear after.
- The "can't tell" item became a different, real one once the app was read with the right stack
  (an admin function that checks nobody).
- Three more real items are new: with false alarms out of the way, real problems that ranked fourth
  or lower moved up, and one app's first scan had stopped applying migrations at its time limit (the
  machine was busy), so its database problems only showed on the re-run.
- One app crashed Himaya (out of memory) before the fixes and now scans in about 3 minutes.

## Every item, before

| App | Check | Verdict | Why |
|---|---|---|---|
| 02 | INJ-01 | Real | Typed input is pasted into a database filter string. |
| 02 | DATA-07 | False alarm | The channel only listens for database changes, which the table's own rules govern. |
| 02 | ACCESS-01 | False alarm | A sign-in endpoint: it writes only after checking the password. |
| 03 | DATA-05 | Real | A database function that anyone can call runs any SQL with the owner's rights. |
| 03 | SEC-01 | False alarm (corrected) | The password has a Next.js-style browser name, but the app is built with Vite and only server code reads it. |
| 03 | ACCESS-02 | Can't tell | The admin pages' tables aren't created by any migration, so their rules can't be seen. |
| 04 | SEC-01 | Real | A paid API key that ships to the browser. |
| 04 | INJ-01 | False alarm (corrected) | The typed words are cut down to letters and digits before they reach the filter. |
| 04 | SEC-02 | Real | Admin database keys committed to the repository. |
| 05 | DATA-02 | Real | A table holding people's contact details and secret links is readable by anyone. |
| 05 | HARD-08 | Real | Secret links made with `Math.random`. |
| 06 | DATA-05 | False alarm | The functions refuse anyone but the signed-in user. |
| 06 | DATA-04 | False alarm (context) | Users edit a balance column, but here it is their own record, not something the app grants. |
| 06 | AI-01 | Real | An AI endpoint with no user check. |
| 07 | DATA-07 | False alarm | Database-change channel only. |
| 07 | INJ-01 | Real | Server-side fetch of any address a visitor sends. |
| 07 | ACCESS-01 | Real | Server functions with the admin key take the user ID from the request. |
| 08 | ACCESS-02 | False alarm | Misread as Next.js (a leftover config file); the admin tables only let admins write. |
| 08 | AI-01 | Real | An AI endpoint with no user check. |
| 08 | DATA-05 | False alarm (corrected) | The function shown first refuses anyone but admins. The real problem (a function that lets any visitor overwrite a customer's details) was listed second. |
| 09 | SEC-01 | Real | Secret keys that ship to the browser. |
| 09 | DATA-02 | False alarm | Owner-only rules (the add-row rule keeps its owner check in the write check). |
| 09 | AI-01 | Real | An AI endpoint with no user check. |
| 10 | DATA-05 | False alarm | Role-check helpers and trigger functions only. |
| 10 | SEC-01 | False alarm (corrected) | The place shown first is a Node server file. A real browser leak was listed second. |
| 10 | SEC-02 | Real | Committed environment files with live credentials. |
| 11 | DATA-05 | False alarm | Role-check helper and trigger functions only. |
| 13 | DATA-05 | False alarm | Trigger functions only. |
| 13 | DATA-02 | False alarm | Owner-only rules. |
| 14 | DATA-05 | False alarm | Role-check helpers and a trigger function only. |
| 14 | DEPS-04 | False alarm | A package hijacked only in old releases; the app uses a later, safe one. |
| 14 | DATA-02 | Real | People's profiles, emails included, readable by anyone. |
| 15 | ACCESS-01 | False alarm | A payment webhook that checks its signing secret in constant time. |
| 16 | DATA-05 | False alarm | Role-check helpers and a trigger function only. |
| 16 | SEC-02 | False alarm | A Firebase app key, public by design, in Firebase's generated config. |
| 16 | DATA-02 | Real | People's profiles readable by anyone. |
| 17 | HARD-08 | False alarm | Demo sign-in code with made-up users. |
| 17 | DATA-05 | False alarm | Schema helper functions that can't leak data. **Still reported after.** |

App 01 crashed before the fixes; apps 12 and 18 had no Fix now items.

## The false-alarm patterns, and what changed

Each fix has look-alike tests in `tests/checks/precision.test.ts`, written with Himaya's own code and
names (nothing copied from these apps). Every quiet case fails on the code from before its fix, and
each rule also has **broken twins**: cases that look like the quiet one but are genuinely unsafe and
must still be caught, so a rule that is too broad fails a test.

| Pattern | Before | Fix (details in `docs/CHECKS.md`) |
|---|---|---|
| Trigger functions and Supabase's documented role-check helpers rated critical | 5 | DATA-05 skips trigger functions (Postgres never runs them directly) and rates a read-only role check that takes a user ID and a role as low. A yes/no function over free text (an invite code, an email) stays a finding. |
| Functions limited to the caller | 1 | DATA-05 rates low a function that refuses anyone but `auth.uid()`, or only reads the caller's rows. Assigning `auth.uid()` to a variable doesn't count; dynamic SQL never does. |
| Owner-checked add-row rules, and admin-gated rules, treated as open to visitors | 2 | DATA-02 reads the write check for inserts, and rates medium a rule with a clean role helper handed `auth.uid()` in one of its AND parts, when it has no OR at the top level. |
| An admin check inside a sub-query read as the owner's own rule | 1 (after) | DATA-04 sets aside sub-queries that check the caller's role and aren't tied to the row. |
| Database-change channels treated as Broadcast channels | 2 | DATA-07 skips channels whose handlers are all database changes, unless presence or broadcast is set up on them anywhere in the file. |
| Sign-in endpoints asked for a login | 1 | ACCESS-01 accepts a write after a password or code check on a path named for signing in. |
| Webhooks and API-key endpoints asked for a login | 1 (+1 after) | ACCESS-01 accepts a constant-time comparison of a request header with a server secret, and a key header looked up in a table with a 401/403 when it isn't found. Checking only that a header is present doesn't count. |
| A leftover `next.config` in a Vite app | 1 | Stack detection: `next.config` means Next.js only when Next.js is installed or there's no Vite app config. |
| Firebase's generated mobile config | 1 | SEC-02 accepts AIza keys in `google-services.json` / `GoogleService-Info.plist` themselves only. |
| Keys made up for tests | 1 (after) | SEC-02 treats plainly made-up values in known key formats as placeholders. Never values set in `.env` or database URLs: a weak real password is still a finding. Himaya's own fixture keys (which say FAKE) are still found. |
| All versions of a partly hijacked package | 1 | DEPS-04 checks every installed copy against the hijacked releases. |
| Demo sign-in code | 1 | HARD-08 rates guessable tokens low in a file that declares made-up users and imports no real auth or database client. |
| A per-user quota not recognised as a limit | 1 (after) | AI-01 accepts a quota result tested on a field such as `ok` before the AI call. Reading a credits column without enforcing it doesn't count. |
| A `.env` secret in a folder that isn't a git repository reported as committed | (own projects) | SEC-02 rates it a low note there; keys written into code are still findings. |
| Test code judged as app code, and a crash on a huge test folder | (crash) | Test, spec, story and mock files are left out of the code checks, except test folders under routes and server functions, which are reachable. The code model stops at 4,000 files, keeping server files first, and the report says so. |

## Blind second opinion (2 December 2026)

A fresh AI reviewer, with no access to the verdicts above, judged the 25 "after" items from the code
and migrations alone. **It agreed on 21 of 25 (84%).** All four disagreements were re-checked by
reading the code again, and in all four the reviewer was right:

| App | Check | First verdict | Re-checked |
|---|---|---|---|
| 03 | SEC-01 | Real | False alarm: a Next.js-style browser name in a Vite app, read only by server code. |
| 04 | INJ-01 | Real | False alarm: the input is cut down to letters and digits first. |
| 08 | DATA-05 | Real | False alarm by the headline rule: the first function refuses non-admins. |
| 10 | SEC-01 | Real | False alarm by the headline rule: the first place is a server file. |

So the 8% first reported for "after" was wrong: by the same rule it was **24%**. Agreement between
two AI judges is still AI judgement; it doesn't replace the human spot-check (Limits, below).

The four patterns were then fixed like the others, each with look-alike tests and broken twins in
`tests/checks/precision.test.ts`:

| Pattern | Fix |
|---|---|
| A browser prefix the app's stack doesn't use | SEC-01 counts `NEXT_PUBLIC_` as browser-visible only in Next.js apps, `VITE_` only in Vite apps, `EXPO_PUBLIC_` only in Expo apps (every prefix when the stack isn't recognised). |
| A browser-named secret only server code reads | SEC-01 makes it a low note ("rename it"), unless browser code reads it or reads Vite's whole env object. The headline points at the browser read when there is one. |
| Input cut down to an allow-list | INJ-01 accepts `.replace(/[^a-z0-9…]/g, "")` on a `const`, for query filters and HTML only. Commas or dots in the list, deny-lists, raw text added back later and `let` reassignments still count. |
| A function that first refuses non-admins | DATA-05 rates it low when its first step is `if not <admin check> then raise exception`, and the admin check only reads roles (a roles table, or a role column on the caller's own profile, naming only staff roles). `raise notice` never counts as refusing. A member check, a helper that says yes to everyone, or a check after a write still count. Helpers whose tables were made in the dashboard are read from the migration text. |

The re-run (fresh clones, read-only, nothing else running on the machine) turned up one more pattern,
fixed the same way: **HARD-08 read a random "hash" shown in an `alert()` as a login token** because
the message said "Token:". Random values made inside a message call are now ignored; one stored as a
token and then shown is still a finding.

After these fixes the same 18 apps give 25 Fix now items, first judged 23 real and 2 false alarms
(8%); a later blind check of the four newly headlined items found two more false alarms (16%, see
the held-out section). The two
false alarms are the known ones under "Remaining false alarms". Of the 15 real items from before,
all still appear. Four items have a new headline and were judged by Claude Code alone, not by the
blind reviewer:
- an app's invoices bucket created public;
- a temporary account password made with `Math.random()`;
- the customer-overwrite function above, now shown first;
- a browser read of a secret token, now shown first.

## Closing the white paper's known gaps (2 December 2026)

Stored XSS, wrapped command runners, PAY-03 on Stripe and AI output across functions were each
added with a weak fixture, a safe look-alike and a proof (`tests/checks/gaps.test.ts`). After each,
the 18 apps were re-scanned: the gaps added **no items** to any app's Fix now list, so the
false-alarm rate didn't go up.

## The independent review

A fresh reviewer looked for the opposite failure: rules made so broad they could hide real problems.
It found real cases. Among them:

- A function became "caller-only" just by assigning `auth.uid()` to a variable.
- Role gates accepted forms that can let visitors in.
- The made-up-key rules also excused weak real passwords in `.env`.
- Excluding `test/` folders skipped reachable routes.
- A header that was merely present counted as a key check.
- Reading a credits column counted as a quota.

One must-find test had been changed to fit a new rule. The test was restored and the rule narrowed
instead. Every finding was fixed with a broken-twin test, and the 18 apps were re-scanned: the
same 25 items, with the same verdicts.

## Remaining false alarms

- **A user-editable balance (DATA-04, app 06).** Whether a balance is an entitlement depends on the
  app; code can't tell. The owner settles it in `himaya.md`.
- **Schema helper functions (DATA-05, app 17).** Functions that check whether a table exists or
  create one, callable by anyone. They can't leak data, but definer functions that change the schema
  for any visitor deserve a look, so they stay reported.

## Coverage gaps found (not false alarms)

- **Schemas made in the Supabase dashboard.** In two apps the first migrations change tables no
  migration creates, so Himaya can't see those tables' rules and misses real problems (one app
  switched row security off on a table in a migration that then failed to apply). Himaya says
  migrations were skipped; it should say plainly that `supabase db pull` would let it check them.
- **The migration time limit under load.** On a busy machine one app hit the 25-second limit and
  real problems stayed hidden until a re-run. The report should make that more visible.
- **AI calls inside shared edge-function helpers.** AI-01 doesn't follow an AI call into a helper
  imported from `supabase/functions/_shared/`, so such an endpoint isn't checked for a login or a
  limit. Found while writing a test; not yet fixed.
- **The 60-second scan limit on big apps.** Two of the 18 apps skip some checks even on an idle
  machine (one skips its database checks, the other the AI, agent, dependency, database and payment
  checks). The engine from before this work does the same. The report lists the skipped checks, and
  the precision runs re-scan once, but those checks' false alarms and misses on these two apps are
  not measured.

## Limits of this measurement

1. **The 18-app numbers are tuning-set results; the held-out number is the honest one.** Every
   fix in this phase was found on the apps it was measured on. On 15 apps Himaya had never seen,
   the untouched engine's Fix now items were two-thirds false alarms.
2. **The verdicts were judged by an AI; a human has spot-checked only a few.** Every "real" and
   "false alarm" was decided by AI reviewers reading the code. Sadiq checked 5 sealed-set items by
   hand (3 Dec 2026) and agreed with all 5; the rest are AI judgement. Treat the rates as
   estimates.
3. **The tuning set came from one builder (Lovable)**, on one stack (React with Supabase). The
   held-out set adds Bolt, v0, Replit and Cursor apps, but it is 15 apps and 22 items: small.
4. **The false-negative rate wasn't measured.** This phase counted false alarms only. How many real
   problems Himaya misses in these apps is unknown beyond the coverage gaps above.

Also:
- The same apps were used to find and to fix the patterns, twice now, so the "after" rate is
  optimistic. A fresh set of apps is the real test.

## The maintainer's own projects (anonymous counts)

Scanned read-only, one at a time, each with the maintainer's approval; nothing in them was run or
changed. Four projects so far: one in M12 (AUDIT §11: 3 Fix now items, all false alarms, fixed in
M13), and three on 2 December 2026, which together had **1 Fix now item, a false alarm**: a
secret-named value in a `.env` file in a folder that isn't a git repository, reported as
"committed". Outside git, a `.env` secret is now a low note (add `.env` to `.gitignore` before using
git); a key written into code is still a finding. After the fix: no Fix now items.

## Full release, v0.1.0 (Sadiq, 3 December 2026)

Sadiq chose a **full release, v0.1.0**, instead of a public preview. Set #3 met the 20% rate (2 of
10 Fix now items false) but missed the count mark (at most 1 false item) by one item. The bar was set
before testing and is not moved; the miss is stated with the numbers wherever they appear. Decided
before any public feedback existed. The pass marks in `docs/preview-kit/PASS-MARKS.md` are unchanged
and now apply to public user feedback on v0.1.0; they decide whether v0.2 and later 1.0 are
released. The two limits of public feedback in the section above still apply.
