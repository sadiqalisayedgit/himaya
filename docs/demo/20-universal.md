This scenario was run live on 1 December 2026 with AI sub-agents, one role each, following `docs/UNIVERSAL.md`. The raw records are in [`docs/demo/20-universal/`](demo/20-universal/), unedited: the four role briefs, every lead, reproduction, fix and variant the agents wrote, and every engine run. The fixtures' own notes marking their planted problems were removed from the temporary copies before any agent read them.

**Map and threat model.** `npx himaya map` found, on the Node app, 6 entry points on Node's http module and the test command `node --test`; on the Python app, 6 entry points on `http.server`, a SQLite store and `python3 -m unittest discover`. The owner confirmed the commands:

```console
$ npx himaya map --save --test "node --test" --run "node src/server.mjs"
Saved to himaya.md:
test: "node --test"
run: "node src/server.mjs"
$ npx himaya map --save --test "python3 -m unittest discover" --run "python3 server.py"
Saved to himaya.md:
test: "python3 -m unittest discover"
run: "python3 server.py"
```

**The roles, kept apart.** For each app, separate sub-agents (Claude Sonnet), each seeing only what its role allows:
- a **hunter** read the code and wrote leads (4 on the Node app, 3 on the Python app);
- a **prover** wrote one failing test per lead, in the project's own framework;
- a **fixer** wrote the fixes from the leads and reproductions, never seeing the variants;
- an **adversary** wrote up to 3 variants per lead (12 and 9);
- `himaya run --replay` decided: it ran each reproduction three times on the unchanged code, then every reproduction, variant and project test on each fix, in temporary copies.

### Round 1: the engine refused, and two of the refusals were Himaya's own bugs

On the Node app every fix was refused with "the fix names the domain `name.includes`". That was a bug in Himaya's outside-host check: an empty string `""` made it pair the wrong quotes, so ordinary code read as a domain name. On the Python app, the admin-cookie lead stayed unconfirmed with "failed for a different reason". I first put that down to the prover's marker, which the assertion message extends with `%s` values, and asked the prover to rewrite it; the raw record shows that was wrong: its marker was a fixed prefix that did appear in the output ([first reproduction](demo/20-universal/py-api/reproductions-L3-attempt1.json.txt), [round 1 output](demo/20-universal/plain-node-api/engine-output-round1.txt), [Python](demo/20-universal/py-api/engine-output-round1.txt)). Both refusals were Himaya's.

### Round 2: back to the agents, with only the engine's words

With the host check fixed, three Node fixes passed; the fourth (a malformed request crashing the server) was caught by an adversary's variant the fixer never saw ([round 2](demo/20-universal/plain-node-api/engine-output-round2.txt)). The fixer got only the engine's message ("An attack variant still gets through: l4-odd-requests.test.mjs") and wrote attempt 2. The prover's rewrite (prompted by my wrong diagnosis above) still read as "a different reason" ([round 2](demo/20-universal/py-api/engine-output-round2.txt)), which exposed the real cause, Himaya's second bug: unittest prints a tuple comparison's message below the diff, not on the `AssertionError:` line the engine looked at. The engine now reads the assertion's whole message inside unittest's failure report (never what a test printed, never echoed source or a chained traceback), with regression tests.

### The final run

```console
$ npx himaya run --replay <run folder>      # plain-node-api
Himaya engine (universal): 0 deep-checked · 4 confirmed by running (4 fixed) · 0 unconfirmed leads

CONFIRMED BY RUNNING
- POST /me copies every field from the request body onto the signed-in user, so a member can set their own role to admin and gain admin powers. (src/app.mjs:43)
  Fixed: Passed 3 of 3 attack tests (1 reproduction, 2 variants from a separate agent) · project tests pass
- The download path joins the user-supplied file name onto the files folder without checking, so ../ in the name can read files outside the files folder. (src/app.mjs:28)
  Fixed: Passed 4 of 4 attack tests (1 reproduction, 3 variants from a separate agent) · project tests pass
- Because the body can overwrite any field including id, a member can change their id or name to impersonate another user in the data the app returns. (src/app.mjs:43)
  Fixed: Passed 4 of 4 attack tests (1 reproduction, 3 variants from a separate agent) · project tests pass
- JSON.parse on an invalid body throws inside the handler with no try/catch, and the server callback does not catch it, so one malformed request could crash the whole server. (src/app.mjs:42)
  Fixed: Passed 3 of 3 attack tests (1 reproduction, 2 variants from a separate agent) · project tests pass
  Fix attempt 1 rejected: An attack variant still gets through: l4-odd-requests.test.mjs.

Project tests: node --test · passing before any fix
Cost: 4 agents, 1.6 minutes
Runs happened in temporary copies of the project; your files weren't changed.

Himaya engine (universal): 0 deep-checked · 4 confirmed by running (4 fixed) · 0 unconfirmed leads
```

```console
$ npx himaya run --replay <run folder>      # py-api
Himaya engine (universal): 0 deep-checked · 3 confirmed by running (3 fixed) · 0 unconfirmed leads

CONFIRMED BY RUNNING
- GET /invoices/<id> looks up the invoice by id only and never checks it belongs to the signed-in user, so any customer can read another customer's invoice. (app/api.py:41)
  Fixed: Passed 3 of 3 attack tests (1 reproduction, 2 variants from a separate agent) · project tests pass
- The search text is pasted straight into the SQL string, so a crafted q value can change the query and return other customers' invoices. (app/api.py:48)
  Fixed: Passed 2 of 2 attack tests (1 reproduction, 1 variant from a separate agent) · project tests pass
  1 variant(s) refused before running: test_l2_union.py (names the domain example.invalid)
- The admin user list trusts a client-set 'role' cookie instead of the signed-in session, so any visitor can claim to be admin and list all users. (app/api.py:57)
  Fixed: Passed 3 of 3 attack tests (1 reproduction, 2 variants from a separate agent) · project tests pass

Project tests: python3 -m unittest discover · passing before any fix
Cost: 4 agents, 0.3 minutes
Runs happened in temporary copies of the project; your files weren't changed.

Himaya engine (universal): 0 deep-checked · 3 confirmed by running (3 fixed) · 0 unconfirmed leads
```

Seven leads in two languages, each confirmed by running before anything was fixed; seven fixes, each passing its reproduction, variants from a separate agent and the project's own tests. Not every variant counted: the adversaries wrote 21, and the engine counts only those that fail on the unchanged code for their stated reason (a variant that can't show the flaw proves nothing about a fix), so the counts above are smaller. One Python variant was refused before it ran because it named `example.invalid`: only as data in an assertion, but the rule refuses any host other than localhost in agent-written code, so it lost that variant rather than take the chance.

**Cost of the run, recorded honestly:** 10 sub-agents (per app: hunter, prover, fixer, adversary, plus one second-round prover or fixer), about 698,000 tokens in all. The engine's runs took between 8 seconds and about a minute each on this laptop. Several agents took up to 16 minutes of wall-clock time because the laptop ran short of memory while the test suite ran beside them; the "Cost" line above counts the engine's own minutes and the distinct agent names in the records.
