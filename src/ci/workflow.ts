/**
 * What `himaya init --ci` writes (ARCHITECTURE: Deployment gate): the workflow and the CODEOWNERS
 * lines for Himaya-protected files. The workflow runs on pull requests and reviews only (never
 * `pull_request_target`), uses no secrets, pins every action to a full commit, and gives write
 * access only where one job needs it. Himaya is installed from the pull request's BASE commit and
 * the pull request's own code is checked out beside it only as data to scan: a pull request can't
 * change the copy of Himaya that judges it. Reviews are fetched by `gh` inside the workflow;
 * Himaya itself never uses the network.
 */
export const WORKFLOW_FILE = ".github/workflows/himaya.yml";
export const COMMENT_MARKER = "<!-- himaya-consequences -->";

const CHECKOUT = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1";
const SETUP_NODE = "actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0";
const UPLOAD_SARIF =
  "github/codeql-action/upload-sarif@915412ff23e8b7659517e607487dbeae018f2934 # v4.39.5";

const SETUP = `      - uses: ${CHECKOUT}
        with:
          ref: \${{ github.event.pull_request.base.sha }}
          path: himaya-base
          persist-credentials: false
      - uses: ${CHECKOUT}
        with:
          ref: \${{ github.event.pull_request.head.sha }}
          path: pr
          fetch-depth: 0
          persist-credentials: false
      - uses: ${SETUP_NODE}
        with:
          node-version: "22"
      - name: Install Himaya from the base branch
        working-directory: himaya-base
        run: npm ci --ignore-scripts`;

/** Runs the base branch's Himaya on the pull request's files (in pr/). */
const himaya = (args: string) => `|
          himaya="$GITHUB_WORKSPACE/himaya-base/node_modules/.bin/himaya"
          if [ ! -x "$himaya" ]; then
            echo "Himaya is not on the base branch yet: these checks start working once the pull request that adds it is merged."
            exit 1
          fi
          "$himaya" ci pr ${args}`;

const REVIEWS = `      - name: Read the pull request's reviews
        env:
          GH_TOKEN: \${{ github.token }}
          REPO: \${{ github.repository }}
          PR: \${{ github.event.pull_request.number }}
        run: gh api --paginate --slurp "repos/$REPO/pulls/$PR/reviews" > "$RUNNER_TEMP/reviews.json"`;

const SHAS = `          BASE_SHA: \${{ github.event.pull_request.base.sha }}
          HEAD_SHA: \${{ github.event.pull_request.head.sha }}
          AUTHOR: \${{ github.event.pull_request.user.login }}`;

const approvalJob = (id: string) => `  ${id}:
    name: himaya/${id}
    runs-on: ubuntu-latest
    timeout-minutes: 15
    permissions:
      contents: read
      pull-requests: read
    steps:
${SETUP}
${REVIEWS}
      - name: Himaya ${id}
        env:
${SHAS}
        run: ${himaya(`--only ${id} --base "$BASE_SHA" --head "$HEAD_SHA" --author "$AUTHOR" --reviews "$RUNNER_TEMP/reviews.json"`)}`;

export const WORKFLOW = `# Himaya's checks on every pull request (written by \`himaya init --ci\`).
# Changing this file needs a human code owner's approval (himaya/protected-files).
name: Himaya

on:
  pull_request:
    # "edited" re-runs the checks when the pull request is pointed at another base branch.
    types: [opened, synchronize, reopened, edited]
  pull_request_review:
    types: [submitted, dismissed]

permissions:
  contents: read

jobs:
  security:
    name: himaya/security
    runs-on: ubuntu-latest
    timeout-minutes: 15
    permissions:
      contents: read
      security-events: write
    steps:
${SETUP}
      - name: Himaya security
        env:
${SHAS}
        run: ${himaya('--only security --base "$BASE_SHA" --head "$HEAD_SHA" --sarif-file "$GITHUB_WORKSPACE/himaya.sarif"')}
      - uses: ${UPLOAD_SARIF}
        # Fork pull requests can't upload; that never decides the check.
        if: always() && hashFiles('himaya.sarif') != ''
        continue-on-error: true
        with:
          sarif_file: himaya.sarif
          checkout_path: pr

${approvalJob("protected-files")}

${approvalJob("access-changes")}

  consequences:
    name: himaya/consequences
    if: github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    timeout-minutes: 15
    permissions:
      contents: read
      pull-requests: write
    steps:
${SETUP}
      - name: Write what this change does
        env:
${SHAS}
        run: ${himaya('--comment --base "$BASE_SHA" --head "$HEAD_SHA" > "$RUNNER_TEMP/comment.md"')}
      - name: Post it, or update the earlier comment
        env:
          GH_TOKEN: \${{ github.token }}
          REPO: \${{ github.repository }}
          PR: \${{ github.event.pull_request.number }}
        run: |
          id=$(gh api --paginate "repos/$REPO/issues/$PR/comments" --jq '.[] | select(.user.login == "github-actions[bot]" and (.body | startswith("${COMMENT_MARKER}"))) | .id' | head -n 1)
          if [ -n "$id" ]; then
            gh api --method PATCH "repos/$REPO/issues/comments/$id" -F "body=@$RUNNER_TEMP/comment.md" > /dev/null
          else
            gh api --method POST "repos/$REPO/issues/$PR/comments" -F "body=@$RUNNER_TEMP/comment.md" > /dev/null
          fi
`;

/**
 * The CODEOWNERS paths for Himaya-protected files (ARCHITECTURE: Deployment gate), plus every
 * workflow (a new one could report a check under Himaya's name) and `.npmrc` (it decides where
 * packages, Himaya included, come from). The CODEOWNERS file itself is added by `codeownersLines`
 * at the path the project actually uses.
 */
export const PROTECTED_PATTERNS = [
  "/himaya.md",
  "/tests/himaya/",
  "/.himaya/",
  "/himaya/",
  "/src/himaya/",
  "/.claude/settings.json",
  "/.claude/settings.local.json",
  "/.github/workflows/",
  "/.npmrc",
] as const;

export const CODEOWNERS_HEADER =
  "# Himaya-protected files: changes need this owner's approval (written by himaya init --ci).";

export function codeownersLines(owner: string, codeownersPath: string): string[] {
  return [...PROTECTED_PATTERNS, `/${codeownersPath}`].map((p) => `${p} @${owner}`);
}
