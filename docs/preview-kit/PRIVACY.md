# Private preview: privacy note

**Your code and your report never leave your machine.** You send only the answers on the feedback
sheet (real / false / not sure, useful or not, the kind of item) and any comments you choose to
write.

## What Himaya does on your machine

- `himaya scan` **reads** your project folder. It doesn't change, add or delete any file in it, and
  it doesn't install, build or run your app's code.
- To check your database rules, it builds a **temporary in-memory copy** of your database from your
  migration files, with no data in it. That copy is thrown away when the scan ends. Himaya never
  connects to your real database.
- It runs a few read-only git commands: which files are committed, how long a flagged line has been
  there, and your `himaya.md` settings on the main branch, if you have one. It never commits, pushes
  or changes your git history.
- **No network during a scan** (run it as `./node_modules/.bin/himaya`, as the setup guide says, so
  npm itself isn't involved). No telemetry, no analytics, no usage reports, nothing sent to
  Himaya or anyone else. (There is an `--online` option that looks up package versions on the npm
  registry. It is off unless you type it; you don't need it for the preview.)
- **Secrets stay masked.** If Himaya finds a key in your code, the report shows its name, file and
  line with the value hidden (for example `sk_live_••••••3f2a`).

The one network step is **installing** Himaya: npm downloads Himaya's own dependencies (an in-memory
database engine, two code parsers and two settings-file readers) from the npm registry, like any other npm
install. Nothing about your project is sent then either.

## What you send back

Only what you choose to write on the feedback sheet: your answers (real / false / not sure, useful
or not, would you have fixed it) and any comments. You don't need to send:
- code, file names or file paths;
- the report itself or a screenshot of it;
- your app's name or address.

If you do include any of these in a comment, they are kept privately, never put in the public
repository, and deleted when the preview ends.

## How your answers are used

- They are counted toward the preview's pass marks (`PASS-MARKS.md`) and published only as
  anonymous totals, for example "Fix now: 13 of 15 real, from 4 owners".
- Your name and your app are never published unless you say yes in writing.
- If a comment points to a false alarm that also appears in another app, it may lead to a rule
  change in Himaya. The change is written as a general rule with made-up test examples, never with
  your code.
- You can ask for your answers to be deleted at any time before the results are published.

## What Himaya is not

- It is not a guarantee that your app is safe, and it doesn't replace a professional security
  audit. It closes common weaknesses that automated attack tools look for.
- On 80 public apps, earlier versions of Himaya had about 3 in 4 of their Fix now items and about 3
  in 4 of their questions judged right by independent reviewers who saw only masked excerpts (16 of
  22, and 24 of 33; `docs/PRECISION.md` has the counts). Only you know your app, which is why the
  preview asks you to judge them.
