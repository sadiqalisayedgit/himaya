/** Plain-English sentences for pattern alerts (docs/ARCHITECTURE.md: Pattern alerts). */
import type { Thresholds } from "../watch/templates/app.js";

const KIND: Record<string, string> = {
  recordRead: "record read by ID",
  aiCall: "AI call",
  loginFailed: "failed login",
  denied: "permission refused",
};

export const WATCH_TEXT = {
  already: "Pattern alerts are already added (himaya watch status).",
  none: "Pattern alerts aren't added to this app (himaya watch add).",
  notSupported:
    "Pattern alerts are written for Next.js apps and Vite apps with Supabase Edge Functions; this is neither.",
  noSupabase:
    "Pattern alerts keep their events in the app's own Supabase database, and this app has no supabase/migrations folder.",
  exists: (file: string) => `${file} already exists; Himaya won't replace it.`,
  noRequest: "the handler doesn't take the request, so Himaya can't tell who is calling",
  cantPlace:
    "Himaya couldn't place the line without changing what the code does; add it by hand if you want this point watched",
  didntLoad: "Himaya's watch helper didn't load.",
  caseUnchanged: (file: string) => `${file} is exactly what Himaya wrote`,
  caseTemplate: "the helper matches Himaya's template and the recorded settings",
  caseMigration: "the migration matches Himaya's template",
  caseCalls: (file: string) =>
    `${file} still has Himaya's watch lines and reads as code, with them and without them`,
  caseLearningQuiet: "during the learning week (from the first watched request) nothing is sent",
  caseSummary: "after the learning week, one summary lists what would have fired",
  caseSummaryOnce: "the summary is sent once, even from a freshly started copy of the app",
  caseOncePerHour:
    "the same account going on, even through a fresh copy of the app, gets no second alert that hour",
  caseAiMedian:
    "an account that always calls the AI this much (its own daily median) gets no alert",
  caseWindow: "reads older than the window don't count",
  caseForged:
    "a made-up Authorization header doesn't hide reads from the account the app signed in",
  caseHarvest: (at: number, below: number) =>
    `${at} distinct order reads by one account send exactly one record-harvesting alert; ${below} send none`,
  caseFooter:
    "every alert says it was sent by the app to the owner's webhook and Himaya never sees it",
  caseAi: (n: number) =>
    `${n} AI calls in an hour by one account send exactly one alert; one fewer sends none`,
  caseLoginNetwork: (n: number) =>
    `failed logins on ${n} accounts from one network send exactly one alert; one fewer sends none`,
  caseLoginAccount: (n: number) =>
    `${n} failed logins on one account send exactly one alert; one fewer sends none`,
  caseProbe: (n: number) =>
    `${n} permission-denied responses to one network send exactly one alert; one fewer sends none`,
  caseRead: (role: string) =>
    `a ${role === "anon" ? "visitor" : "signed-in user"} can't read the events table`,
  caseWrite: (role: string) =>
    `a ${role === "anon" ? "visitor" : "signed-in user"} can't write to the events table`,
  caseFunction: (role: string) =>
    `a ${role === "anon" ? "visitor" : "signed-in user"} can't call the recording function`,
  caseRetention: "events older than the retention period are deleted",
  caseStored: "stored events hold no request body, full IP address or plain account ID",
  statusLearning: (days: number) =>
    days > 0
      ? `For the first ${days} days after the first watched request reaches your database, nothing is sent; then you get one summary of what would have fired, and alerts go to HIMAYA_ALERT_WEBHOOK (alerts only; nobody is blocked).`
      : "No learning week: alerts go to HIMAYA_ALERT_WEBHOOK from the first watched request (alerts only; nobody is blocked).",
  statusPoints: (watched: number, skipped: number) =>
    `${watched} point${watched === 1 ? "" : "s"} watched${skipped ? `, ${skipped} couldn't be (himaya watch list)` : ""}.`,
  statusThresholds: (t: Thresholds) =>
    `Thresholds: more than ${t.harvest.distinct} distinct records per account in ${t.harvest.minutes} min; AI calls at least ${t.ai.perHour} an hour and over ${t.ai.factor}× the account's daily median; ${t.login.accounts}+ accounts failing from one network in ${t.login.minutes} min or ${t.login.failures}+ failures on one account in ${t.login.accountMinutes} min; more than ${t.probe.denials} refusals per network in ${t.probe.minutes} min.`,
  statusRetention: (days: number) => `Events are kept ${days} days.`,
  statusSize:
    "Himaya can't see your database from here. To see the table's size and event rate, run in your Supabase SQL editor: select count(*) as events, pg_size_pretty(pg_total_relation_size('public.himaya_watch_events')) as size, count(*) filter (where at > now() - interval '1 hour') as last_hour from public.himaya_watch_events;",
  point: (kind: string, file: string, line: number, skipped?: string) =>
    `${skipped ? "✗" : "✓"} ${KIND[kind] ?? kind} at ${file}:${line}${skipped ? ` (not watched: ${skipped})` : ""}`,
} as const;

export const WATCH_CLI = {
  plan: (files: readonly string[], watched: number, skipped: number) =>
    [
      "Himaya will add pattern alerts on a new branch (himaya/watch), never on main:",
      ...files.map((f) => `  · ${f}`),
      `  · ${watched} one-line call${watched === 1 ? "" : "s"} at points Himaya's checks know${skipped ? ` (${skipped} it couldn't place; see himaya watch list)` : ""}`,
      "Alerts only: nobody is ever blocked, slowed or locked out. The first week only learns, then you get one summary.",
      "Cost: one small database write per watched request, on your Supabase bill. The data stays in your database; Himaya never sees it.",
      "",
    ].join("\n"),
  ask: "Add them? (y/N) ",
  needYes:
    "Himaya changes your app only after a yes. Run this in a terminal, or add --yes once the owner agrees.\n",
  notAdded: "Pattern alerts not added.\n",
  added: (branch: string) =>
    `Added pattern alerts on the branch ${branch}. Before deploying, set HIMAYA_WATCH_SALT (a long random value) and HIMAYA_ALERT_WEBHOOK in your hosting settings, then apply the migration. Check with: himaya watch test.\n`,
  askRemove: "Remove pattern alerts? (y/N) ",
  removed: (branch: string) =>
    `Removed pattern alerts on the branch ${branch}, with a migration that drops the table and function. Open a pull request for it.\n`,
  summary: (passed: number, total: number) => `Passed ${passed} of ${total} pattern-alert tests.\n`,
  usage: "Usage: himaya watch add|list|status|test|simulate|remove [folder] [--yes]\n",
  simulateHeader:
    "A simulation in an in-memory copy of your database, with a recorded webhook (nothing is sent anywhere):",
  simulateSummary: (text: string | null, during: number) =>
    `${during ? `During the learning week ${during} message${during === 1 ? " was" : "s were"} sent, and none should be.` : "During the learning week nothing was sent."}\n${text ? `After it, one summary:\n${text}` : "After it, no summary was sent."}`,
  simulateAlerts: (reads: number, minutes: number, alerts: readonly string[]) =>
    `With alerts on, one account opened ${reads} different orders in ${minutes} minutes, each request allowed on its own. Alerts sent: ${alerts.length}.${alerts.length ? `\n${alerts.join("\n---\n")}` : ""}`,
  commitAdd: "Add Himaya pattern alerts (alerts only; learning week first)",
  commitRemove: "Remove Himaya pattern alerts (drops the watch table and function)",
} as const;
