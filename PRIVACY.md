# Privacy

**Your code and your report never leave your machine.** Himaya has no account, no server, no
telemetry and no analytics. Nobody behind Himaya sees what you scan or what it finds, unless you
choose to post something yourself.

## Installing and starting Himaya

`npx himaya scan` asks npm to download Himaya and its dependencies from the npm registry (an
in-memory database engine, two code parsers and two settings-file readers), like any other npm
package. npm may contact the registry again on later runs to check for a newer version. Nothing
about your project is sent: npm asks the registry for packages by name, as every npm install does.

To avoid even that, install Himaya once into its own folder (`npm install himaya`) and run
`./node_modules/.bin/himaya scan <your app>` from there.

## What Himaya does on your machine

- `himaya scan` **reads** your project folder. It doesn't change, add or delete any file in it, and
  it doesn't install, build or run your app's code.
- To check your database rules, it builds a **temporary in-memory copy** of your database from your
  migration files, with no data in it. That copy is thrown away when the scan ends. Himaya never
  connects to your real database.
- It runs a few **read-only git commands**: which files are committed, how long a flagged line has
  been there, and your `himaya.md` settings on the main branch, if you have one. It never commits,
  pushes or changes your git history.
- **No network during a scan.** There is one optional feature, `--online`, which looks up package
  versions on the npm registry. It is off unless you type it, says so in the report, and sends only
  package names and versions.
- **Secrets stay masked.** If Himaya finds a key in your code, the report shows its name, file and
  line with the value hidden (for example `sk_live_••••••3f2a`).
- `himaya fix` writes a branch or a patch file on your machine for you to review. Himaya never
  pushes, merges or changes a live database.

## Feedback during the preview

`himaya feedback` prints a blank feedback sheet for your scan: counts, check IDs and check titles
only, never code, file names, lines or table names. **Nothing is ever sent automatically.** If you
want to share your judgement, open one of the issue forms on GitHub and copy in only what you
choose.

GitHub issues are **public** and show your GitHub username. Please never post code, file names,
table names, URLs or any key, even a masked one, and **fix anything real before you post**: a "real"
answer tells everyone your app has that weakness until it is fixed. A problem in Himaya itself goes through [SECURITY.md](SECURITY.md), privately.

## How feedback is used

- Answers are counted toward the preview's pass marks
  ([docs/preview-kit/PASS-MARKS.md](docs/preview-kit/PASS-MARKS.md)) and published in
  `docs/PRECISION.md` only as anonymous totals, for example "Fix now: 13 of 15 real, from 4 owners".
  The issue form asks whether your answers may be counted; if you say no, they aren't.
- If feedback points to a false alarm that also appears in another app, it may lead to a rule change.
  The change is written as a general rule with made-up test examples, never with your code.

## What Himaya is not

- It is not a guarantee that your app is safe, and it doesn't replace a professional security audit.
  It closes common weaknesses that automated attack tools look for. **A clean scan does not mean your
  app is safe.**
- On 40 public apps it had never seen, 8 of 10 Fix now items were real and 17 of 22 questions were
  useful, as judged by independent AI reviewers who saw only masked excerpts (not by the apps'
  owners: that is what this preview is for). Across all three test
  sets (80 apps) it was 16 of 22 and 24 of 33. Problems Himaya missed were not measured.
  `docs/PRECISION.md` has every count.
