# Himaya: quick start

**v0.1.0.** Himaya reads your app's code on your own machine and prints a short report. It
doesn't change your files, run your app or send anything anywhere ([PRIVACY.md](../../PRIVACY.md)).

**You need:** Node.js 22 or newer (`node --version`) and your app's code in a folder. Tested on
macOS and Linux; Windows hasn't been tested yet.

## 1. Scan your app

```bash
npx himaya@0.1.0 scan ~/path/to/your-app
```

Or install from the [GitHub release](https://github.com/sadiqalisayedgit/himaya/releases/tag/v0.1.0)
instead of npm: download the package and its checksum, check them (the last line must end in `OK`),
install, then use `himaya` in place of `npx himaya@0.1.0`.

```bash
curl -fLO https://github.com/sadiqalisayedgit/himaya/releases/download/v0.1.0/himaya-0.1.0.tgz
curl -fLO https://github.com/sadiqalisayedgit/himaya/releases/download/v0.1.0/himaya-0.1.0.tgz.sha256
shasum -a 256 -c himaya-0.1.0.tgz.sha256
npm install -g --ignore-scripts ./himaya-0.1.0.tgz
```

It usually takes under a minute. **If your app uses Supabase** and has no `supabase/migrations`
folder, Himaya can't check your database rules and says so: export them first with
`supabase db pull` in your app's folder, then scan again.

## 2. Read the report

- **FIX NOW**: at most 3 things Himaya found as facts in your code or settings.
- **NEEDS YOUR ANSWER**: at most 3 questions about database rules. Only you know whether a rule is
  intended.
- **WORTH A LOOK**: uncertain leads; in testing, a little under half turned out to be real.
- **LATER** and the rest: lower priority.

**If Himaya finds a real key or password:** it shows only a masked value. Treat it as leaked: create
a new key in that provider's dashboard and delete the old one. Removing the file isn't enough,
because it stays in your git history.

**A clean scan does not mean your app is safe.** Himaya checks for common mistakes; it doesn't
guarantee anything or replace a professional audit.

## 3. Tell us if it was right (optional)

```bash
npx himaya@0.1.0 feedback ~/path/to/your-app
```

This prints a blank sheet with counts and check names only, no code or file names. Nothing is sent.
If you'd like to help, open an issue form on GitHub and copy in only what you choose. GitHub issues
are public and show your username, so **fix anything real before you post**:

- your whole scan (best: paste the filled-in sheet, so every item counts);
- a Fix now item: real, false or not sure;
- a question: useful or pointless;
- a problem Himaya missed (described in general words only).

Issues are public: never paste code, file names, table names or keys. A problem in Himaya itself
goes through [SECURITY.md](../../SECURITY.md), privately.
