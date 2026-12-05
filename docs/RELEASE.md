# Releasing Himaya

How a Himaya release reaches npm, and the few steps only Sadiq can do. Steps checked against npm's
docs on 1 Dec 2026 (trusted publishers, last edited 6 Oct 2026; staged publishing, 10 Nov 2026;
two-factor authentication, 10 Sep 2026). npm changes its screens: if a label differs, follow npm's
page.

## v0.1.0: the order (Sadiq, 3 December 2026)

Each step waits for the one before it:

1. CI green 10 runs in a row on both Node versions.
2. The website's install command removed ("coming soon") and deployed.
3. Sadiq approves the updated white paper PDF.
4. Sadiq makes the npm account (step 2 below).
5. The repository goes public.
6. npm publish with provenance, within minutes (steps 4 to 8 below).
7. The website's install command restored.
8. Launch posts.

## v0.1.0: the minimum steps (Sadiq)

Everything else is ready: the package (`himaya` 0.1.0, 195 files, about 500 kB), the
workflow, and the checks. These are the only steps that need you. Each **bold** item is a click or
a choice; nothing happens without your yes in chat first.

**Order matters:** npm adds provenance only for packages built from a **public** repository, and
GitHub's free plan offers the approval step (required reviewers) only on public repositories. So the
repository goes public first, then the package is published a few minutes later.

1. **GitHub passkey** (if not done): profile picture → **Settings** → **Password and
   authentication** → **Passkeys** → **Add a passkey** → Touch ID.
2. **npm account with two-factor login:** npmjs.com → **Sign Up** (username, email, password; npm
   emails you a code) → profile picture → **Account** → **Enable 2FA** → **Security key** → Touch ID
   → save the recovery codes somewhere other than this Mac.
3. **Say yes in chat** to making the repository public. Claude Code then makes it public, turns on
   private vulnerability reporting, and sets branch protection (section 3 below).
4. **Release environment:** repository → **Settings** → **Environments** → **New environment** →
   `npm-release` → tick **Required reviewers** → add yourself → **Save protection rules**.
