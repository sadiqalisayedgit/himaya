# Changelog

All notable changes to Himaya are recorded here.

## 0.1.0 (unreleased)

The first release.

- **Universal mode** for any project in any language: map, threat model, hunt, reproduce by running, fix, attack the fix, report. Problems count only when a reproduction fails for the stated reason; everything else is an unconfirmed lead.
- **Deep mode** for Next.js or React (Vite) with Supabase, plus Razorpay and Stripe: checks for secrets, database rules, admin access, payments, AI features, coding-agent configs, dependencies and hardening, each with a fixture that it catches, a safe look-alike it leaves alone and a fixed version.
- **Promises** in plain English, checked on every scan as a grid of people × actions in an in-memory database.
- **Fixes as pull requests** with engine-owned attack tests, held-out variants and a sibling re-scan (`himaya fix`, `himaya verify`).
- **Guard** (blocks the worst edits while your coding agent writes them), **tripwires**, **pattern alerts**, **stopgap shields**, the **exposure time machine**, the **consequence diff** and **hunt mode**.
- **Threat tracks** for current AI attacks, with what's covered and what isn't.
- **CI gate** (`himaya init --ci`) that runs Himaya from the base commit and needs a person's approval for changes to protected files or wider access.
- **Release protection:** published only from GitHub Actions with trusted publishing and provenance, no install scripts, package contents checked against an allow-list.
