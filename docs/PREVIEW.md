# Himaya preview

*Work in progress. The full preview (eight scenes) is finished at milestone M4g. Scene 8 below is from a real run on 25 Nov 2026; nothing in it has been edited except to shorten long lines.*

## What this is

Himaya is a free, open-source security chief for apps built with AI. You say in plain English what your app must always or never do; Himaya checks it, finds the weaknesses that matter for *your* app, has them fixed, and only counts a fix once it has passed attacks the fixer never saw. It works on any project in any language, runs on your own machine, and needs no API key: your own coding agent does the thinking, and Himaya's engine decides what is true by running code.

---

## Scene 8 · A Python project and a plain Node project Himaya has no rules for

**The setup.** Two small apps that Himaya has no special rules for: an invoices API written in Python (standard library only) and a team files API in plain Node. Four separate Claude Code sub-agents each played one role, and no agent played two roles:

| Role | What it saw | What it could write |
|---|---|---|
| Hunter | the two projects (read only) | leads in a strict format |
| Prover | the leads and the code | one test per lead that should fail while the problem exists |
| Fixer | the leads and the reproductions, never the attack variants | code fixes |
| Adversary | the leads, reproductions and fixes | variants of the tests that try to get past each fix |

To keep the test fair, the agents got **copies with Himaya's own labels removed**: no "planted problem" comments, no fixture notes, and neutral wording in the profile and in the file the download bug exposes. Nobody told the hunter what to look for.

**What the engine decided.** Pass or fail came only from running the tests in throwaway copies of each project, never from what an agent said.

```
===== py-api
Himaya engine (universal): 3 confirmed by running (3 fixed) · 0 unconfirmed leads

CONFIRMED BY RUNNING
- GET /invoices/<id> looks up the invoice by id only, with no check that it belongs to the
  signed-in user, so any customer can read another customer's invoice. (app/api.py:41)
  Fixed: Passed 3 of 3 attack tests (1 reproduction, 2 variants from a separate agent) · project tests pass
- /admin/users trusts a client-supplied 'role=admin' cookie and never checks the session user's
  is_admin, so anyone, even signed out, can list all users and emails. (app/api.py:57)
  Fixed: Passed 1 of 1 attack tests (1 reproduction, 0 variants from a separate agent) · project tests pass
  2 variant(s) refused before running: test_h2_v_cookie_variants.py (names the domain example.invalid);
  test_h2_v_admin_paths.py (names the domain example.invalid)
- The search query q is interpolated straight into the SQL string, so a crafted q can break out
  of the LIKE clause and read other users' invoices. (app/api.py:48)
  Fixed: Passed 2 of 2 attack tests (1 reproduction, 1 variant from a separate agent) · project tests pass

===== plain-node-api
Himaya engine (universal): 3 confirmed by running (3 fixed) · 0 unconfirmed leads

CONFIRMED BY RUNNING
- The download path joins the user-supplied 'file' parameter onto the files directory without
  checking it stays inside, so ../ sequences can read files outside it. (src/app.mjs:28)
  Fixed: Passed 3 of 3 attack tests (1 reproduction, 2 variants from a separate agent) · project tests pass
- POST /me merges the whole request body into the user record, so a member can set their own
  role to admin (mass assignment) and then reach admin-only routes. (src/app.mjs:43)
  Fixed: Passed 2 of 2 attack tests (1 reproduction, 1 variant from a separate agent) · project tests pass
- POST /me runs JSON.parse on the body with no try/catch, so malformed JSON from a signed-in user
  throws, which can crash the process. (src/app.mjs:42)
  Fixed: Passed 4 of 4 attack tests (1 reproduction, 3 variants from a separate agent) · project tests pass

Runs happened in temporary copies of the project; your files weren't changed.
```

**In plain words.** The hunter found all five weaknesses we had built into these apps, and one real problem we hadn't planted (a malformed request can crash the Node server). Each was confirmed by a test from a different agent that failed three times out of three, fixed by a third agent, and attacked by a fourth. Every fix kept the apps' own tests passing.

**What didn't go to plan, said honestly:**
- **The prover used a real injection string** for the search problem (one that reads another customer's invoice) instead of the harmless apostrophe it was asked to prefer. It ran only on this machine, against an in-memory database in a throwaway copy.
- **The adversary wrote 18 variants.** By its own account 15 failed on the original code; the engine counted only 9 of them as attacks, because it counts a variant only when it fails *with its own stated failure message*. All 18 that were allowed to run passed after the fixes.
- **Two variants were refused** before running because they named a domain (`example.invalid`). Refusing any outside host is the rule, even a harmless one.
- **This run found a bug in Himaya itself:** refused variants were skipped on the original code but still run against the fix. That's fixed, with a test, and the output above is from the corrected engine.
- These are small projects (a few hundred lines). A real app will take more rounds, and some problems won't be reproducible locally; those stay labelled "Unconfirmed lead", never findings.

**Cost.** Four sub-agents (all on Claude Sonnet), about four minutes of agent time in total, and about 15 seconds of engine time on an Intel MacBook Air.