5. **One-day npm token, for the very first version only** (npm can't connect trusted publishing to
   a name that has never been published): npmjs.com → profile picture → **Access Tokens** →
   **Generate New Token** → **Granular Access Token** → name `himaya-first-publish` → **Expiration:
   1 day** → **Packages and scopes: Read and write**, **All packages** → if npm shows **Bypass two-factor
   authentication**, tick it (the workflow can't type a code) → **Generate token** → copy it. Then repository → **Settings** → **Environments** → `npm-release` → **Add environment
   secret** → name `NPM_TOKEN` → paste → **Add secret**. Claude Code never sees or handles it.
6. **Say yes in chat** to publishing. Claude Code opens the release pull request (removes
   `"private": true`), and after it merges pushes the tag `v0.1.0`.
7. **Approve the release:** repository → **Actions** → the Release run → **Review deployments** →
   tick `npm-release` → **Approve and deploy**.
8. **Straight after it publishes:** npmjs.com → **Packages** → `himaya` → **Settings** → **Trusted
   publishing** → **GitHub Actions** → `sadiqalisayedgit` / `himaya` / `release.yml` /
   `npm-release` → **Save**. Then **Publishing access** → **Require two-factor authentication and
   disallow tokens** → **Update Package Settings**. Then delete the token (**Access Tokens** → the
   token → **Delete**) and the `NPM_TOKEN` secret (environment → the secret → **Remove**). Claude
   Code then opens a pull request that removes the `NODE_AUTH_TOKEN` line from `release.yml`.

After step 8 no npm token exists anywhere, and every later release goes through trusted publishing.

**Done, 6 December 2026.** 0.1.0 was published by this workflow with provenance. Because `himaya`
was a new package, npm put it in the staged queue first (with a `0.0.0-stage` placeholder) and
Sadiq approved it on npmjs.com with two-factor. Trusted publishing is connected for `release.yml`
in `npm-release` with **Allow `npm publish`** only (no dist-tag changes); publishing access requires
two-factor and disallows bypass tokens; the one-day token and the `NPM_TOKEN` secret are deleted,
and the workflow no longer reads a token.

**`--tag latest`:** the workflow publishes as `latest`, which is right for stable versions such as
0.1.0. Before any pre-release, change the workflow to another tag (`next`), so a pre-release never
replaces the stable version `npx himaya` installs.

## How a release works

1. A pull request bumps the version in `package.json`, `package-lock.json` and `src/version.ts`, and
   adds a `CHANGELOG.md` entry. For the first release it also removes `"private": true` from
   `package.json` (it stops any accidental publish until then), only after Sadiq says yes. CI runs the release guards: no install scripts, package contents
   exactly as `package-files.allowlist`, every workflow pinned with minimum permissions, no invisible
   characters.
2. After it merges, a version tag (`v0.1.0`) is pushed on `main`.
3. `.github/workflows/release.yml` checks that the tag is on `main` and matches the version, runs
   every check again, then **waits** in the `npm-release` environment.
4. Sadiq approves the waiting job in GitHub (Actions → the run → **Review deployments** → tick
   `npm-release` → **Approve and deploy**).
5. The job publishes with npm trusted publishing: GitHub proves to npm which workflow is running, so
   no npm token is stored anywhere, and npm adds provenance automatically.

Provenance needs a public repository and a public package, so the repository goes public before
the first release.

## One-time setup (Sadiq)

### 1. Passkeys (do this first)

**GitHub:** profile picture (top right) → **Settings** → **Password and authentication** →
**Passkeys** → **Add a passkey** → follow your Mac's Touch ID prompt.

**npm** (once the account exists): sign in at npmjs.com → profile picture → **Account** → under
"Two-Factor Authentication", **Enable 2FA** → enter your password and click **Confirm password to
continue** → choose the security-key method → **Continue** → name it (for example "MacBook Touch
ID") → **Add security key** → follow the Touch ID prompt → save the recovery codes somewhere that
isn't this Mac → **Go back to settings**.

### 2. The release environment (GitHub)

Repository → **Settings** → **Environments** → **New environment** → name it `npm-release` →
**Configure environment** → tick **Required reviewers** → add yourself → **Save protection rules**.
Under **Deployment branches and tags**, choose **Selected branches and tags** and add the tag rule
`v*`. (On a private repository GitHub's free plan doesn't offer required reviewers, which is one
more reason the repository goes public before the first release.)

### 3. Branch protection on `main` (GitHub)

GitHub's free plan allows this only on public repositories, so it's switched on once the repository
is public. Repository → **Settings** → **Branches** → **Add branch ruleset** (or **Add classic
branch protection rule**) for `main`:
- **Require a pull request before merging**, with **Require review from Code Owners**;
- **Require status checks to pass**: `check (22)` and `check (24)` from CI;
- **Block force pushes**; don't allow deletions.

Claude Code can apply these through the GitHub API once the repository is public, with your yes.
After that, nothing reaches `main` except through a pull request with CI passing.

`.github/CODEOWNERS` lists the files that need a code owner's review: agent and instruction files,
`docs/`, `himaya.md`, `.github/`, `package.json`, the lockfile, the package allow-list, `scripts/`,
the tests, Himaya's data lists and the lint and type settings. **One limit:** GitHub never lets
someone approve their own pull request, and Claude Code works through your account, so its pull
requests can't get your code-owner approval. Code-owner review then guards against everyone else's
pull requests; for Claude Code's, you merge after reading the independent review (an admin merge).
Giving Claude Code its own GitHub account, so you approve its work as code owner, would close that
gap; it's your decision (it means a new account).

### 4. Connect the npm package to the release workflow

On npmjs.com: **Packages** → `himaya` → **Settings** → **Trusted publishing** → under "Select your
publisher" click **GitHub Actions** → fill in:
- **Organization or user:** `sadiqalisayedgit`
- **Repository:** `himaya`
- **Workflow filename:** `release.yml`
- **Environment name:** `npm-release`
- **Allowed actions:** also allow `npm publish` (the GitHub environment is where you approve each
  release)

Save. npm doesn't check these when you save; a mistake only shows when a release runs. A new
connection must be used for a successful publish within 2 days, or it expires and has to be made
again, so set it up just before the first release.

Then, after the first release works: package **Settings** → **Publishing access** → **Require
two-factor authentication and disallow tokens** → **Update Package Settings**. Trusted publishing
keeps working; any stolen token can't publish.

**The very first version.** npm's trusted-publishing page describes settings for a package that
already exists and doesn't say whether one can be connected before its first version. If npm lets
you open settings for `himaya` before it exists, follow step 4 as written. If it doesn't, the
first version still goes out through this workflow, with provenance: you make a one-day npm
access token and add it to the `npm-release` environment yourself (steps 5 and 8 above; Claude Code
never sees it), and delete it straight after, then connect trusted publishing for every later
release. Claude Code will ask before any of this; nothing is published without your
yes. Publishing from a laptop isn't an option, because that version would have no provenance.

## Checking a release

Anyone can run `npm audit signatures` in a project that installed Himaya, and the package page on
npmjs.com shows a provenance panel linking to this repository and `release.yml`.
