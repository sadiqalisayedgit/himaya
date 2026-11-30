/** Wording for `himaya init` and `himaya profile --template`. */

export const PROFILE_TEMPLATE = `# About this app

Describe your app in a few sentences: what it does, who logs in, whether it takes payments,
whether it uses AI features, what data it stores, and which tool you built it with.

\`\`\`yaml
handles: []            # any of: payments, personal-data, logins, ai
# payments: stripe     # razorpay or stripe, if the app takes payments
# builder: lovable     # lovable, bolt, replit, v0, base44, cursor, claude-code or other
repo: private          # or public
roles: []              # who logs in, for example [member, admin]
sensitive_tables: []   # tables that hold private data
public_tables: []      # tables anyone may read on purpose
protected_columns: []  # columns people must never change themselves, for example profiles.role
promises: []           # what must always be true: see \`himaya promise template\`
ignore: []             # findings you accept, each with a reason
\`\`\`
`;

export const QUESTIONS = {
  what: "1/5 What does your app do, and what data does it keep? (a sentence or two) ",
  who: "2/5 Who logs in? (for example: members and admins; leave empty if nobody does) ",
  pay: "3/5 Does it take payments? (no, razorpay, stripe or other) ",
  ai: "4/5 Does it use AI features, like a chatbot or AI-written answers? (y/N) ",
  builder:
    "5/5 Which tool did you build it with? (lovable, bolt, replit, v0, base44, cursor, claude-code, other; leave empty if none) ",
  looksRight: "Is this right? (Y/n) ",
  promise: "Save this promise? (y/N) ",
  rules: "Write these rules and point CLAUDE.md and AGENTS.md at them? (y/N) ",
  guard:
    "Himaya Guard checks each edit your coding agent makes and blocks a few dangerous ones (switching off row security, putting secret keys in the browser, changing Himaya's own tests, installing known-bad packages). It's a seatbelt, not a guarantee: scan and verify are still the real checks.\nAdd it to .claude/settings.json? (y/N) ",
} as const;

