# Pass marks (written for the private preview, now for public feedback on v0.1.0)

> **Now public user feedback on v0.1.0, deciding v0.2 and 1.0 (Sadiq, 3 December 2026, decided
> before any feedback existed).** There was no private preview, and v0.1.0 is a full release, not a
> preview. These marks stay exactly as written below and apply to public feedback on v0.1.0: they
> decide whether v0.2 and later 1.0 are released. "The feedback sheet" means the GitHub issue forms
> (with the blank sheet `himaya feedback` prints). "Preview" below means v0.1.0, and "the preview
> version" means the version being judged. **Owners who report are the owners:** each person who
> confirms in the form that they own or maintain the app they scanned counts as one owner. "Kits
> sent" can't be counted for a public release and is reported as not applicable. The only wording
> changed below is the release step. It first read "release v0.1 publicly", then "drop the preview
> label" (public preview), and now "release the next version (v0.2, and later 1.0)".

*Written 3 December 2026 and committed before any preview starts. These marks are fixed once the
first preview owner has run Himaya. If they ever had to change, the preview would start again with
new owners, and the results so far would be published as they are, with the pass or fail they had
under these marks.*

## What is measured

App owners run `himaya scan` on their own app, on their own machine, and judge the items it shows.
They know their app; nobody else sees the code. Each owner fills in the feedback sheet
(`FEEDBACK-SHEET.md`) and sends back only the answers and any comments they choose.

## Pass marks

| What | Pass mark |
|---|---|
| **Fix now** | At least **80%** of the Fix now items judged **real** by their owners |
| **Needs your answer** (questions) | At least **2 in 3** questions judged **useful** by their owners |
| **Minimum sample** | At least **3 owners** and at least **15 items** in total (Fix now items plus questions) |
| **Worth a look** | Not marked. The "would you have fixed this?" answers are reported as they are |
| **Conduct** | Nothing leaves the owner's machine except the answers they choose to send; no owner is named without their written yes |

If the minimum sample isn't reached, the result is **"too few to tell"**, never a pass, and the
rates are still reported with their counts.

## How items are counted

- **Only items Himaya shows** are counted: at most 3 Fix now items and at most 3 questions per
  scan. Items under "Later" are not counted.
- **Each item is judged by its first place**, the file and line the report prints. "N places" is
  one item.
- **Fix now:** "real", "false" or "not sure". **"Not sure" and a blank count as not real** for
  the mark.
- **Questions:** "useful" (it made the owner check something worth checking, whatever the answer)
  or "not useful". A question is not useful only if it was pointless; "intended" can still be a
  useful question. A blank counts as not useful.
- **One scan per app counts:** the owner's first scan with the preview version, whole or cut short
  by the time limit (a cut-short scan is counted as it is, and reported as cut short). Later scans
  after the owner changed their code are not counted.
- **An owner may send results for more than one app.** Each owner counts once toward the minimum
  of 3 owners; every app's items count toward the 15 items.
- **Counts are always reported**, not only percentages: for example, "Fix now: 13 of 15 real
  (87%), from 4 owners and 5 apps". Also reported: each bucket's count per owner (so one owner's
  share is visible), how many kits were sent against sheets returned, and how many sheets were
  withheld because their owner said no to the totals (those are not counted).
- **The owner's word is final.** Nobody re-judges an owner's answer, and an answer is never changed
  to make a mark pass.

## What happens with the result

- **Every mark passes and the minimum sample is reached:** Sadiq decides whether to release the
  next version (v0.2, and later 1.0).
- **Any mark fails, or too few to tell:** the result is published as it is in `docs/PRECISION.md`,
  and Sadiq decides what happens next.
- Rule changes made because of preview feedback still need a pattern seen in at least 2 apps, broken
  twins and an independent review. After a rule change, results from earlier preview scans are
  tuning data: they stay published with the pass or fail they had, and are not counted again
  toward these marks.
