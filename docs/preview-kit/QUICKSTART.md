# Himaya private preview: setup (one page)

Thank you for trying Himaya. You'll run it **on your own machine, on your own app**. It reads your
project and prints a report; it doesn't change your files, run your app or send anything anywhere
(see `PRIVACY.md`). Time needed: about 15 minutes, plus however long you spend on the answers.

**You need:** a Mac or Linux computer (Windows hasn't been tested yet), your app's code in a folder
on that computer, and **Node.js 22 or newer** (check with `node --version`; if it's missing or
older, install the LTS version from nodejs.org).

## 1. Put Himaya in its own folder

You'll receive one file, `himaya-0.1.0.tgz`, and a fingerprint for it (a long line of letters and
digits). Make a new folder **outside your app**, for example `himaya-preview` in your home folder,
and put the file there. Then open a terminal in that folder and check the fingerprint:

```bash
shasum -a 256 himaya-0.1.0.tgz
```

The line it prints must match the fingerprint you were sent. If it doesn't, stop and say so.

## 2. Install it (in that folder only)

```bash
npm init -y
```

```bash
npm install --ignore-scripts --no-audit --no-fund ./himaya-0.1.0.tgz
```

This installs Himaya into the `himaya-preview` folder only, not into your app and not system-wide.

## 3. Scan your app

Still in the `himaya-preview` folder, run (replace the path with your app's folder):

```bash
./node_modules/.bin/himaya scan ~/path/to/your-app
```

It usually takes under a minute. To keep the report to read at your own pace, save it in the
`himaya-preview` folder (it stays on your machine; please don't send it):

```bash
./node_modules/.bin/himaya scan ~/path/to/your-app > report.txt
```

**If your app uses Supabase** and has no `supabase/migrations` folder, Himaya can't check your
database rules and will say so. Export them first with `supabase db pull` (in your app's folder),
then scan again.

## 4. Read the report and fill in the feedback sheet

The report has these parts. Only the first two are counted:
- **FIX NOW**: at most 3 things Himaya found as facts in your code or settings.
- **NEEDS YOUR ANSWER**: at most 3 questions about database rules. Only you know whether a rule is
  intended. You don't need to run the `himaya answer` commands it suggests.
- **WORTH A LOOK**: uncertain leads. Tell us if any were useful, but they aren't marked.
- **LATER** and the rest: not part of the preview.

For each Fix now item and question, fill in one row of `FEEDBACK-SHEET.md`. Judge by your own
knowledge of your app. "Not sure" is a perfectly good answer.

**If Himaya finds a real key or password in your code:** it shows only a masked value. Treat it as
leaked: create a new key in that provider's dashboard and delete the old one. Removing the file
isn't enough, because it stays in your git history.

## 5. Send back your answers and clean up

Send the filled-in sheet (only the answers and the comments you choose; no code or file paths
needed). Then delete the `himaya-preview` folder. Nothing else was installed.

Questions or something went wrong (an error, a scan that hit its time limit)? Say so in the sheet's
last box. Problems are useful feedback too.
