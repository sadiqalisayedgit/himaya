# Changelog

All notable changes to Himaya are recorded here.

## 0.1.0 (released on GitHub on 6 December 2026)

The first release. Before testing, a pass mark was set: on the last test set (40 apps it had never seen), at most 20% of Fix now items false and at most 1 false item in total. Set #3 met the 20% rate (2 of 10 false) but had 2 false items, missing the count by one. Sadiq chose to release anyway, with every number published. On 40 apps it had never seen, 8 of 10 Fix now items were real and 17 of 22 questions were useful; across 80 apps, 16 of 22 and 24 of 33. Missed problems were not measured, and a clean scan does not mean your app is safe (`docs/PRECISION.md`).

- **`himaya feedback`** prints a blank feedback sheet for a scan (counts and check names only), for the new GitHub issue forms. Nothing is sent automatically.
- **Scan order:** repository facts (keys, versions, configs) run first and are never cut by the time limit; then database checks; then the rest.
- **Fixed:** the AGENT-05 fix deleted the character after each hidden character, stripped hidden characters from strings the app relies on, and could remove a whole line of code with a planted comment. It now removes only reported hidden characters, only on plain prose lines of markdown and text instruction files (not frontmatter, code blocks or lines with backticks), only between letters, digits, emoji or spaces (never next to punctuation), and never visible text. Hidden characters anywhere else (where removing one can switch something on), planted text and redirected AI endpoints are steps for you, with each place named. Its proof, worked out from the original file alone, now checks that every line you aren't asked to touch is still there exactly, and that a settings file still parses.
- **Fixed:** an exact pre-release pin (for example `"himaya": "0.2.0-beta.1"`) now counts as pinned, so Himaya's own Guard hook and skill aren't flagged.
- **Fixed:** on a busy machine, the in-memory database could take longer to start than a migration's time limit, or run out of time on a question about who may change a column, and a database finding could quietly go missing. Start-up no longer counts against any limit (a statement's or the migrations' 25 s), a whole migration file that runs out of time still leaves time to apply it statement by statement, a database thread that stops fails at once instead of waiting out its limit, migrations cut short by their time limit now block the CI gate, a timed-out catalog or privilege question is asked once more, and if it still fails the report says what couldn't be checked and the CI gate blocks. A database that couldn't be rebuilt after a slow statement runs nothing more.
- **Fixed:** on Node 24, a scan could be killed outright by a known V8 bug when Himaya stopped a slow database statement. Himaya now turns off the V8 feature involved before starting its database.
- **Fewer false alarms:** a lone zero-width space escaping a markdown code fence or a comment end is now Worth a look, not Fix now.

Everything below shipped in this first version:

- **Universal mode** for any project in any language: map, threat model, hunt, reproduce by running, fix, attack the fix, report. Problems count only when a reproduction fails for the stated reason; everything else is an unconfirmed lead.
- **Deep mode** for Next.js or React (Vite) with Supabase, plus Razorpay and Stripe: checks for secrets, database rules, admin access, payments, AI features, coding-agent configs, dependencies and hardening, each with a fixture that it catches, a safe look-alike it leaves alone and a fixed version.
- **Promises** in plain English, checked on every scan as a grid of people × actions in an in-memory database.
- **Fixes as pull requests** with engine-owned attack tests, held-out variants and a sibling re-scan (`himaya fix`, `himaya verify`).
- **Guard** (blocks the worst edits while your coding agent writes them), **tripwires**, **pattern alerts**, **stopgap shields**, the **exposure time machine**, the **consequence diff** and **hunt mode**.
- **Threat tracks** for current AI attacks, with what's covered and what isn't.
- **CI gate** (`himaya init --ci`) that runs Himaya from the base commit and needs a person's approval for changes to protected files or wider access.
- **Release protection:** published only from GitHub Actions with provenance (trusted publishing from the second version on), no install scripts, package contents checked against an allow-list.
