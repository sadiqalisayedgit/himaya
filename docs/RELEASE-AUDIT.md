# Pre-release audit: v0.1.0 (3 December 2026, rerun on 5 December 2026 before the GitHub release)

Before the repository goes public and the package is published, the whole repository was checked:
every version of every file in the **full git history** (all branches), every commit message, the
working tree, and the exact package npm would publish. Results are counts only; nothing private is
named here.

| What was checked | How | Result |
|---|---|---|
| **Secrets in the full history** | Himaya's own secret formats (the same as SEC-02) over all 1,564 file versions in 120 commits; values printed masked only | **None outside the test fixtures.** 6 distinct values matched, all deliberately fake and inert, in `fixtures/` and `tests/` (they end in `0000` or `FIXTURE`, or are a 4-character key stub) |
| **Names of the apps used for testing** | The owner and repository names of all 113 public apps scanned during the precision phase (kept outside this repository), searched in every file version and every commit message and author field | **None.** One match was an ordinary English word in the Apache licence text |
| **Content from the private results folder** | Every line of 40 or more characters in the private folder, compared with every tracked file | **None.** Only two generic lines of code (an import and a file read) also appear in the private audit tools |
| **Sadiq's older project (`~/himaya`)** | Not opened (project rule). Searched for its path and for Python sources | **None.** The only Python files ever committed are the `py-api` test fixture; the path appears only in `CLAUDE.md`'s rule never to touch it |
| **Personal details in commits** | Author and committer of all 120 commits up to this audit | Every commit uses the GitHub no-reply address |
| **Himaya on itself** | `himaya scan .` on the working tree (955 files) | **0 Fix now, 0 questions, 0 Worth a look, 0 Later.** 2 findings ignored, both in the deliberately vulnerable fixture, with Sadiq's recorded reason; 14 checks fine |
| **The package npm would publish** | `npm pack --dry-run`, then the secret formats and a search for private paths over every file | **195 files, about 500 kB**, exactly the reviewed allow-list (`package-files.allowlist`); no secret formats; no private paths |

**Rerun, 5 December 2026.** The same checks over the full history again, now 120 commits (13 since
the 3 December run). Results are unchanged: no secret formats outside the test fixtures and tests,
none of the 113 test apps' names (the only match is still the ordinary English word in the licence
text, also found in an earlier version of this file), no lines from the private results folder beyond the
ones already listed, every commit under the no-reply address, `.scratch/` and the website's
Cloudflare files not tracked, and Himaya's scan of itself still 0 Fix now, 0 questions, 0 Worth a
look, 0 Later.

## Not covered

- Values that match no known secret format (a password in plain prose, for example) can't be found
  by format matching. The fixture secrets are planted on purpose and listed in each fixture's
  `HIMAYA-FIXTURES.txt`.
- Two untracked items were in the folder during the audit (a `website/` folder and a website
  specification file). They are not in the history or the package. They were checked anyway: no
  secret formats and none of the test apps' names. A third untracked file appeared after the
  audit, a Cloudflare deploy config for the website (`wrangler.jsonc`); it holds no secret or
  name, and is not in the history or the package.