export const INIT_TEXT = {
  needsYes: (what: string) =>
    `Himaya adds ${what} only after a yes. Run this in a terminal, or add --yes once the owner agrees. Nothing was changed.`,
  noPackageJson:
    "There's no package.json here, so Himaya can't be pinned as a devDependency. Guard and the CI checks run the pinned copy, so they won't work until himaya is in devDependencies at an exact version.",
  claudeLinked:
    "CLAUDE.md is a link (often to AGENTS.md, which now holds the rules), so Himaya didn't write through it. If you want it, add this line to the file it points to: @.himaya/security-rules.md",
  badPackageJson: "package.json can't be read, so Himaya left it alone.",
  pinned: (version: string, before: string | null) =>
    before
      ? `Pinned himaya in devDependencies from ${before} to exactly ${version}, so every hook and check runs the copy you reviewed.`
      : `Added himaya ${version} to devDependencies (an exact version). Run npm install to fetch it.`,
  pinSame: (version: string) => `himaya ${version} is already pinned in devDependencies.`,
  skillWritten: "Installed the Himaya skill in .claude/skills/himaya/SKILL.md.",
  skillUpdated: "Updated the Himaya skill in .claude/skills/himaya/SKILL.md to this version.",
  skillSame: "The Himaya skill is already installed.",
  skillOther:
    ".claude/skills/himaya/SKILL.md exists and isn't Himaya's skill, so Himaya left it alone.",
  agentsCreated: "Created AGENTS.md with a Himaya section for Cursor, Codex and other agents.",
  agentsAppended: "Added a Himaya section to the end of AGENTS.md (nothing above it changed).",
  agentsSame: "AGENTS.md already has the Himaya section.",
  profileKept: "Kept your himaya.md.",
  profileWritten: "Wrote himaya.md from your answers.",
  profileNotWritten:
    "himaya.md not written. Run init again to answer the questions, or write it with `npx himaya profile --template`.",
  profileLater:
    "No himaya.md yet. Your coding agent writes it with you (the Himaya skill does this first), or run `npx himaya init` in a terminal to answer five questions.",
  suggestHeader:
    "Promises Himaya can check for you (say yes only to the ones that are true for your app):",
  youSaid: (s: string) => `  You'd be promising: "${s}"`,
  willCheck: (s: string) => `  Himaya will check: ${s}`,
  promisesSaved: (n: number) => `Saved ${n} promise${n === 1 ? "" : "s"} in himaya.md.`,
  rulesShow:
    "Short security rules your coding agent follows while it builds (research found stating them roughly halves the problems):",
  rulesWritten:
    "Wrote .himaya/security-rules.md, imported it from CLAUDE.md and copied the rules into AGENTS.md.",
  rulesSame: "The security rules are already in place.",
  rulesOther:
    ".himaya/security-rules.md exists and differs from Himaya's rules, so Himaya left it alone.",
  rulesSkipped: "Security rules not added.",
  claudeCreated: "Created CLAUDE.md with one line importing the security rules.",
  claudeAppended: "Added one line to the end of CLAUDE.md importing the security rules.",
  guardWritten: (matcher: string, cmd: string, stop: string) =>
    `Added Himaya Guard to .claude/settings.json (PreToolUse, ${matcher}: ${cmd}; Stop: ${stop}).`,
  guardSame: "Himaya Guard is already on.",
  guardSkipped: "Guard not added.",
  settingsLink: ".claude/settings.json is a link; Himaya won't write through it.",
  settingsBroken: ".claude/settings.json can't be read, so Himaya left it alone.",
  settingsComments: (matcher: string, cmd: string) =>
    `.claude/settings.json has comments, which rewriting would lose. Add this to its "hooks" by hand instead:\n"PreToolUse": [{ "matcher": "${matcher}", "hooks": [{ "type": "command", "command": "${cmd}" }] }]`,
  pinFirst:
    'Pin himaya to an exact version in devDependencies (for example "himaya": "0.1.0", no ^ or ~), so the hook always runs the copy you reviewed.',
  linked: (path: string) =>
    `${path} goes through a link, so Himaya won't write it. Nothing was changed.`,
  reportsIgnored: "Added .himaya/reports/ to .gitignore (exposure reports describe weaknesses).",
  tripwires:
    "When you're ready: `npx himaya tripwire add` sets decoys that tell you when attack tools probe your app. They only watch, and they're added only after your yes.",
  nothing: "Everything Himaya sets up was already in place; nothing changed.",
} as const;

export const SUGGESTION = {
  ownRows: (table: string) =>
    `People can only see and change their own ${table.replace(/_/g, " ")}.`,
  noSecrets: "No secret key ever reaches the browser.",
} as const;

export const EXPLAIN_TEXT = {
  usage: "Usage: himaya explain <finding-id | check-id> [folder]",
  templateUsage: "Usage: himaya profile --template",
  notFound: (id: string, title: string | null) =>
    title
      ? `${id} (${title}) found nothing in this project.`
      : `There's no finding or check called ${id}. Finding IDs look like DATA-01:3fa2c1; \`himaya scan\` lists them.`,
  where: (file: string, line: number) => `Where: ${file}:${line}`,
  severity: (s: string, why?: string) => `How serious: ${s}${why ? ` (${why})` : ""}`,
  evidence: (text: string) => `What Himaya saw: ${text}`,
  breaks: (ids: string[]) => `Breaks your promise${ids.length === 1 ? "" : "s"}: ${ids.join(", ")}`,
  human: (text: string) => `You need to do this yourself: ${text}`,
  fix: (id: string) =>
    `To fix it: \`npx himaya fix ${id} --plan\` (your coding agent's Himaya skill does this for you), then \`npx himaya verify ${id}\`.`,
  noFix: "Himaya can't write this fix for you; the explanation above says what to change.",
  others: (n: number) =>
    `${n} more finding${n === 1 ? "" : "s"} of this check: run \`himaya scan\` to see them.`,
} as const;
