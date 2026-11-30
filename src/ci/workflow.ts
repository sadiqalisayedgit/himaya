/**
 * What `himaya init --ci` writes (ARCHITECTURE: Deployment gate): the workflow and the CODEOWNERS
 * lines for Himaya-protected files. The workflow runs on pull requests and reviews only (never
 * `pull_request_target`), uses no secrets, pins every action to a full commit, runs the pinned
 * Himaya from devDependencies, and gives write access only where one job needs it. Reviews are
 * fetched by `gh` inside the workflow; Himaya itself never uses the network.
 */
export const WORKFLOW_FILE = ".github/workflows/himaya.yml";
export const COMMENT_MARKER = "<!-- himaya-consequences -->";

const CHECKOUT = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1";
const SETUP_NODE = "actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0";
const UPLOAD_SARIF =
  "github/codeql-action/upload-sarif@915412ff23e8b7659517e607487dbeae018f2934 # v4.39.5";

const SETUP = `      - uses: ${CHECKOUT}
        with:
          ref: \${{ github.event.pull_request.head.sha }}
          fetch-depth: 0
          persist-credentials: false
      - uses: ${SETUP_NODE}
        with:
          node-version: "22"
      - run: npm ci --ignore-scripts`;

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
        run: npx --no-install himaya ci --only ${id} --base "$BASE_SHA" --head "$HEAD_SHA" --author "$AUTHOR" --reviews "$RUNNER_TEMP/reviews.json"`;

export const WORKFLOW = `# Himaya's checks on every pull request (written by \`himaya init --ci\`).
# Changing this file needs a human code owner's approval (himaya/protected-files).
name: Himaya

on:
  pull_request:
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
        run: npx --no-install himaya ci --only security --base "$BASE_SHA" --head "$HEAD_SHA" --sarif-file himaya.sarif
      - uses: ${UPLOAD_SARIF}
        if: always() && hashFiles('himaya.sarif') != ''
        with:
          sarif_file: himaya.sarif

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
        run: npx --no-install himaya ci --comment --base "$BASE_SHA" --head "$HEAD_SHA" > "$RUNNER_TEMP/comment.md"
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

/** The CODEOWNERS paths for Himaya-protected files (ARCHITECTURE: Deployment gate). */
export const PROTECTED_PATTERNS = [
  "/himaya.md",
  "/tests/himaya/",
  "/.himaya/",
  "/himaya/",
  "/.claude/settings.json",
  "/.github/workflows/himaya.yml",
  "/.github/CODEOWNERS",
] as const;

export const CODEOWNERS_HEADER =
  "# Himaya-protected files: changes need this owner's approval (written by himaya init --ci).";

export function codeownersLines(owner: string): string[] {
  return PROTECTED_PATTERNS.map((p) => `${p} @${owner}`);
}
